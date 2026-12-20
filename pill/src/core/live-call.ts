import { flash, scribe } from "./eleven";
import { spoken, voiceFor } from "../../../src/lib/native/voice-identity";
import { endDelay, interruptAudio } from "./call-audio";
import { stopSpeaking } from "./voice";

type Mode="solo"|"huddle";
type Seat={id:string;agent:string;voiceId:string;text:string};
type Room={activeSpeaker:string|null;thinking?:string;turn?:Seat;upcoming?:Seat;floorQueue:string[];callMode:Mode};
type Invoke=(name:string,args?:Record<string,unknown>)=>Promise<unknown>;
export const voiceTelemetry=new EventTarget();
let live:Call|undefined;
export function syncVoice(room?:Room){live?.update(room);}
export function disconnectVoice(){live?.close();}
export function preemptTyped(){
  if(!live)return;
  live.version++;live.frames=[];live.speaking=false;live.quiet=0;
  live.cut();
}
export function calling(){return Boolean(live);}
export function playbackVoice(agentId:unknown, voiceId:unknown){
  const expected=voiceFor(agentId);
  return expected && expected===voiceId ? expected : undefined;
}
type Level={agent:string;id:string;rms:number;low:number;mid:number;high:number;at:number};
export const voiceMotion:{level?:Level;thinking?:string;interrupted?:string;until:number}={until:0};
class Call {
  audio=new AudioContext({sampleRate:16000});
  stream?:MediaStream;
  tap?:AudioWorkletNode;
  voices?:Record<string,string>;
  speech?:AbortController;
  recognition?:ReturnType<typeof scribe>;
  token=async(voiceToken:string)=>String(await this.control({voiceToken})??"");
  workers=new Map<string,Worker>();
  playing=new Set<AudioBufferSourceNode>();
  bus=this.audio.createGain();
  meter?:AudioWorkletNode;
  next=0;
  room?:Room;
  current?:string;
  staged?:{id:string;audio:Float32Array[];done:boolean};
  last?:string;
  ready=false;
  muted=false;
  speaking=false;
  frames:Float32Array[]=[];
  quiet=0;
  speechEnd=0;
  version=0;
  decoding=false;
  retryUntil=0;
  timer?:number;
  synthesisTimer?:number;
  playbackTimer?:number;
  complete?:string;
  meterTimer?:number;
  micLevel=0;
  pendingFrames=0;
  readonly mode:Mode;
  readonly members:string[];
  readonly invoke:Invoke;
  readonly send:(text:string,to:string[])=>Promise<unknown>;
  readonly ended:(message?:string)=>void;
  constructor(mode:Mode,members:string[],invoke:Invoke,send:Call["send"],ended:Call["ended"]){
    this.mode=mode;this.members=members;this.invoke=invoke;this.send=send;this.ended=ended;
    this.bus.connect(this.audio.destination);
  }
  control(body:Record<string,unknown>){return this.invoke("voice_control",{body});}
  chime(hz:number){
    const osc=this.audio.createOscillator(),gain=this.audio.createGain(),t=this.audio.currentTime;
    osc.frequency.value=hz;gain.gain.setValueAtTime(0,t).linearRampToValueAtTime(.036,t+.014).linearRampToValueAtTime(0,t+.14);
    osc.connect(gain).connect(this.audio.destination);osc.start();osc.stop(t+.15);
  }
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
        reject(Error(why));this.close("Local voice unavailable. "+why.slice(0,110));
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
          if(m.pcm)this.staged.audio.push(m.pcm);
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
    await Promise.all([this.worker("vad"),...this.members.map(async agent=>{
      const voice=voiceFor(agent);
      if(voice==="bm_george")return this.worker("tts");
      if(voice)await this.nativePcm(voice,"Ready.");
    }),
      this.audio.audioWorklet.addModule(new URL("./mic-worklet.js?no-inline",import.meta.url))]);
    if(live!==this)return;
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:{exact:true},noiseSuppression:true,channelCount:1}});
    if(live!==this){stream.getTracks().forEach(t=>t.stop());return;}
    this.stream=stream;
    this.tap=new AudioWorkletNode(this.audio,"m9r-frame");
    this.tap.port.onmessage=({data})=>{
      if(this.muted||live!==this||this.pendingFrames>=3)return;
      this.pendingFrames++;
      this.workers.get("vad")!.postMessage({audio:data},[data.buffer]);
    };
    const config=await this.control({mode:this.mode,members:this.members});
    if(typeof config==="string"&&config.startsWith("{"))this.voices=JSON.parse(config).voices;
    if(live!==this)return;
    this.ready=true;
    this.audio.createMediaStreamSource(stream).connect(this.tap).connect(this.audio.destination);
    this.chime(260);
    this.meterTimer=window.setInterval(()=>{
      const level=voiceMotion.level;
      const speaker=this.room?.activeSpeaker;
      const amplitudes=Object.fromEntries(this.members.map(m=>[m,m===speaker&&level?.agent===m&&performance.now()-level.at<100?level.rms:0]));
      const speakingState=this.playing.size?"speaking":this.speaking&&this.decoding?"transcribing":
        this.speaking?"listening":this.current||this.room?.thinking?"thinking":"listening";
      voiceTelemetry.dispatchEvent(new CustomEvent("frame",{detail:{callMode:this.mode,activeSpeaker:speaker??null,
        floorQueue:this.room?.floorQueue??[],speakingState,retry:!this.speaking&&performance.now()<this.retryUntil,
        rms:{...amplitudes,you:this.muted?0:this.micLevel}}}));
    },50);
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
    const {id}=seat,text=spoken(seat.text);
    const remote=this.voices?.[seat.agent];
    if(remote && this.current===id){
      const controller=this.speech=new AbortController();
      const ok=await flash(this.token,remote,text,controller.signal,pcm=>this.play(pcm));
      if(controller.signal.aborted||this.current!==id)return;
      this.speech=undefined;
      if(ok)return this.finishAudio(id);
      console.warn("[voice-director] Flash unavailable, using local speech");
      if(this.playing.size)this.flush(25);
    }
    if(this.voices && this.current===id){
      void this.control({localFallback:seat.agent}).catch(e=>console.warn("[voice-director]",e));
      voiceTelemetry.dispatchEvent(new CustomEvent("fallback",{detail:seat.agent}));
    }
    if(voice==="bm_george"){
      this.workers.get("tts")!.postMessage({id,text,voice});
      return;
    }
    try{
      for(const clause of text.split(/(?<=[,;:!?.])\s+/)){
        const pcm=await this.nativePcm(voice,clause);
        if(this.current===id)this.play(pcm);
        else if(this.staged?.id===id)this.staged.audio.push(pcm);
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
  update(room?:Room){
    this.room=room;
    if(!this.ready)return;
    if(!room){this.close();return;}
    const turn=room.turn;
    if(this.current && this.current!==turn?.id)this.cut();
    voiceMotion.thinking=this.speaking?undefined:room.thinking;
    if(this.speaking||!turn)return;
    if(!this.current && turn.id!==this.last){
      this.current=this.last=turn.id;
      const voice=playbackVoice(turn.agent,turn.voiceId);
      if(!voice){
        console.error("[voice-director] "+JSON.stringify({event:"identity_rejected",agentId:turn.agent,id:turn.id}));
        this.staged=undefined;
        this.release(turn.id,true);
        return;
      }
      if(!spoken(turn.text))return this.failAudio(turn.id,"No speakable text");
      this.chime(190);
      const staged=this.staged;
      this.staged=undefined;
      if(staged?.id===turn.id){
        for(const pcm of staged.audio)this.play(pcm);
        if(staged.done)this.finishAudio(turn.id);
      }else void this.synthesize(turn,voice);
    }
    const next=room.upcoming;
    const nextVoice=next && playbackVoice(next.agent,next.voiceId);
    if(next && nextVoice && !this.voices?.[next.agent] && !this.staged && spoken(next.text)){
      this.staged={id:next.id,audio:[],done:false};
      void this.synthesize(next,nextVoice);
    }
  }
  finishAudio(id:string){
    this.complete=id;
    if(!this.playing.size)this.release(id);
  }
  releaseFailed(id:string){
    void this.control({release:id,failed:true}).catch(e=>console.error("[voice-director]",e));
  }
  release(id:string,rejected=false){
    if(this.current!==id)return;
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
  }
  play(pcm:Float32Array){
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
    source.start(this.next);this.next+=buffer.duration;
    // Keep visualization off the audible path, even if a worklet fails.
    try{
      if(!this.meter){
        const agent=this.room!.turn!.agent;
        const meter=this.meter=new AudioWorkletNode(this.audio,"m9r-level",{numberOfOutputs:0,processorOptions:{agent,id}});
        meter.port.onmessage=({data})=>{
          if(this.meter===meter&&data.id===id&&data.agent===agent)voiceMotion.level={...data,at:performance.now()};
        };
      }
      source.connect(this.meter);
    }catch(e){console.warn("Speech meter unavailable",e);}
    clearTimeout(this.playbackTimer);
    this.playbackTimer=window.setTimeout(()=>{
      if(this.current===id&&this.playing.size)this.failAudio(id,"Playback stalled");
    },(this.next-this.audio.currentTime)*1000+2000);
  }
  cut(){
    clearTimeout(this.timer);
    clearTimeout(this.playbackTimer);
    this.stopMeter();
    this.current=this.complete=undefined;
    voiceMotion.thinking=undefined;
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
      this.bus=this.audio.createGain();this.bus.connect(this.audio.destination);
      this.next=0;
  }
  frame(audio:Float32Array,score:number){
    this.frames.push(audio);
    if(this.speaking && (score>.6 || this.quiet<13))this.recognition?.push(audio);
    if(score>.6){
      this.speechEnd=Date.now();
      if(!this.speaking){
        this.speaking=true;
        voiceMotion.interrupted=voiceMotion.level?.agent??this.room?.turn?.agent;
        voiceMotion.until=performance.now()+150;
        this.cut();
        if(this.voices){
          this.recognition=scribe(this.token,()=>{
            if(live===this && this.speaking && !this.muted)void this.control({prep:true}).catch(()=>{});
          });
          this.frames.forEach(frame=>this.recognition!.push(frame));
        }
        void this.control({user:true}).catch(()=>this.close("Floor unavailable"));
      }
      this.version++;clearTimeout(this.timer);this.timer=undefined;this.quiet=0;
    }else if(!this.speaking){
      if(this.frames.length>6)this.frames.shift();
      return;
    }else if(++this.quiet>13)this.frames.pop(); // Don't buffer silence during slow inference.
    if(this.quiet>=13 && !this.timer && !this.decoding){
      const pcm=new Float32Array(this.frames.length*512);
      this.frames.forEach((f,i)=>pcm.set(f,i*512));
      this.decoding=true;
      const id=this.version;
      const bytes=Int16Array.from(pcm,v=>Math.max(-32768,Math.min(32767,v*32767)));
      const started=performance.now();
      let backend=this.recognition?"scribe":"whisper";
      const report=(error?:unknown)=>{
        const stt={backend,fallbackReason:remote?.reason||null,audioMs:pcm.length/16,elapsedMs:Math.round(performance.now()-started),
          ...(error===undefined?{}:{error:String(error).slice(0,300)})};
        void this.control({stt}).catch(e=>console.error("[voice-director] STT report failed",e));
      };
      const local=()=>this.invoke("voice_transcribe",new Uint8Array(bytes.buffer) as unknown as Record<string,unknown>);
      const remote=this.recognition;
      const transcript=remote?remote.finish().then(text=>{
        if(text!==undefined || !remote.reason || live!==this || id!==this.version)return text;
        backend="whisper";return local();
      }):local();
      void transcript.then(value=>{
        if(live===this)report();
        if(live!==this || id!==this.version || this.muted || !this.speaking)return;
        const text=String(value??"").trim();
        this.timer=window.setTimeout(()=>this.finishSpeech(text),endDelay(text));
      }).catch(error=>{
        if(live!==this)return;
        report(error??"Unknown STT failure");
        if(id!==this.version||this.muted||!this.speaking)return;
        this.retryUntil=performance.now()+3000;
        this.finishSpeech("");
      }).finally(()=>{this.decoding=false;});
    }
    if(this.frames.length>900){this.version++;this.retryUntil=performance.now()+3000;this.finishSpeech("");}
  }
  finishSpeech(text:string){
    this.recognition?.close();this.recognition=undefined;
    this.timer=undefined;this.frames=[];this.speaking=false;this.quiet=0;
    void this.control({user:false,speechEnd:this.speechEnd,transcript:live===this && !this.muted?text:""}).then(async result=>{
      if(result!=="handled" && text && live===this && !this.muted)await this.send(text,this.members);
    }).catch(()=>this.close("Could not deliver speech"));
  }
  mute(){
    this.muted=!this.muted;
    for(const track of this.stream?.getTracks()??[])track.enabled=!this.muted;
    if(this.muted){this.recognition?.close();this.recognition=undefined;this.frames=[];this.version++;if(this.speaking){clearTimeout(this.timer);this.timer=undefined;this.speaking=false;}}
    void this.control({muted:this.muted}).catch(()=>this.close("Mute failed"));
  }
  close(message?:string){
    if(live!==this)return;
    voiceMotion.interrupted=undefined;voiceMotion.until=0;
    live=undefined;this.cut();clearInterval(this.meterTimer);clearTimeout(this.synthesisTimer);
    this.tap?.disconnect();
    this.stream?.getTracks().forEach(t=>t.stop());
    this.workers.forEach(w=>w.terminate());
    void this.control({mode:"off"}).catch(()=>{});
    this.chime(155);
    window.setTimeout(()=>{void this.audio.close().catch(()=>{});},160);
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
