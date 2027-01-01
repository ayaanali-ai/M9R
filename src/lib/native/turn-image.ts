import {decode} from "fast-png";
import {encode} from "jpeg-js";
import {parentPort,workerData} from "node:worker_threads";

export function resizeTurnImage({image,width,height}:{image:string;width:number;height:number}){
  const png=Buffer.from(image.slice("data:image/png;base64,".length),"base64");
  if(width*height>16_777_216||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height)
    throw Error("Preview dimensions disagree");
  const {data,channels,depth}=decode(png);
  if(depth!==8||channels<3)throw Error("Unsupported preview");
  const w=Math.min(1280,width),h=Math.max(1,Math.round(height*w/width));
  const rgba=Buffer.alloc(w*h*4,255);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const src=(Math.floor((y+.5)*height/h)*width+Math.floor((x+.5)*width/w))*channels;
    const dst=(y*w+x)*4;
    for(let i=0;i<3;i++)rgba[dst+i]=data[src+i]!;
  }
  const frame={width:w,height:h,data:rgba};
  let out=encode(frame,72).data;
  if(out.length>51200)out=encode(frame,Math.max(32,Math.floor(62*51200/out.length))).data;
  return {image:"data:image/jpeg;base64,"+out.toString("base64"),imageWidth:w,imageHeight:h};
}
if(parentPort&&workerData?.kind==="m9r-turn-image")parentPort.postMessage(resizeTurnImage(workerData));
