import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {callCard} from "./views/call-card";
import {cardDock,callChannel,type Place} from "./views/call-dock";
import type {Presentation} from "./views/call-controls";

const key="m9r.call.dock";
const channel=new BroadcastChannel(callChannel);
let card:ReturnType<typeof callCard>|undefined,id:string|undefined;
const send=(action:string)=>channel.postMessage({action,id});
const move=(request:Place|null)=>invoke<[string,number]>("call_place",{request});
channel.onmessage=({data}:MessageEvent<Presentation&{ended?:boolean}>)=>{
  if(data.ended){
    if(id!==data.id)return;
    id=undefined;card?.stop();card=undefined;
    void move(null).catch(console.error);
  }else if(id===data.id)card?.update(data);
  else if(data.members?.length){
    card?.stop();id=data.id;
    const dock=cardDock(localStorage.getItem(key)??"",s=>localStorage.setItem(key,s),move,data.members.length);
    card=callCard(data,dock,send);
    document.body.append(card.root);card.place();
  }
};
void listen("notch-bounds",()=>card?.place()).catch(console.error);
void listen("call-close",()=>send("end")).catch(console.error);
send("ready");
