type Token=(kind:"tts_websocket"|"realtime_scribe")=>Promise<string>;
const root="wss://api.elevenlabs.io/v1/";
const encode=(x:Float32Array)=>btoa(String.fromCharCode(...new Uint8Array(
  Int16Array.from(x,v=>Math.max(-32768,Math.min(32767,v*32767))).buffer)));

export function flash(token:Token,voice:string,text:string,signal:AbortSignal,play:(pcm:Float32Array)=>void){
  return new Promise<boolean>(resolve=>{
    let socket:WebSocket|undefined,done=false,played=false;
    const finish=(ok=false)=>{
      if(done)return;
      done=true;clearTimeout(timer);signal.removeEventListener("abort",abort);
      socket?.close();resolve(ok);
    };
    const abort=()=>finish(true);
    let timer=setTimeout(()=>finish(),6000);
    if(signal.aborted)return abort();
    signal.addEventListener("abort",abort,{once:true});
    void token("tts_websocket").then(key=>{
      if(done||!key)return finish();
      const ws=socket=new WebSocket(root+"text-to-speech/"+encodeURIComponent(voice)+
        "/stream-input?model_id=eleven_flash_v2_5&output_format=pcm_24000&single_use_token="+encodeURIComponent(key));
      ws.onerror=ws.onclose=()=>finish();
      ws.onopen=()=>{
        if(done)return;
        ws.send(JSON.stringify({text:" "}));
        ws.send(JSON.stringify({text:text+" ",flush:true}));
        ws.send(JSON.stringify({text:""}));
      };
      ws.onmessage=e=>{
        if(done)return;
        try{
          const m=JSON.parse(e.data);
          if(m.error||m.message_type==="error")return finish();
          if(m.audio){
            const pcm=new Int16Array(Uint8Array.from(atob(m.audio),c=>c.charCodeAt(0)).buffer);
            if(!pcm.length)return finish();
            play(Float32Array.from(pcm,x=>x/32768));played=true;
            clearTimeout(timer);timer=setTimeout(()=>finish(),5000);
          }
          if(m.isFinal||m.is_final)finish(played);
        }catch{finish();}
      };
    }).catch(()=>finish());
  });
}

// One socket per VAD utterance. Keep local frames for Whisper until a final commit arrives.
export function scribe(token:Token){
  let socket:WebSocket|undefined,ready=false,closed=false,committed=false;
  const pending:string[]=[];
  let resolve!:(text?:string)=>void;
  const result=new Promise<string|undefined>(r=>{resolve=r;});
  function close(text?:string){
    if(closed)return;
    closed=true;clearTimeout(timer);pending.length=0;socket?.close();resolve(text);
  }
  let timer=setTimeout(()=>close(),5000);
  function send(audio:string,commit=false){
    if(closed)return;
    const data=JSON.stringify({message_type:"input_audio_chunk",audio_base_64:audio,sample_rate:16000,commit});
    if(!ready)pending.push(data);
    else if(socket!.readyState>1)close();
    else socket!.send(data);
  }
  void token("realtime_scribe").then(key=>{
    if(!key||closed)return close();
    const ws=socket=new WebSocket(root+"speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual&token="+encodeURIComponent(key));
    ws.onopen=()=>{
      if(closed)return;
      ready=true;if(!committed)clearTimeout(timer);
      for(const data of pending)ws.send(data);
      pending.length=0;
    };
    ws.onerror=ws.onclose=()=>close();
    ws.onmessage=e=>{
      try{
        const m=JSON.parse(e.data);
        if(m.message_type==="committed_transcript")close(committed?m.text?.trim()||undefined:undefined);
        else if(!["session_started","partial_transcript"].includes(m.message_type))close();
      }catch{close();}
    };
  }).catch(()=>close());
  return {push(frame:Float32Array){if(!closed&&!committed)send(encode(frame));},close,
    finish(){
      if(!closed){
        committed=true;clearTimeout(timer);timer=setTimeout(()=>close(),3000);
        send(encode(new Float32Array(512)),true);
      }
      return result;
    }};
}
