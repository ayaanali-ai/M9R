import {callNames} from "./call-names";
type Token=(kind:"tts_websocket"|"ttd_websocket"|"realtime_scribe")=>Promise<string>;
const root="wss://api.elevenlabs.io/v1/";
const encode=(x:Float32Array)=>btoa(String.fromCharCode(...new Uint8Array(
  Int16Array.from(x,v=>Math.max(-32768,Math.min(32767,v*32767))).buffer)));

export function speechSocket(key:string,voice?:string){
  const path=voice===undefined?"text-to-dialogue/stream-input?model_id=eleven_v4_turbo":
    "text-to-speech/"+encodeURIComponent(voice)+"/stream-input?model_id=eleven_flash_v2_5";
  return new WebSocket(root+path+"&output_format=pcm_24000&sync_alignment=true&single_use_token="+encodeURIComponent(key));
}
type SpeechToken=(kind:"tts_websocket"|"ttd_websocket")=>Promise<string|WebSocket>;
export async function streamVoice(token:SpeechToken,voice:string,text:string,signal:AbortSignal,play:(pcm:Float32Array,alignment?:import("./call-captions").Alignment)=>void,dialogue=false,failure?:(reason:string)=>void){
  const deadline=performance.now()+2000;
  let expired=false;
  const stream=(expressive:boolean)=>new Promise<boolean|"partial">(resolve=>{
    let socket:WebSocket|undefined,done=false,played=false;
    const finish=(ok=false,reason="empty-audio")=>{
      if(done)return;
      done=true;clearTimeout(timer);signal.removeEventListener("abort",abort);
      if(!ok)failure?.(reason);
      socket?.close();resolve(!ok&&played?"partial":ok);
    };
    const abort=()=>finish(true);
    let timer=setTimeout(()=>{expired=true;finish(false,"timeout");},Math.max(0,deadline-performance.now()));
    if(signal.aborted)return abort();
    signal.addEventListener("abort",abort,{once:true});
    void token(expressive?"ttd_websocket":"tts_websocket").then(key=>{
      if(done){if(typeof key!=="string")key.close();return;}
      if(!key)return finish(false,"token-unavailable");
      if(typeof key==="string"&&key.startsWith("error:"))return finish(false,key.slice(6));
      const ws=socket=typeof key==="string"?speechSocket(key,expressive?undefined:voice):key;
      ws.onerror=()=>finish(false,"socket-error");
      ws.onclose=e=>finish(false,e?.code?"socket-close-"+e.code:"socket-close");
      const send=()=>{
        if(done)return;
        const messages=expressive?[{voices:[voice]},{inputs:[{voice_id:voice,text,new_turn:false}]},{close_socket:true}]:
          [{text:" ",voice_settings:{stability:.38,similarity_boost:.77}},{text:text+" ",flush:true},{text:""}];
        try{for(const message of messages)ws.send(JSON.stringify(message));}catch{finish(false,"socket-write");}
      };
      ws.onmessage=e=>{
        if(done)return;
        try{
          const m=JSON.parse(e.data);
          if(m.error||m.message_type==="error"||m.type==="error"){
            const code=Number(m.status??m.error?.status??m.code);
            return finish(false,code===401||code===403?"auth-"+code:
              Number.isInteger(code)&&code>=400&&code<=599?"http-"+code:"provider-error");
          }
          if(m.audio){
            const pcm=new Int16Array(Uint8Array.from(atob(m.audio),c=>c.charCodeAt(0)).buffer);
            if(!pcm.length)return finish();
            // Dialogue has PCM-only lead-in and tail chunks. They advance audio, never text.
            const a=m.alignment;
            const timing=a?.char_start_times_ms?{chars:a.chars,charStartTimesMs:a.char_start_times_ms}:
              a??(expressive?{chars:[],charStartTimesMs:[]}:undefined);
            play(Float32Array.from(pcm,x=>x/32768),timing);played=true;
            clearTimeout(timer);timer=setTimeout(()=>finish(false,"stream-timeout"),5000);
          }
          if(m.isFinal||m.is_final||m.is_final_audio_for_turn)finish(played);
        }catch{finish(false,"invalid-frame");}
      };
      if(typeof key!=="string" && ws.readyState===1)send();
      else ws.onopen=send;
    }).catch(()=>finish(false,"token-error"));
  });
  const result=await stream(dialogue);
  return result===false&&dialogue&&!expired&&performance.now()<deadline&&!signal.aborted?stream(false):result;
}

// One socket per VAD utterance. Keep local frames for Whisper until a final commit arrives.
export function scribe(token:Token,prepare?:()=>void,members:readonly string[]=[]){
  // Recognition vocabulary only. Never send free-form aliases, history or task text.
  const names=Object.keys(callNames).filter(id=>members.includes(id)).map(id=>callNames[id]);
  let previous_text=names.length?"Participants: "+names.join(", ")+".":undefined;
  let socket:WebSocket|undefined,ready=false,closed=false,text="",reason="";
  const pending:string[]=[];
  let resolve:((text?:string)=>void)|undefined;
  function close(failure=""){
    if(closed)return;
    closed=true;reason=failure;clearTimeout(timer);pending.length=0;socket?.close();resolve?.();
  }
  let timer=setTimeout(()=>close("connect-timeout"),5000);
  function send(audio:string,commit=false){
    if(closed)return;
    const data=JSON.stringify({message_type:"input_audio_chunk",audio_base_64:audio,sample_rate:16000,commit,previous_text:commit?undefined:previous_text});
    previous_text=undefined;
    if(!ready)pending.push(data);
    else if(socket!.readyState>1)close("disconnected");
    else socket!.send(data);
  }
  void token("realtime_scribe").then(key=>{
    if(!key||closed)return close("token");
    const ws=socket=new WebSocket(root+"speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual&token="+encodeURIComponent(key));
    ws.onopen=()=>{
      if(closed)return;
      ready=true;if(!resolve)clearTimeout(timer);
      for(const data of pending)ws.send(data);
      pending.length=0;
    };
    ws.onerror=ws.onclose=()=>close("disconnected");
    ws.onmessage=e=>{
      try{
        const m=JSON.parse(e.data);
        if(m.message_type==="partial_transcript"){
          if(!closed && prepare && typeof m.text==="string" && m.text.toLowerCase().split(/[\s.,!?]+/).some((w:string)=>w==="chrome"||w==="youtube")){
            prepare();prepare=undefined;
          }
        }else if(m.message_type==="committed_transcript" && typeof m.text==="string"){
          text=(text+" "+m.text).trim();
          if(resolve){clearTimeout(timer);resolve(text);resolve=undefined;}
        }else if(m.message_type!=="session_started")close("remote-error");
      }catch{close("remote-error");}
    };
  }).catch(()=>close("token"));
  return {push(frame:Float32Array){if(!closed)send(encode(frame));},close,get reason(){return reason;},
    get connecting(){return !closed && !ready;},
    async finish(remainingMs=650,stalled?:()=>void){
      if(closed)return;
      clearTimeout(timer);timer=setTimeout(()=>{
        if(!stalled)return close("commit-timeout");
        reason="commit-timeout";
        stalled();
      },Math.min(650,remainingMs));
      return new Promise<string|undefined>(r=>{
        resolve=r;send(encode(new Float32Array(512)),true);
      });
    }};
}
