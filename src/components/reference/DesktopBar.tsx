"use client";
import {useState,useRef,useEffect,type CSSProperties,type ReactNode} from "react";
import Link from "next/link";
import s from "./ReferenceHome.module.css";
const asset=(name:string)=>"/reference-innerwebs/"+name;
function Wave({active}:{active:boolean}) {
  return <span className={s.wave} data-active={active} aria-hidden>{Array.from({length:11},(_,i)=><i key={i} style={{height:8+4*Math.sin(i*.8)+3*Math.sin(i*1.7),animationDelay:i*-.13+"s"}}/>)}</span>;
}
function ConsoleBar(){
  const audio=useRef<HTMLAudioElement>(null);
  const [playing,play]=useState(false),[error,fail]=useState(false),[clock,time]=useState(""),[level,charge]=useState<number|null>(null);
  useEffect(()=>{
    const tick=()=>time(new Date().toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",hour12:true}));
    tick(); const interval=setInterval(tick,10000);
    type Battery=EventTarget & {level:number};
    let battery:Battery|undefined,closed=false;
    const read=()=>charge(battery?.level??null);
    (navigator as Navigator & {getBattery?:()=>Promise<Battery>}).getBattery?.().then(b=>{if(closed)return;battery=b;read();b.addEventListener("levelchange",read)}).catch(()=>{});
    return ()=>{closed=true;clearInterval(interval);battery?.removeEventListener("levelchange",read)};
  },[]);
  return <><span><Link href="/" aria-label="M9R home">M9R</Link></span><button className={s.player} title="Zero Given · Uzu_Sakurai" aria-label={playing?"Pause Zero Given":"Play Zero Given"} onClick={()=>{if(playing)audio.current?.pause();else audio.current?.play().catch(()=>fail(true))}}><Wave active={playing}/><span className={s.trackTip}>{error?"Retry playback":"Zero Given · Uzu_Sakurai"}</span></button><audio preload="none" ref={audio} src={asset("zero-given.mp3")} onPlay={()=>{play(true);fail(false)}} onPause={()=>play(false)} onEnded={()=>play(false)}/><time>{clock}</time><Link href="/" className={s.logoMark} aria-label={level===null?"M9R home":"M9R home, battery "+Math.round(level*100)+"%"}><span className={s.cell} data-low={level!==null&&level<.2} style={{"--charge":(level??1)*100+"%","--power":level===null?"#494843":level<.2?"#ec8526":"#3ddb5a"} as CSSProperties}/></Link></>;
}
export default function DesktopBar({onWaitlist,children}:{onWaitlist?:()=>void;children?:ReactNode}){
 return <header className={s.header}><nav className={s.nav} aria-label="Main"><div className={s.barCenter}><ConsoleBar/><div className={s.navActions}><Link className={s.reserve} href="/#workbench">Try</Link>{onWaitlist?<button className={s.reserve} onClick={onWaitlist}>Join waitlist</button>:<Link className={s.reserve} href="/?waitlist=1">Join waitlist</Link>}</div></div>{children??<Link className={s.contactButton} href="/pricing">Pricing</Link>}</nav></header>
}