import type { Reflex } from "./eyes";
import type { BrowserSpaceRecord } from "./browser-space-ledger";
import { setTimeout as delay } from "node:timers/promises";

type Step=Reflex["steps"][number];
type Selector={role:string;label:string;value?:string};
type View={url:string;controls:Selector[];ok:boolean;ad?:boolean;link?:string;error?:string};
type Front=()=>Promise<{pid:number;windowId:string;visible:boolean;minimized:boolean;title:string}>;

// Serialized into an isolated world. Only the fixed operations below can be requested.
function page(step?:Step,expected?:string){
  const url=location.href;
  if(document.hidden || (expected && url!==expected))return {url,error:"Tab or URL changed"};
  const ad=!!document.querySelector(".html5-video-player.ad-showing");
  const nodes=[...document.querySelectorAll<HTMLElement>('a[href],button,input,textarea,[role=button],[role=link],[role=searchbox],[role=textbox]')];
  const rows=nodes.flatMap(el=>{
    if(el.matches(':disabled,input[type=password],input[type=hidden],[aria-disabled=true],[aria-hidden=true]') || !el.checkVisibility() || !el.getClientRects().length)return [];
    const anchor=el instanceof HTMLAnchorElement, edit=el.matches("input,textarea,[role=textbox],[role=searchbox]");
    const role=anchor||el.role==="link"?"hyperlink":edit?"edit":"button";
    const label=(el.getAttribute("aria-label")||el.title||el.getAttribute("placeholder")||el.innerText||el.querySelector("img")?.alt||"").trim().slice(0,160);
    if(!label)return [];
    const value=anchor && ["http:","https:"].includes(el.protocol)?el.href.slice(0,2048):undefined;
    return [{el,control:{role,label,value}}];
  });
  rows.unshift({el:document.documentElement,control:{role:"document",label:document.title.slice(0,160),value:url}});
  if(!step)return {url,ad,ok:true,controls:rows.slice(0,120).map(r=>r.control)};
  const q=Object.values(step).find(v=>typeof v==="object") as Selector;
  const hits=rows.filter(({control:c,el})=>c.role===q.role && c.label===q.label &&
    (q.value===undefined || q.value===(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement?el.value:c.value)));
  if(hits.length!==1)return {url,ad,ok:false,error:hits.length?"Ambiguous control":undefined};
  const {el,control}=hits[0]!;
  if("click" in step){
    if(el instanceof HTMLAnchorElement && (!control.value || el.download || el.target==="_blank"))return {url,error:"Unsupported link"};
    el.click();
  }else if("type" in step){
    if(!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.readOnly ||
       !["text","search","url","email","tel","textarea"].includes(el.type))return {url,error:"Unverified editor"};
    el.focus();el.value=step.text;el.dispatchEvent(new InputEvent("input",{bubbles:true,data:step.text,inputType:"insertText"}));
    if(el.value!==step.text)return {url,error:"Editor changed"};
  }else if("scroll" in step)(el===document.documentElement?window:el).scrollBy(0,step.lines*50);
  return {url,ad,ok:true,link:"click" in step?control.value:undefined};
}

