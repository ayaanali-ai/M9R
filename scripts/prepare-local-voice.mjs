// Explicit developer provisioning. No model fetches at call time.
import { createHash } from "node:crypto";
import { readFile, mkdir, copyFile, writeFile, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const pill=fileURLToPath(new URL("../pill/",import.meta.url));
const root=join(pill,"public","voice");
const dist=join(pill,"node_modules","onnxruntime-web","dist");
const files=(await readdir(dist)).filter(f=>/^ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs)$/.test(f));
if(!files.some(f=>f.endsWith(".wasm")))throw Error("Missing local ORT WASM runtime");
await mkdir(root,{recursive:true});
for(const file of files)await copyFile(join(dist,file),join(root,file));
const expected={
 "silero.onnx":"b3e3a900c0d70e67b5e2b90a33ad856ee7947930",
 "model_quantized.onnx":"fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
 "af_heart.bin":"d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b",
 "am_adam.bin":"162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716",
 "bm_george.bin":"c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc",
 "config.json":"790faf216e7e3f490e71e8bc80df79ed8941101c",
 "tokenizer.json":"4280f55fc1c32211bc9bb4d55545759a00054ecd",
 "tokenizer_config.json":"5c81e9a3a06db9139900d6ee5b60e8bb701ccb0b"
};
async function fetchAsset(url,path,size){
  const hash=expected[basename(path)];
  if(!hash)throw Error("Missing pinned digest for "+path);
  const matches=bytes=>(hash.length===40 ? createHash("sha1").update("blob "+bytes.length+"\0") : createHash("sha256")).update(bytes).digest("hex")===hash;
  const cached=await readFile(path).catch(()=>null);
  if(cached && matches(cached))return;
  const res=await fetch(url);
  if(!res.ok)throw Error(path+" "+res.status);
  const bytes=new Uint8Array(await res.arrayBuffer());
  if(!matches(bytes) || !bytes.length || (size && bytes.length!==size))throw Error("Incomplete "+path);
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path,bytes);
  console.log(path,bytes.length);
}
await fetchAsset("https://raw.githubusercontent.com/snakers4/silero-vad/6478567951ae5c9979ad7b234185b5515f4be7a1/src/silero_vad/data/silero_vad.onnx",join(root,"silero.onnx"),2327524);
for(const [model,rev,extra] of [
  ["Kokoro-82M-v1.0-ONNX","1939ad2a8e416c0acfeecc08a694d14ef25f2231",
    {"onnx/model_quantized.onnx":92361116,"voices/af_heart.bin":522240,"voices/am_adam.bin":522240,"voices/bm_george.bin":522240}],
]){
  for(const [file,size] of Object.entries({"config.json":0,"tokenizer_config.json":0,"tokenizer.json":0,...extra}))
    await fetchAsset("https://huggingface.co/onnx-community/"+model+"/resolve/"+rev+"/"+file,join(root,"onnx-community",model,file),size);
}
