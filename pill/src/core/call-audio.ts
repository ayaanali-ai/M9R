export function voiceAssetRoot(origin: string) {
  return new URL("/voice/", origin).href;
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
  flush(40);
}
export function endDelay(text:string){
  if(/\b(and|or|but|uh|um|wait|because|then|so|to)[\s.,!?…]*$/i.test(text))return 800;
  return /[.!?]\s*$/.test(text)?0:320;
}
export async function vadFrame(frame:Float32Array,run:(audio:Float32Array)=>Promise<number>,context:Float32Array){
  if(frame.length!==512 || context.length!==64)throw Error("Invalid Silero frame");
  const audio=new Float32Array(576);
  audio.set(context);audio.set(frame,64);context.set(frame.subarray(448));
  return run(audio);
}
export async function clauseStream(tts:{stream(text:string,opts:{voice:string}):AsyncIterable<{audio:{audio:Float32Array}}>},
 text:string,voice:string,signal:AbortSignal,play:(pcm:Float32Array)=>void){
 for await(const part of tts.stream(text,{voice})){
   if(signal.aborted)return;
   play(part.audio.audio);
   if(signal.aborted)return;
 }
}