// Reuse the transport only for the same verified process. Recheck the foreground tab every time.
let idle:{socket:WebSocket;timer:NodeJS.Timeout;pid:number;sessionId:string;targetId:string}|undefined;
export async function chromePlan(space:BrowserSpaceRecord|undefined,front:Front,check:()=>void,v?:Reflex,native?:(steps:Step[])=>Promise<{ok:boolean;error?:unknown}>){
  const raw=(s:Step)=>"key" in s || "elementId" in s || "move" in s || "click" in s && Array.isArray(s.click);
  if(process.env.M9R_CHROME_CDP!=="1" || space?.browser!=="chrome" || v?.pixel || v?.control || v?.steps.every(raw))return;
  let socket:WebSocket|undefined,started=false,sent=0;
  const until=Date.now()+(v?.timeoutMs??650);
  async function active(){
    const w=await front();
    if(w.pid!==space!.pid || BigInt(w.windowId)!==BigInt(space!.windowId) || !w.visible || w.minimized)throw Error("Chrome lost foreground");
    if(Date.now()>=until)throw Error("Chrome plan expired");
    check();return w;
  }
  let sessionId:string|undefined,targetId="",frameId="",healthy=false;
  try{
    const base="127.0.0.1:9222";
    const w=await active();
    const warm=idle?.socket.readyState===1 && idle.pid===space.pid?idle:undefined;
    if(warm){
      clearTimeout(warm.timer);socket=warm.socket;idle=undefined;
    }else{
      const version=await fetch("http://"+base+"/json/version",{redirect:"error",signal:AbortSignal.timeout(Math.min(200,v?.timeoutMs??200))});
      const endpoint=new URL((await version.json()).webSocketDebuggerUrl);
      if(endpoint.origin!=="ws://"+base || !endpoint.pathname.startsWith("/devtools/browser/"))throw Error("Invalid local debugger");
      socket=new WebSocket(endpoint);
    }
    const ws=socket;
    let id=0;
    type Reply<T> = {
      processInfo: {type:string;id:number}[]; targetInfos: {type:string;title:string;url:string;targetId:string}[];
      sessionId:string; frameTree:{frame:{id:string}}; executionContextId:number; result?:{value?:T};
      entries:{id:number;url:string}[]; currentIndex:number; errorText?:string;
    };
    // One request in flight. Ignore asynchronous protocol events.
    function rpc<T=boolean>(method?:string,params:object={}){
      return new Promise<Reply<T>>((resolve,reject)=>{
        const n=++id, fail=()=>{clearTimeout(timer);reject(Error("Chrome connection lost or timed out"));};
        const timer=setTimeout(fail,Math.max(1,until-Date.now()));
        ws.onclose=ws.onerror=fail;
        const done=(result:Reply<T>)=>{clearTimeout(timer);resolve(result);};
        if(!method){ws.onopen=()=>done({} as Reply<T>);return;}
        ws.onmessage=e=>{
          let m;try{m=JSON.parse(e.data);}catch{return fail();}
          if(m.id!==n)return;
          if(m.error){clearTimeout(timer);reject(Object.assign(Error(method+" failed: "+m.error.message),{code:m.error.code}));}else done(m.result);
        };
        ws.send(JSON.stringify({id:n,sessionId:method.startsWith("Target.")?undefined:sessionId,method,params}));
      });
    }
    if(ws.readyState!==1)await rpc();
    if(!warm && !(await rpc("SystemInfo.getProcessInfo")).processInfo.some((p:{type:string;id:number})=>p.type==="browser" && p.id===space.pid))throw Error("Different Chrome process");
    const blank=/^(?:about:blank|chrome:\/\/(?:newtab|new-tab-page|new-tab-page-third-party|blank)\/?)(?:[?#].*)?$/;
    const pages=(await rpc("Target.getTargets")).targetInfos.filter((p:{type:string;title:string;url:string})=>
      p.type==="page" && (/^https?:/.test(p.url)||blank.test(p.url)) &&
      (w.title===p.title || w.title.startsWith(p.title+" - ") || !p.title && blank.test(p.url)));
    let selected;
    for(const p of pages){
      sessionId=warm && warm.targetId===p.targetId?warm.sessionId:(await rpc("Target.attachToTarget",{targetId:p.targetId,flatten:true})).sessionId;
      if(!(await rpc("Runtime.evaluate",{expression:"!document.hidden",returnByValue:true})).result?.value)continue;
      if(selected)throw Error("Multiple visible Chrome windows match");
      selected={...p,sessionId};
    }
    if(!selected)throw Error("No visible Chrome page matches the window");
    ({sessionId,targetId}=selected);
    frameId=(await rpc("Page.getFrameTree")).frameTree.frame.id;
    async function inspect(step?:Step,expected?:string):Promise<View>{
      const contextId=(await rpc("Page.createIsolatedWorld",{frameId,worldName:"M9R"})).executionContextId;
      if(step)await active();
      const expression="("+page.toString()+")("+JSON.stringify(step??null)+","+JSON.stringify(expected??null)+")";
      const priorAttempt=started;
      if(step && !("verify" in step || "waitFor" in step))started=true;
      const view=(await rpc<View>("Runtime.evaluate",{contextId,expression,returnByValue:true})).result?.value;
      if(view && !view.ok && view.error!=="Editor changed")started=priorAttempt;
      if(!view || view.error)throw Error(view?.error??"Chrome observation unavailable");
      return view;
    }
    let url:string=selected.url;
    if(!v){
      const initial=await inspect(undefined,url);
      check();healthy=pages.length===1;
      return initial.controls.length>1?{ok:true,chrome:initial,status:"complete",elements:[],browserWindow:true,capturedAt:new Date().toISOString()}:undefined;
    }
    const history=async()=>{const h=await rpc("Page.getNavigationHistory");return h.entries[h.currentIndex];};
    let prior:number|undefined;
    async function wrongDestination(landed:string){
      const now=await history();
      await active();
      if(prior!==undefined && now.id!==prior && now.url===landed)await rpc("Page.navigateToHistoryEntry",{entryId:prior});
      throw Error("Unexpected destination or ad. Reobserve before retrying.");
    }
    for(const s of v.steps){
      if(Date.now()>=until)throw Error("Chrome plan expired");
      if(raw(s)){
        await active();
        if(!native || !(await rpc("Runtime.evaluate",{expression:"!document.hidden",returnByValue:true})).result?.value)throw Error("Chrome tab changed");
        started=true;
        const result=await native([s]);
        if(!result.ok)throw Error(String(result.error));
        sent++;continue;
      }
      const entry="navigate" in s || "click" in s?await history():undefined;
      if(entry)prior=entry.id;
      let destination:string|undefined;
      if("navigate" in s){
        await active();
        const current=entry!.url;
        if(current!==url && !(blank.test(current)&&blank.test(url)))throw Error("Unexpected navigation");
        check();
        started=true;
        const result=await rpc("Page.navigate",{url:s.navigate});
        if(result.errorText)throw Error("Navigation failed");
        destination=s.navigate;
      }else{
        if("verify" in s && prior!==undefined){
          const view=await inspect();
          if(view.ad || view.url!==url || (s.verify.role==="document" && s.verify.value && s.verify.value!==view.url))await wrongDestination(view.url);
        }
        let result=await inspect(s,url);
        while(!result.ok && "waitFor" in s && Date.now()+30<until){await delay(30);result=await inspect(s,url);}
        if(!result.ok)return {ok:false,sent,error:"Control missing or value changed",backend:"cdp",attempted:started};
        destination=result.link;
      }
      sent++;
      if(destination){
        // Chrome can briefly detach the old renderer at commit. Only repeat the read.
        let landed;
        for(;;){
          try{landed=(await history()).url;if(landed!==url || url===destination || Date.now()+30>=until)break;}
          catch(e){if(Date.now()+30>=until || !(e instanceof Error && "code" in e && e.code===-32000 && e.message.endsWith("Not attached to an active page")))throw e;}
          await delay(30);
        }
        const link=new URL(destination);
        if("click" in s && link.hostname==="www.youtube.com" && link.pathname==="/watch" && link.searchParams.has("v"))
          link.searchParams.delete("pp");
        if((landed!==destination && landed!==link.href) || (await inspect()).ad)await wrongDestination(landed);
        url=landed;
      }
    }
    return {ok:true,sent,backend:"cdp",attempted:started};
  }catch(e){
    if(started || sent)return {ok:false,sent,error:String(e),backend:"cdp",attempted:started};
    console.warn("[chrome] CDP unavailable, using UIA",String(e).slice(0,120));
  }finally{
    const ws=socket;
    if(healthy && sessionId && ws?.readyState===1 && !idle){
      ws.onmessage=ws.onclose=ws.onerror=null;
      idle={socket:ws,pid:space.pid,sessionId,targetId,timer:setTimeout(()=>{ws.close();if(idle?.socket===ws)idle=undefined;},2000).unref()};
    }else ws?.close();
  }
}
