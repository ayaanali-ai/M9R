import { streamVoice, scribe, speechSocket } from "./eleven";
import { spoken, voiceFor } from "../../../src/lib/native/voice-identity";
import { endDelay, interruptAudio, ringback } from "./call-audio";
import { stopSpeaking } from "./voice";
import {CallCaptions,type Alignment} from "./call-captions";

type Mode="solo"|"huddle";
type Seat={id:string;agent:string;voiceId:string;text:string;streaming?:boolean};
type Room={callId?:string;pendingIds?:string[];activeSpeaker:string|null;thinking?:string;handoff?:string;turn?:Seat;upcoming?:Seat;floorQueue:string[];callMode:Mode};
type Invoke=(name:string,args?:Record<string,unknown>,options?:{headers:Record<string,string>})=>Promise<unknown>;
export const voiceTelemetry=new EventTarget();
let live:Call|undefined;
export function syncVoice(room?:Room){live?.update(room);}
export function disconnectVoice(){live?.close();}
export function preemptTyped(){
  if(!live)return;
  live.version++;live.frames=[];live.speaking=false;live.quiet=0;
  live.interrupt(false);
}
export function calling(){return Boolean(live);}
export function callSettings(){
  return live && {id:live.callId,muted:live.muted,quiet:live.output.gain.value===0};
}
export function visibleThread<T extends {id:string;text:string}>(thread:T[],room?:Room){
  if(!live||!room?.pendingIds?.length||room.callId!==live.callId)return thread;
  const captions=live.captions;
  if(room.turn?.streaming && captions?.id===room.turn.id && captions.visible)
    return [...thread,{kind:"say",id:room.turn.id,agent:room.turn.agent,to:"you",text:captions.visible,at:new Date().toISOString()}];
  return thread.flatMap(line=>!room.pendingIds!.includes(line.id)?[line]:
    captions?.id===line.id&&captions.visible?[{...line,text:captions.visible}]:[]);
}
export function playbackVoice(agentId:unknown, voiceId:unknown){
  const expected=voiceFor(agentId);
  return expected && expected===voiceId ? expected : undefined;
}
type Level={agent:string;id:string;rms:number;low:number;mid:number;high:number;at:number;letter?:string};
export const voiceMotion:{level?:Level;thinking?:string;interrupted?:string;until:number}={until:0};
class Call {
  readonly callId=crypto.randomUUID();
  audio=new AudioContext({sampleRate:16000});
  stream?:MediaStream;
  tap?:AudioWorkletNode;
  cloud?:{voices:Record<string,string>;model?:string};
  speech?:AbortController;
  recognition?:ReturnType<typeof scribe>;
  private prepared?:{kind:string;voice?:string;until:number;key:Promise<string|WebSocket>;timer:number};
  private primed?:string;
  private primeVoice(voice?:string){
    this.discardPrepared();
    const kind=voice?"tts_websocket":"ttd_websocket";
    const {utteranceId}=this;
    const key=this.requestToken(kind).then(value=>{
      if(!value || value.startsWith("error:"))return value;
      if(live!==this || this.muted || this.utteranceId!==utteranceId)return "";
      const socket=speechSocket(value,voice);
      socket.onerror=()=>socket.close();
      return socket;
    }).catch(()=>"");
    this.prepared={kind,voice,until:Date.now()+10000,key,timer:window.setTimeout(()=>this.discardPrepared(),10000)};
  }
  private discardPrepared(){
    const ticket=this.prepared;
    this.prepared=undefined;
    if(!ticket)return;
    clearTimeout(ticket.timer);
    void ticket.key.then(key=>{if(typeof key!=="string")key.close();}).catch(()=>{});
  }
  private requestToken=async(voiceToken:string)=>String(await this.control({voiceToken})??"");
  token=async(kind:string,voice?:string)=>{
    const ticket=this.prepared;
    if(ticket?.kind===kind && (!ticket.voice||ticket.voice===voice)){
      this.prepared=undefined;
      clearTimeout(ticket.timer);
      const key=await ticket.key;
      if(Date.now()<ticket.until){
        if(live===this && !this.muted && !this.speaking && key && (typeof key==="string" || key.readyState<2))return key;
      }
      if(typeof key!=="string")key.close();
      if(live!==this || this.muted || this.speaking)return "";
    }
    return this.requestToken(kind);
  };
  workers=new Map<string,Worker>();
  playing=new Set<AudioBufferSourceNode>();
  bus=this.audio.createGain();
  readonly output=this.audio.createGain();
  meter?:AudioWorkletNode;
  next=0;
  private lastAudible=0;
  room?:Room;
  current?:string;
  captions?:CallCaptions;
  staged?:{id:string;text:string;audio:{pcm:Float32Array;phrase?:string;alignment?:Alignment}[];done:boolean;controller?:AbortController};
  last?:string;
  ready=false;
  muted=false;
  speaking=false;
  frames:Float32Array[]=[];
  quiet=0;
  speechEnd=0;
  utteranceId="";
  audioReported=false;
  version=0;
  decoding?:number;
  replaysLeft=0;
  retryUntil=0;
  retryStt?:number;
  voiceState?:{id:string;status:"RETRYING SPEECH"|"LOCAL VOICE"};
  timer?:number;
  synthesisTimer?:number;
  playbackTimer?:number;
  complete?:string;
  partial?:{text:string;waiting:boolean};
  meterTimer?:number;
  reportFrame?:()=>void;
  micLevel=0;
  pendingFrames=0;
  readonly mode:Mode;
  readonly members:string[];
  readonly invoke:Invoke;
  readonly send:(text:string,to:string[],utteranceId:string)=>Promise<unknown>;
  readonly ended:(message?:string)=>void;
  constructor(mode:Mode,members:string[],invoke:Invoke,send:Call["send"],ended:Call["ended"]){
    this.mode=mode;this.members=members;this.invoke=invoke;this.send=send;this.ended=ended;
    this.output.connect(this.audio.destination);
    this.bus.connect(this.output);
  }
  control(body:Record<string,unknown>){return this.invoke("voice_control",{body:body.voiceToken?body:{...body,callId:this.callId}});}
  stopRing?:()=>void;
  worker(kind:string,restarting=false){
    const worker=new Worker(new URL("./call-worker.js",import.meta.url),{type:"module"});
    this.workers.set(kind,worker);
    return new Promise<void>((resolve,reject)=>{
      let initialized=false,job:string|undefined;
      const fail=(why:string)=>{
        if(worker!==this.workers.get(kind)||live!==this)return;
        if(initialized && kind==="tts"){
          console.error("[voice-director] TTS worker failed",why);
          clearTimeout(this.synthesisTimer);
          if(this.current && this.current===job){
            const id=this.current;
            this.cut();
            this.releaseFailed(id);
          }else if(this.current && this.staged?.id!==job){
            // The old worker may have blocked a new turn behind a cancelled job.
            this.current=this.last=undefined;
          }
          worker.terminate();
          this.staged=undefined;
          void this.worker("tts",true).then(()=>{
            if(live===this&&this.room)this.update(this.room);
          }).catch(e=>this.close(String(e)));
          return;
        }
        if(initialized&&kind==="vad")this.close("Speech detection stopped. Reconnect to resume.");
        reject(Error(why));
      };
      if(kind==="tts")this.synthesisTimer=window.setTimeout(()=>fail("Voice warmup timeout"),60000);
      worker.onerror=e=>fail(e.message||"Worker could not load");
      worker.onmessage=({data:m})=>{
        if(live!==this || worker!==this.workers.get(kind))return;
        if(m.error)return fail(m.error);
        if(m.ready){initialized=true;if(kind==="tts")clearTimeout(this.synthesisTimer);resolve();return;}
        if(kind==="tts"){
          job=m.done?undefined:m.id;
          clearTimeout(this.synthesisTimer);
          if(!m.done)this.synthesisTimer=window.setTimeout(()=>fail("Synthesis stalled"),22000);
        }
        if(kind==="vad"){this.pendingFrames--;this.micLevel=m.level;if(!this.muted)this.frame(m.audio,m.score);}
        else if(this.staged?.id===m.id && this.staged){
          if(m.pcm)this.staged.audio.push({pcm:m.pcm});
          if(m.done)this.staged.done=true;
        }else if(m.id===this.current){
          if(m.pcm)this.play(m.pcm);
          if(m.done)this.finishAudio(m.id);
        }
      };
      worker.postMessage({init:kind,voices:restarting?[]:["bm_george"]});
    });
  }
  async start(){
    stopSpeaking();
    await this.audio.resume();
    if(live!==this)return;
    this.stopRing=ringback(this.audio,this.output);
    const [config]=await Promise.all([this.control({mode:this.mode,members:this.members,deferVoices:true}),this.worker("vad"),
      this.audio.audioWorklet.addModule(new URL("./mic-worklet.js?no-inline",import.meta.url)),
      navigator.mediaDevices.getUserMedia({audio:{echoCancellation:{exact:true},noiseSuppression:true,channelCount:1}}).then(stream=>{
        if(live!==this){stream.getTracks().forEach(t=>t.stop());return;}
        this.stream=stream;
        for(const track of stream.getTracks()){
          track.enabled=!this.muted;
          track.onended=()=>this.close("Microphone disconnected");
        }
      })]);
    if(live!==this||!this.stream)return;
    this.tap=new AudioWorkletNode(this.audio,"m9r-frame");
    this.tap.port.onmessage=({data})=>{
      if(this.muted||live!==this||this.pendingFrames>=3)return;
      this.pendingFrames++;
      this.workers.get("vad")!.postMessage({audio:data},[data.buffer]);
    };
    if(config==="voice-config-pending"){
      // Scribe can connect immediately. Resolve speaker IDs while the owner talks.
      this.cloud={voices:{}};
      void this.control({voiceConfig:true}).then(raw=>{
        if(live===this&&typeof raw==="string"&&raw.startsWith("{"))this.cloud=JSON.parse(raw);
      }).catch(()=>{if(live===this)console.warn("[voice-director] Voice catalog unavailable");});
    }else if(typeof config==="string"&&config.startsWith("{"))this.cloud=JSON.parse(config);
    this.audio.createMediaStreamSource(this.stream).connect(this.tap).connect(this.audio.destination);
    this.stopRing();
    this.ready=true;
    const readyAt=performance.now();
    for(const agent of this.members){
      const voice=voiceFor(agent);
      if(voice==="bm_george")void this.worker("tts").catch(e=>{
        this.workers.get("tts")?.terminate();this.workers.delete("tts");
        if(this.current&&this.room?.turn?.voiceId===voice&&!this.speech)this.failAudio(this.current,e);
      });
      else if(voice&&!this.cloud?.voices?.[agent])void this.nativePcm(voice,"Ready.").catch(()=>{});
    }
    this.reportFrame=()=>{
      const first=this.captions&&!this.captions.visible;
      if(this.captions?.advance(this.audio.currentTime)){
        voiceTelemetry.dispatchEvent(new Event("caption"));
        if(first&&this.captions.visible)this.feedback("caption");
      }
      const level=voiceMotion.level;
      const speaker=this.room?.activeSpeaker;
      const amplitudes=Object.fromEntries(this.members.map(m=>[m,m===speaker&&level?.agent===m&&performance.now()-level.at<100?level.rms:0]));
      const speakingState=this.playing.size?"speaking":this.speaking&&this.decoding?"transcribing":
        this.speaking?"listening":this.current||this.room?.thinking?"thinking":"listening";
      voiceTelemetry.dispatchEvent(new CustomEvent("frame",{detail:{callMode:this.mode,activeSpeaker:speaker??null,
        status:this.retryStt===this.version&&this.decoding?
          (this.recognition?.reason==="commit-timeout"?"RECONNECTING MIC":"RETRYING SPEECH"):
          this.current&&this.voiceState?.id===this.current?this.voiceState.status:
          !this.muted&&speakingState==="listening"?"LISTENING":"",
        floorQueue:this.room?.floorQueue??[],readyAt,speakingState,retry:!this.speaking&&performance.now()<this.retryUntil,
        rms:{...amplitudes,you:this.muted?0:this.micLevel}}}));
    };
    this.meterTimer=window.setInterval(this.reportFrame,50);
    if(this.room)this.update(this.room);
  }
  async nativePcm(voice:string,text:string){
    const raw=await this.invoke("voice_synthesize",{voice,text});
    if(!(raw instanceof ArrayBuffer)||!raw.byteLength)throw Error("Missing native speech");
    const samples=new Int16Array(raw);
    if(!samples.some(x=>Math.abs(x)>32))throw Error("Silent native speech");
    return Float32Array.from(samples,x=>x/32768);
  }
  async synthesize(seat:Seat,voice:string){
    const {id}=seat,text=spoken(seat.text,Infinity);
    const clauses=text.split(/(?<=[,;:!?.])\s+/);
    let warm:Promise<Float32Array|undefined>|undefined,reason="voice-unavailable";
    const remote=this.cloud?.voices?.[seat.agent];
    if(remote){
      const controller=new AbortController();
      if(this.current===id)this.speech=controller;
      else if(this.staged?.id===id)this.staged.controller=controller;
      else return;
      const prepare=setTimeout(()=>{
        if(voice!=="bm_george"&&this.current===id&&!controller.signal.aborted)
          warm=this.nativePcm(voice,clauses[0]!).catch(()=>undefined);
      },1250);
      const ok=await streamVoice(kind=>this.token(kind,remote),remote,text,controller.signal,(pcm,alignment)=>{
        clearTimeout(prepare);
        if(this.voiceState?.id===id)this.voiceState=undefined;
        if(this.current===id)this.play(pcm,undefined,alignment);
        else if(this.staged?.id===id)this.staged.audio.push({pcm,alignment});
      },this.cloud?.model==="eleven_v4_turbo",cause=>{
        reason=cause;
        console.warn("[voice-director]",seat.agent,cause);
        if(this.current===id)this.voiceState={id,status:"RETRYING SPEECH"};
      });
      clearTimeout(prepare);
      if(controller.signal.aborted)return;
      if(this.current!==id){
        if(this.staged?.id===id){
          if(ok===true)this.staged.done=true;
          else this.staged=undefined;
        }
        return;
      }
      this.speech=undefined;
      if(ok==="partial")return this.failAudio(id,"Voice stream interrupted. Full reply available in chat.");
      if(ok)return this.finishAudio(id);
    }
    if(this.cloud?.voices && this.current===id){
      this.voiceState={id,status:"LOCAL VOICE"};
      void this.control({localFallback:seat.agent,reason}).catch(e=>console.warn("[voice-director]",e));
      voiceTelemetry.dispatchEvent(new CustomEvent("fallback",{detail:seat.agent}));
    }
    if(voice==="bm_george"){
      const worker=this.workers.get("tts");
      if(!worker){if(this.current===id)this.failAudio(id,"Local voice unavailable");else this.staged=undefined;return;}
      worker.postMessage({id,text,voice});
      return;
    }
    try{
      for(const [index,clause] of clauses.entries()){
        const prepared=index===0&&warm?await warm:undefined;
        if(this.current!==id&&this.staged?.id!==id)return;
        const pcm=prepared??await this.nativePcm(voice,clause);
        if(this.current===id)this.play(pcm,clause);
        else if(this.staged?.id===id)this.staged.audio.push({pcm,phrase:clause});
        else return;
      }
      if(this.current===id)this.finishAudio(id);
      else if(this.staged?.id===id)this.staged.done=true;
    }catch(e){
      if(this.current===id)this.failAudio(id,e);
      else if(this.staged?.id===id)this.staged=undefined;
    }
  }
  failAudio(id:string,error:unknown){
    console.error("[voice-director] playback failed",id,error);
    this.cut();
    this.releaseFailed(id);
  }
  private cue?:{id:string;controller:AbortController;source?:AudioBufferSourceNode;buffer?:AudioBuffer};
  private readonly clips=new Map<string,AudioBuffer>();
  private cancelCue(){
    this.cue?.controller.abort();
    this.cue?.source?.stop(this.audio.currentTime);
    this.cue=undefined;
  }
  private playCue(){
    const cue=this.cue;
    if(!cue?.buffer || cue.source || cue.id!==this.current || !this.playing.size ||
      this.next-this.audio.currentTime < cue.buffer.length/24000+.25)return;
    const gain=this.audio.createGain();
    gain.gain.value=.19;
    gain.connect(this.bus);
    const source=cue.source=this.audio.createBufferSource();
    source.buffer=cue.buffer;source.connect(gain);
    source.start(this.audio.currentTime+.08);
  }
  private async prepareCue(id:string,voice:string){
    this.cancelCue();
    const controller=new AbortController();
    this.cue={id,controller,buffer:this.clips.get(voice)};
    if(!this.cue.buffer){
      const chunks:Float32Array[]=[];
      let size=0;
      const ok=await streamVoice(this.requestToken,voice,"Got it.",controller.signal,pcm=>{
        size+=pcm.length;
        if(size<=24000)chunks.push(pcm);
      });
      if(ok!==true || !size || size>24000 || controller.signal.aborted || this.cue?.controller!==controller)return;
      const buffer=this.audio.createBuffer(1,size,24000);
      let offset=0;
      for(const chunk of chunks){buffer.getChannelData(0).set(chunk,offset);offset+=chunk.length;}
      this.clips.set(voice,buffer);
      this.cue.buffer=buffer;
    }
    this.playCue();
  }
  private prepareSpeaker(room:Room){
    const turn=room.turn;
    if(this.cloud?.model==="eleven_flash_v2_5" && !this.speaking && !this.muted){
      const agent=room.thinking;
      const voice=agent && this.cloud.voices[agent];
      if(agent && voice && agent!==this.primed && agent!==turn?.agent && agent!==room.upcoming?.agent)this.primeVoice(voice);
      this.primed=agent;
      if(turn && agent && agent===room.handoff && agent!==turn.agent && voice && this.cue?.id!==turn.id)
        void this.prepareCue(turn.id,voice).catch(()=>this.cancelCue());
    }
  }
  update(room?:Room){
    if(room?.callId && room.callId!==this.callId)return;
    this.room=room;
    if(!this.ready)return;
    if(!room){this.close();return;}
    const turn=room.turn;
    if(this.current && this.current!==turn?.id)this.cut();
    voiceMotion.thinking=this.speaking?undefined:room.thinking;
    if(!turn)this.prepareSpeaker(room);
    if(this.speaking||!turn)return;
    if(!this.current && turn.id!==this.last){
      this.current=this.last=turn.id;
      this.audioReported=false;
      const voice=playbackVoice(turn.agent,turn.voiceId);
      if(!voice){
        console.error("[voice-director] "+JSON.stringify({event:"identity_rejected",agentId:turn.agent,id:turn.id}));
        this.staged=undefined;
        this.release(turn.id,true);
        return;
      }
      if(!spoken(turn.text))return this.failAudio(turn.id,"No speakable text");
      this.partial=turn.streaming?{text:turn.text,waiting:false}:undefined;
      this.captions=new CallCaptions(turn.id,spoken(turn.text,Infinity));
      const staged=this.staged;
      this.staged=undefined;
      if(staged?.id===turn.id && turn.text.startsWith(staged.text)){
        if(staged.text!==turn.text)this.partial={text:staged.text,waiting:false};
        this.speech=staged.controller;
        for(const {pcm,phrase,alignment} of staged.audio)this.play(pcm,phrase,alignment);
        if(staged.done)this.finishAudio(turn.id);
      }else {staged?.controller?.abort();void this.synthesize(turn,voice);}
    }
    if(this.partial?.waiting && this.current===turn.id)this.finishAudio(turn.id);
    this.prepareSpeaker(room);
    const next=room.upcoming;
    const nextVoice=next && playbackVoice(next.agent,next.voiceId);
    if(this.staged&&this.staged.id!==next?.id){this.staged.controller?.abort();this.staged=undefined;}
    if(next && nextVoice && !this.staged && spoken(next.text)){
      this.staged={id:next.id,text:next.text,audio:[],done:false};
      void this.synthesize(next,nextVoice);
      if(this.complete===turn.id)this.trimHandoffSilence();
    }
  }
  private trimHandoffSilence(){
    if(!this.staged || !this.lastAudible || this.room?.turn?.agent===this.room?.upcoming?.agent)return;
    // Only the completed utterance's trailing padding. Keep a quiet consonant margin.
    const stop=Math.max(this.audio.currentTime+.008,this.lastAudible+.08);
    if(stop>=this.next)return;
    for(const source of this.playing)source.stop(stop);
    this.next=stop;
  }
  finishAudio(id:string){
    const part=this.partial,turn=this.room?.turn;
    if(part&&turn?.id===id&&this.current===id){
      // Drain each clause once in audio order, even if the bridge coalesced updates.
      const extra=turn.text.startsWith(part.text)?turn.text.slice(part.text.length).trim():"";
      if(extra){
        part.waiting=false;part.text=turn.text;
        if(this.captions)this.captions.text=turn.text;
        void this.synthesize({...turn,text:extra},turn.voiceId);
        return;
      }
      if(turn.streaming){part.waiting=true;return;}
      this.partial=undefined;
    }
    this.complete=id;
    this.trimHandoffSilence();
    if(!this.playing.size)this.release(id);
  }
  releaseFailed(id:string){
    void this.control({release:id,failed:true}).catch(e=>console.error("[voice-director]",e));
  }
  release(id:string,rejected=false){
    if(this.current!==id)return;
    this.cancelCue();
    if(!rejected && this.staged && this.room?.upcoming?.agent!==this.room?.turn?.agent){
      let leading=0;
      for(const {pcm} of this.staged.audio){
        const first=pcm.findIndex(v=>Math.abs(v)>.006);
        leading+=first<0?pcm.length:first;
        if(first>=0)break;
      }
      this.next=Math.max(this.next,this.lastAudible+.19-leading/24000);
    }
    this.lastAudible=0;
    this.stopMeter();
    this.current=this.complete=undefined;
    clearTimeout(this.playbackTimer);
    void this.control({release:id,rejected}).catch(()=>this.close("Voice floor disconnected"));
  }
  stopMeter(){
    if(this.meter){
      this.meter.port.onmessage=null;
      this.meter.port.postMessage("stop");
      this.meter=undefined;
    }
    voiceMotion.level=undefined;
    voiceTelemetry.dispatchEvent(new Event("motion"));
  }
  feedback(feedback:"audio"|"caption"){
    if(this.current)void this.control({feedback,id:this.current,at:Date.now()}).catch(()=>{});
  }
  play(pcm:Float32Array,phrase?:string,alignment?:Alignment){
    const source=this.audio.createBufferSource();
    const buffer=this.audio.createBuffer(1,pcm.length,24000);
    buffer.getChannelData(0).set(pcm);
    source.buffer=buffer;source.connect(this.bus);
    this.playing.add(source);
    const id=this.current!;
    source.onended=()=>{
      if(this.playing.delete(source)&&!this.playing.size&&this.complete===id)this.release(id);
    };
    this.next=Math.max(this.next,this.audio.currentTime+.008);
    let end=pcm.length;
    while(end && Math.abs(pcm[end-1]!)<=.006)end--;
    if(end)this.lastAudible=this.next+buffer.duration-(pcm.length-end)/24000;
    this.captions?.schedule(this.next,buffer.duration,phrase,alignment);
    source.start(this.next);this.next+=buffer.duration;
    this.playCue();
    // Keep visualization off the audible path, even if a worklet fails.
    try{
      if(!this.meter){
        const agent=this.room!.turn!.agent;
        const meter=this.meter=new AudioWorkletNode(this.audio,"m9r-level",{numberOfOutputs:0,processorOptions:{agent,id}});
        meter.port.onmessage=({data})=>{
          if(this.meter===meter&&data.id===id&&data.agent===agent){
            if(!this.audioReported&&data.rms>.001&&this.output.gain.value>0){
              this.audioReported=true;this.feedback("audio");
            }
            voiceMotion.level={...data,at:performance.now(),letter:this.captions?.letter(this.audio.currentTime)};
            voiceTelemetry.dispatchEvent(new Event("motion"));
          }
        };
      }
      source.connect(this.meter);
    }catch(e){console.warn("Speech meter unavailable",e);}
    clearTimeout(this.playbackTimer);
    this.playbackTimer=window.setTimeout(()=>{
      if(this.current===id&&this.playing.size)this.failAudio(id,"Playback stalled");
    },(this.next-this.audio.currentTime)*1000+2000);
  }
  interrupt(onset:boolean){
    const heardId=this.current,heardChars=this.captions?.visible.length??0;
    this.cut();
    if(onset||heardId)void this.control({heardId,heardChars,...(onset?{user:true}:{})})
      .catch(()=>{if(onset)this.close("Floor unavailable");});
  }
  cut(){
    this.cancelCue();
    this.primed=undefined;
    this.partial=undefined;
    this.captions=undefined;
    clearTimeout(this.timer);
    clearTimeout(this.playbackTimer);
    this.stopMeter();
    this.current=this.complete=undefined;
    voiceMotion.thinking=undefined;
    this.staged?.controller?.abort();
    this.staged=undefined;
    this.speech?.abort();this.speech=undefined;
    this.recognition?.close();this.recognition=undefined;
    interruptAudio(()=>{
      this.workers.get("tts")?.postMessage({cancel:true});
      void this.invoke("voice_synthesize",{voice:"cancel",text:""}).catch(e=>console.error("[voice-director]",e));
    },ms=>this.flush(ms));
  }
  flush(ms:number){
      const t=this.audio.currentTime;
      this.bus.gain.cancelScheduledValues(t);
      this.bus.gain.setValueAtTime(1,t).linearRampToValueAtTime(0,t+ms/1000);
      for(const source of this.playing)source.stop(t+ms/1000);
      this.playing.clear();
      this.bus=this.audio.createGain();this.bus.connect(this.output);
      this.next=0;
      this.lastAudible=0;
  }
  connectRecognition(){
    this.recognition=scribe(this.requestToken,()=>{
      if(live===this && this.speaking && !this.muted)void this.control({prep:true}).catch(()=>{});
    },this.members);
    for(const frame of this.frames)this.recognition.push(frame);
  }
  frame(audio:Float32Array,score:number){
    this.frames.push(audio);
    if(this.speaking && (score>.6 || this.quiet<13))this.recognition?.push(audio);
    if(score>.6){
      this.speechEnd=Date.now();
      if(!this.speaking){
        this.discardPrepared();
        this.replaysLeft=2;
        this.utteranceId="voice-"+crypto.randomUUID();
        this.speaking=true;
        voiceMotion.interrupted=voiceMotion.level?.agent??this.room?.turn?.agent;
        voiceMotion.until=performance.now()+150;
        this.interrupt(true);
      }else if(this.quiet>=13 && this.recognition?.reason && this.replaysLeft>0){
        // A paused utterance may resume while its partial local decode is still running.
        this.replaysLeft--;
        this.decoding=undefined;
        this.recognition.close(this.recognition.reason);
        this.recognition=undefined;
      }
      if(this.cloud?.voices && !this.recognition)this.connectRecognition();
      this.version++;clearTimeout(this.timer);this.timer=undefined;this.quiet=0;
    }else if(!this.speaking){
      if(this.frames.length>6)this.frames.shift();
      return;
    }else if(++this.quiet>13)this.frames.pop(); // Don't buffer silence during slow inference.
    if(this.quiet>=13 && !this.timer && !this.decoding){
      const pcm=new Float32Array(this.frames.length*512);
      this.frames.forEach((f,i)=>pcm.set(f,i*512));
      const id=this.decoding=this.version;
      const bytes=Int16Array.from(pcm,v=>Math.max(-32768,Math.min(32767,v*32767)));
      const started=performance.now();
      let backend=this.recognition?"scribe":"whisper";
      const {utteranceId,speechEnd}=this;
      const remaining=()=>Math.max(0,Math.min(2900,speechEnd+2900-Date.now()));
      let localAt:number|undefined;
      const report=(error?:unknown)=>{
        const stt={utteranceId,speechEnd,commitAt:Date.now(),backend,fallbackReason:remote?.reason||null,audioMs:pcm.length/16,elapsedMs:Math.round(performance.now()-started),
          scribeMs:remote?Math.round((backend==="scribe"?performance.now():localAt??performance.now())-started):0,
          whisperMs:localAt===undefined?0:Math.round(performance.now()-localAt),
          ...(error===undefined?{}:{error:String(error).slice(0,300)})};
        void this.control({stt}).catch(e=>console.error("[voice-director] STT report failed",e));
      };
      const local=async()=>{
        localAt=performance.now();
        const data=new Uint8Array(bytes.buffer) as unknown as Record<string,unknown>;
        const ms=remaining(),timeout=Error("Local recognition timeout");
        if(!ms)throw timeout;
        let timer:ReturnType<typeof setTimeout>|undefined;
        try{
          const result=await Promise.race([this.invoke("voice_transcribe",data,{headers:{"x-m9r-stt-ms":String(ms)}}),
            new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(timeout),ms);})]);
          if(!remaining())throw timeout;
          return result;
        }finally{clearTimeout(timer);}
      };
      const remote=this.recognition;
      // An unopened socket hasn't sent any audio. Give local decoding the
      // remaining deadline immediately, while allowing a late commit to win.
      const transcript=remote?new Promise<unknown>((resolve,reject)=>{
        let earlyFailure:Error|undefined;
        const recover=()=>{
          if(earlyFailure)return reject(earlyFailure);
          if(localAt!==undefined)return;
          if(live!==this||id!==this.version){
            // Speech resumed before the previous commit timed out. Keep a healthy
            // socket across pauses. Both recovery paths share a bounded replay budget.
            if(live===this&&this.recognition===remote&&remote.reason&&this.speaking&&!this.muted&&this.replaysLeft>0){
              this.replaysLeft--;
              remote.close(remote.reason);
              this.connectRecognition();
            }
            return resolve(undefined);
          }
          this.retryStt=id;backend="whisper";this.reportFrame?.();
          void local().then(resolve,error=>{
            if(remote.reason || !remaining())reject(error);
            else earlyFailure=error instanceof Error?error:new Error("Local recognition failed");
          });
        };
        void remote.finish(remaining(),recover).then(text=>{
          if(text===undefined)return recover();
          if(remaining() && live===this && id===this.version){backend="scribe";resolve(text);}
          else if(localAt===undefined)resolve(undefined);
        },reject);
        if(remote.connecting)recover();
      }).finally(()=>{if(remote.reason)remote.close(remote.reason);}):local();
      void transcript.then(value=>{
        if(live!==this || id!==this.version || this.muted || !this.speaking)return;
        report();
        const text=String(value??"").trim();
        this.timer=window.setTimeout(()=>this.finishSpeech(text),endDelay(text,Date.now()-speechEnd));
      }).catch(error=>{
        if(live!==this||id!==this.version||this.muted||!this.speaking)return;
        report(error??"Unknown STT failure");
        this.retryUntil=performance.now()+3000;
        this.finishSpeech("");
      }).finally(()=>{if(this.decoding===id)this.decoding=undefined;if(this.retryStt===id){this.retryStt=undefined;if(live===this)this.reportFrame?.();}});
    }
    if(this.frames.length>900){this.version++;this.retryUntil=performance.now()+3000;this.finishSpeech("");}
  }
  finishSpeech(text:string){
    this.recognition?.close();this.recognition=undefined;
    this.timer=undefined;this.frames=[];this.speaking=false;this.quiet=0;
    const {utteranceId}=this;
    void this.control({user:false,utteranceId,speechEnd:this.speechEnd,transcript:live===this && !this.muted?text:""}).then(async result=>{
      if(result!=="handled" && text && live===this && !this.muted)await this.send(text,this.members,utteranceId);
      if(text && live===this && !this.muted && !this.speaking && this.utteranceId===utteranceId && this.cloud?.model==="eleven_v4_turbo")this.primeVoice();
    }).catch(()=>this.close("Could not deliver speech"));
  }
  mute(){
    this.cancelCue();
    this.discardPrepared();
    this.muted=!this.muted;
    for(const track of this.stream?.getTracks()??[])track.enabled=!this.muted;
    if(this.muted){this.recognition?.close();this.recognition=undefined;this.frames=[];this.version++;if(this.speaking){clearTimeout(this.timer);this.timer=undefined;this.speaking=false;}}
    void this.control({muted:this.muted}).catch(()=>this.close("Mute failed"));
  }
  close(message?:string){
    this.discardPrepared();
    if(live!==this)return;
    voiceMotion.interrupted=undefined;voiceMotion.until=0;
    live=undefined;this.stopRing?.();this.cut();clearInterval(this.meterTimer);clearTimeout(this.synthesisTimer);
    this.tap?.disconnect();
    this.stream?.getTracks().forEach(t=>t.stop());
    this.workers.forEach(w=>w.terminate());
    void this.control({mode:"off"}).catch(()=>{});
    void this.audio.close().catch(()=>{});
    voiceTelemetry.dispatchEvent(new CustomEvent("frame",{detail:{callMode:"off",activeSpeaker:null,floorQueue:[],speakingState:"off",rms:{}}}));
    this.ended(message);
  }
}
export function startCall(mode:Mode,members:string[],invoke:Invoke,send:Call["send"],ended:Call["ended"]){
  if(live)return;
  const call=live=new Call(mode,members,invoke,send,ended);
  void call.start().catch(e=>call.close(String(e)));
}
export function muteCall(){live?.mute();return live?.muted;}
export function muteSpeaker(){
  if(!live)return;
  const gain=live.output.gain;
  gain.value=gain.value?0:1;
  return gain.value===0;
}
