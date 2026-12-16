const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function createCueWriter(text: string, speed: unknown, start: number, expiresAt: number) {
  let elapsed=0, seed=37;
  const frames=Array.from(graphemes.segment(text),({index,segment})=>{
    const frame={at:elapsed,end:index+segment.length};
    // Stable timing on redraw. A space or punctuation gives the next word a short breath.
    seed=(Math.imul(seed,1664525)+segment.charCodeAt(0)+1013904223)>>>0;
    const beat=/[.!?;,:。！？]/u.test(segment)?92:/\s/u.test(segment)?34:0;
    elapsed+=(22+seed%24+beat)*(speed==="fast"?.55:speed==="slow"?1.75:1);
    return frame;
  });
  const stretch=Math.min(1,Math.max(1,expiresAt-start-1800)/Math.max(1,elapsed));
  return (now:number)=>{
    let lo=0,hi=frames.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(frames[mid].at*stretch<=now-start)lo=mid+1;else hi=mid;
    }
    return text.slice(0,frames[lo-1]?.end??0);
  };
}
