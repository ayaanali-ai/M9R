// Times are in AudioContext seconds. A chunk can arrive well before it is audible.
export type Alignment={chars:string[];charStartTimesMs:number[]};
export class CallCaptions {
  private words:{at:number;end:number}[]=[];
  private scheduled=0;
  private cursor=0;
  visible="";
  readonly id:string;
  readonly text:string;
  constructor(id:string,text:string){this.id=id;this.text=text;}

  schedule(start:number,duration:number,phrase?:string,alignment?:Alignment){
    const rest=this.text.slice(this.scheduled);
    if(!rest||alignment?.chars?.length===0)return;
    const chars=alignment?.chars?.join("")??"",times=alignment?.charStartTimesMs??[];
    const aligned=chars&&rest.startsWith(chars.trimEnd())&&times.length===chars.length;
    const length=aligned?chars.length:phrase?rest.indexOf(phrase)+phrase.length:Math.round(duration*14);
    const part=rest.slice(0,Math.max(1,length));
    for(const m of part.matchAll(/\S+/g)){
      const offset=aligned?times[m.index]!/1000:duration*m.index/part.length;
      if(Number.isFinite(offset))this.words.push({at:start+Math.min(duration,Math.max(0,offset)),end:this.scheduled+m.index+m[0].length});
    }
    this.scheduled+=part.length;
  }
  advance(time:number){
    const before=this.cursor;
    while(this.words[this.cursor]&&this.words[this.cursor]!.at<=time)this.cursor++;
    if(before===this.cursor)return false;
    this.visible=this.text.slice(0,this.words[this.cursor-1]!.end);
    return true;
  }
}
