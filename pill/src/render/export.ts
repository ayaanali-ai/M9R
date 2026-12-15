import { Muxer, ArrayBufferTarget } from "./vendor/mp4-muxer.mjs";
import type { Session } from "../../../src/lib/native/render-contract";
import { openStage,type Client } from "./client";

export async function exportVideo(client: Client,session: Session,progress:(n:number)=>void) {
  const width=1920,height=1080,count=Math.round((session.duration??6)*60);
  const stage=await openStage(client,session);
  async function encode(hardwareAcceleration:HardwareAcceleration) {
    const config: VideoEncoderConfig={codec:"avc1.64002a",hardwareAcceleration,width,height,framerate:60,
      bitrateMode:"variable",bitrate:7500000,avc:{format:"avc"}};
    if(!(await VideoEncoder.isConfigSupported(config)).supported) throw Error("Unsupported H.264 encoder");
    const target=new ArrayBufferTarget();
    const mux=new Muxer({target,video:{codec:"avc",width,height,frameRate:60},fastStart:"in-memory"});
    let failed: Error|undefined;
    const encoder=new VideoEncoder({output:(chunk,meta)=>mux.addVideoChunk(chunk,meta),error:e=>{failed=e;}});
    try {
      encoder.configure(config);
      for(let i=0;i<count;i++){
        while(encoder.encodeQueueSize>=6 && !failed) await new Promise(r=>setTimeout(r,4));
        if(failed) throw failed;
        const {bitmap}=await stage.frame(i/60,width,height);
        try {
          const timestamp=Math.round(i*1e6/60);
          const frame=new VideoFrame(bitmap,{timestamp,duration:Math.round((i+1)*1e6/60)-timestamp});
          try { encoder.encode(frame,{keyFrame:i%120===0}); }
          finally { frame.close(); }
        } finally { bitmap.close(); }
        if(i%12===0) progress(Math.floor(100*i/count));
      }
      await encoder.flush();
      if(failed) throw failed;
      mux.finalize();
      return target.buffer;
    } finally { if(encoder.state!=="closed") encoder.close(); }
  }
  try {
    const file=await encode("prefer-hardware").catch(()=>encode("prefer-software"));
    return await client.api<string>("mp4?id="+session.sessionId,file);
  } finally {stage.close();}
}
