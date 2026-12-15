import { invoke } from "@tauri-apps/api/core";
import type { Session } from "../../../src/lib/native/render-contract";
export async function connect() {
  const {port,token}=JSON.parse(await invoke<string>("render_access"));
  const url="http://127.0.0.1:"+port+"/render-stage/";
  async function request(path:string, body?: BodyInit) {
    const res=await fetch(url+"ui/"+path,{method:body===undefined?"GET":"POST",body,
      headers:{Authorization:"Bearer "+token}, signal:AbortSignal.timeout(30000)});
    if (!res.ok) throw Error((await res.text())||"Render connection lost");
    return res;
  }
  return {url,request, async api<T>(path:string,body?:BodyInit):Promise<T>{
    return (await request(path,body)).json();
  }};
}
export type Client=Awaited<ReturnType<typeof connect>>;
export type Controls={yaw:number;pitch:number;zoom:number};
export type Picture={bitmap:ImageBitmap;callout:string};

export async function openStage(client:Client,session:Session) {
  const files:Record<string,Blob>={};
  for(const name of session.assets??[]) {
    files[name]=await (await client.request("assets?id="+session.sessionId+"&name="+encodeURIComponent(name)+"&v="+session.updated)).blob();
  }
  const iframe=document.createElement("iframe");
  iframe.sandbox.add("allow-scripts");
  iframe.src=client.url+session.sessionId;
  iframe.hidden=true;
  const {port1,port2}=new MessageChannel();
  iframe.onload=()=>iframe.contentWindow?.postMessage(null,"*",[port2]);
  document.body.append(iframe);
  let initial=true;
  let pending: {resolve:(pic:Picture)=>void;reject:(reason:Error)=>void}|undefined;
  let fault="";
  port1.onmessage=({data})=>{
    if(data.error) fault=String(data.error);
    if(fault) pending?.reject(Error(fault));
    else if (pending && typeof data.svg==="string") {
      // Decode SVG strictly as an inert image. Never mount agent markup in the host DOM.
      const job=pending, img=new Image();
      img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(data.svg);
      void img.decode().then(()=>{
        if(pending!==job)return;
        const out=new OffscreenCanvas(data.width,data.height);
        out.getContext("2d")!.drawImage(img,0,0,data.width,data.height);
        job.resolve({bitmap:out.transferToImageBitmap(),callout:data.callout});
      }).catch(job.reject);
    }
    else if (pending && data.bitmap instanceof ImageBitmap) pending.resolve(data);
    else data.bitmap?.close();
  };
  return {
    async frame(t:number,width:number,height:number,controls?:Controls) {
      if(fault) throw Error(fault);
      if(pending) throw Error("Frame already pending");
      const response=new Promise<Picture>((resolve,reject)=>{pending={resolve,reject};});
      const timer=setTimeout(()=>pending?.reject(Error("Render timed out for "+session.sessionId+" at "+t+"s ("+width+"×"+height+")")),initial?6500:2500);
      try {
        port1.postMessage({t,width,height,controls,...(initial?{session,files}:{})});
        initial=false;
        return await response;
      } finally { clearTimeout(timer); pending=undefined; }
    },
    close(){ pending?.reject(Error("Closed")); port1.close(); iframe.remove(); }
  };
}
