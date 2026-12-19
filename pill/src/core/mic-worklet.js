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

// Outputless tap on scheduled speech only. Two low-pass splits at 300 and 1900 Hz.
class PlaybackLevel extends AudioWorkletProcessor {
  constructor({processorOptions}){
    super();
    this.tag=processorOptions;
    this.running=true;
    this.port.onmessage=()=>{this.running=false;};
  }
  bass=0; body=0; phase=0; count=0; power=0; low=0; mid=0; high=0;
  a=1-Math.exp(-2*Math.PI*300/sampleRate);
  b=1-Math.exp(-2*Math.PI*1900/sampleRate);
  process(inputs){
    if(!this.running)return false;
    const input=inputs[0]?.[0];
    if(input)for(let i=0;i<input.length;i++){
      const x=input[i];
      this.bass+=this.a*(x-this.bass);
      this.body+=this.b*(x-this.body);
      this.power+=x*x;
      this.low+=this.bass**2;
      this.mid+=(this.body-this.bass)**2;
      this.high+=(x-this.body)**2;
      this.count++;
      this.phase+=60;
      if(this.phase>=sampleRate){
        this.port.postMessage({...this.tag,rms:Math.sqrt(this.power/this.count),low:Math.sqrt(this.low/this.count),
          mid:Math.sqrt(this.mid/this.count),high:Math.sqrt(this.high/this.count)});
        this.phase-=sampleRate;
        this.count=this.power=this.low=this.mid=this.high=0;
      }
    }
    return true;
  }
}
registerProcessor("m9r-level",PlaybackLevel);
