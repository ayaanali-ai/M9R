export function voiceAssetRoot(origin: string) {
  return new URL("/voice/", origin).href;
}

// A soft rising pair. Schedule on the audio clock so setup never waits for the tone.
export function ringback(audio:AudioContext,output:AudioNode=audio.destination){
  const sounds=new Set<OscillatorNode>(),out=audio.createGain(),start=audio.currentTime;
  out.connect(output);
  function ring(){
    const t=audio.currentTime;
    for(const [i,hz] of [392,523.25].entries()){
      const at=t+i*.155,osc=audio.createOscillator(),gain=audio.createGain();
      osc.frequency.value=hz;
      gain.gain.setValueAtTime(0,at).linearRampToValueAtTime(.075,at+.018)
        .linearRampToValueAtTime(.026,at+.16).linearRampToValueAtTime(0,at+.48);
      osc.connect(gain).connect(out);
      sounds.add(osc);
      osc.onended=()=>{if(sounds.delete(osc)&&!sounds.size)ring();};
      osc.start(at);osc.stop(i?t+2.55:at+.49);
    }
  }
  ring();
  return ()=>{
    if(!sounds.size)return;
    // Let the first attack land even on a warm connection. Never hold up the mic.
    const fade=Math.max(start+.08,audio.currentTime),end=fade+.055;
    out.gain.setValueAtTime(1,fade).linearRampToValueAtTime(0,end);
    for(const osc of sounds){osc.onended=null;osc.stop(end);}
    sounds.clear();
  };
}

export function configureLocalVoice(env: {
  allowLocalModels: boolean; allowRemoteModels: boolean; localModelPath: string;
}, origin: string) {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = voiceAssetRoot(origin);
}

export function interruptAudio(cancel:()=>void,flush:(ms:number)=>void){
  cancel();
  flush(25);
}
export function endDelay(text:string,quietMs:number){
  // Scribe punctuates intermediate commits. Count silence from the last voiced
  // frame so recognition runs inside the pause budget, including slow fallback.
  const incomplete=/\b(and|or|but|uh|um|wait|because|then|so|to)[\s.,!?…]*$/i.test(text);
  return Math.max(0,(incomplete?1200:900)-quietMs);
}
export async function vadFrame(frame:Float32Array,run:(audio:Float32Array)=>Promise<number>,context:Float32Array){
  if(frame.length!==512 || context.length!==64)throw Error("Invalid Silero frame");
  const audio=new Float32Array(576);
  audio.set(context);audio.set(frame,64);context.set(frame.subarray(448));
  return run(audio);
}
export async function clauseStream(tts:{stream(text:import("kokoro-js").TextSplitterStream,opts:{voice:string}):AsyncIterable<{audio:{audio:Float32Array}}>},
 text:string,voice:string,signal:AbortSignal,play:(pcm:Float32Array)=>void){
 const {TextSplitterStream}=await import("kokoro-js");
 if(signal.aborted)return;
 const input=new TextSplitterStream();
 input.push(text);
 input.close();
 for await(const part of tts.stream(input,{voice})){
   if(signal.aborted)return;
   play(part.audio.audio);
   if(signal.aborted)return;
 }
}
