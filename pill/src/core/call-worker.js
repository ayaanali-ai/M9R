// One worker per job. Slow clause synthesis can never queue ahead of VAD.
import { clauseStream, configureLocalVoice, vadFrame, voiceAssetRoot } from "./call-audio";
const root=voiceAssetRoot(self.location.origin);
const kokoro="onnx-community/Kokoro-82M-v1.0-ONNX";
const localFetch=self.fetch.bind(self);
self.fetch=(resource,init)=>{
  let url=new URL(resource.url??resource,root);
  // kokoro-js resolves voice embeddings against a fixed repository URL.
  if(url.href.startsWith("https://huggingface.co/"+kokoro+"/resolve/main/voices/"))
    url=new URL(kokoro+"/voices/"+url.pathname.split("/").pop(),root);
  if(!url.href.startsWith(root))throw Error("Voice assets must be local");
  return localFetch(url.href,init);
};
let generation=0;
let model,ort,job,state,decoder,chain=Promise.resolve();
const context=new Float32Array(64);
async function initialize(kind,voices){
  job=kind;
  if(kind==="vad"){
    ort=await import("onnxruntime-web/wasm");
    ort.env.wasm.numThreads=1;
    ort.env.wasm.wasmPaths=root;
    model=await ort.InferenceSession.create(root+"silero.onnx",{executionProviders:["wasm"]});
    state=new ort.Tensor("float32",new Float32Array(256),[2,1,128]);
    await handle({audio:new Float32Array(512),warm:true});
    state=new ort.Tensor("float32",new Float32Array(256),[2,1,128]);
  }else{
    const {env}=await import("@huggingface/transformers");
    configureLocalVoice(env, self.location.origin);
    env.backends.onnx.wasm.wasmPaths=root;
    env.backends.onnx.wasm.numThreads=1;
    {
      const {KokoroTTS}=await import("kokoro-js");
      model=await KokoroTTS.from_pretrained(kokoro,{dtype:"q8",device:"wasm"});
      for(const voice of voices)await model.generate("Hi.",{voice});
    }
  }
  self.postMessage({ready:true});
}
async function handle(msg){
  if(msg.init)return initialize(msg.init,msg.voices);
  const {id,audio,text,voice}=msg;
  if(job==="vad"){
    const start=performance.now();
    const score=await vadFrame(audio,async input=>{
      const out=await model.run({input:new ort.Tensor("float32",input,[1,576]),state,sr:new ort.Tensor("int64",BigInt64Array.of(16000n),[])});
      state=out.stateN;
      return out.output.data[0];
    },context);
    if(!msg.warm)self.postMessage({score,audio,level:Math.sqrt(audio.reduce((sum,v)=>sum+v*v,0)/audio.length),ms:performance.now()-start},[audio.buffer]);
  }else{
    self.postMessage({id,started:true});
    decoder=new AbortController();
    await clauseStream(model,text,voice,decoder.signal,pcm=>self.postMessage({id,pcm},[pcm.buffer]));
    self.postMessage({id,done:true});
  }
}
self.onmessage=({data})=>{
  if(data.cancel){generation++;decoder?.abort();return;}
  const token=generation;
  chain=chain.then(()=>token===generation?handle(data):undefined).catch(e=>self.postMessage({error:String(e)}));
};
