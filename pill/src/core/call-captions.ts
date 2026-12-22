// Times are in AudioContext seconds. A chunk can arrive well before it is audible.
export type Alignment={chars:string[];charStartTimesMs:number[]};
export class CallCaptions {
  private words:{at:number;end:number}[]=[];
  private scheduled=0;
  private cursor=0;
  private letters:{at:number;until:number;char:string}[]=[];
  private index=0;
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
    if(aligned)for(let i=0;i<part.length;i++){
      const at=start+times[i]!/1000;
      if(at>=start&&at<start+duration)this.letters.push({at,until:Math.min(start+duration,at+.16),char:part[i]!.toLowerCase()});
    }
    for(const m of part.matchAll(/\S+/g)){
      const offset=aligned?times[m.index]!/1000:duration*m.index/part.length;
      if(Number.isFinite(offset))this.words.push({at:start+Math.min(duration,Math.max(0,offset)),end:this.scheduled+m.index+m[0].length});
    }
    this.scheduled+=part.length;
  }
  letter(time:number){
    while(this.letters[this.index+1]?.at<=time)this.index++;
    const l=this.letters[this.index];
    if(l&&time>=l.at&&time<l.until)return l.char;
  }
  advance(time:number){
    const before=this.cursor;
    while(this.words[this.cursor]&&this.words[this.cursor]!.at<=time)this.cursor++;
    if(before===this.cursor)return false;
    this.visible=this.text.slice(0,this.words[this.cursor-1]!.end);
    return true;
  }
}
