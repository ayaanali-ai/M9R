import { h } from "../views/dom";
import { connect } from "./client";
import type { Session } from "../../../src/lib/native/render-contract";
import "./shelf.css";

export function renderShelf(){
  const rows=h("div",{class:"chats-panel-rows"});
  const el=h("section",{class:"render-shelf",hidden:true},
    h("strong",{text:"Render Shelf"}),rows);
  async function refresh(){
    rows.textContent="Loading…";
    try {
      const client=await connect();
      const sessions=await client.api<Pick<Session,"sessionId"|"thumbnail"|"prompt"|"mode">[]>("list");
      if(!sessions.length){rows.textContent="Your saved renders will appear here.";return;}
      rows.replaceChildren(...sessions.map(s=>{
        const info=h("small",{text:s.mode});
        function action(label:string,exporting=false) {
          const btn=h("button",{type:"button",text:label});
          btn.onclick=async ()=>{
            btn.disabled=true;info.textContent="Opening…";
            try {
              await client.api("open?id="+encodeURIComponent(s.sessionId)+(exporting?"&export":""),"");
              info.textContent=exporting?"Export started":s.mode??"reel";
            } catch(e){info.textContent=String(e);}
            finally{btn.disabled=false;}
          };
          return btn;
        }
        return h("article",{},h("img",{src:s.thumbnail,alt:s.sessionId,loading:"lazy"}),
          h("b",{text:s.prompt||s.sessionId,title:s.sessionId}),info,
          h("div",{},action("Replay"),action("MP4 ↓",true)));
      }));
    } catch(e){rows.textContent=String(e);}
  }
  return {el,refresh};
}
