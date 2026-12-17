class FrameTap extends AudioWorkletProcessor {
  block = new Float32Array(512);
  offset = 0;
  process(inputs){
    const input=inputs[0]?.[0];
    if(input) for(const sample of input){
      this.block[this.offset++]=sample;
      if(this.offset===512){
        this.port.postMessage(this.block,[this.block.buffer]);
        this.block=new Float32Array(512);
        this.offset=0;
      }
    }
    return true;
  }
}
registerProcessor("m9r-frame",FrameTap);
