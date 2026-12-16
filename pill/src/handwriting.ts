// Single-line pen paths in a 10 by 16 design grid. Each M lifts the nib.
const glyphs: Record<string,string> = {
  A:"M0 12Q3 3 5 1L9 12M2 8L8 7", B:"M1 12L1 1M1 2C9 -1 11 5 2 6C12 5 10 13 1 12",
  C:"M9 3C6 -2 0 4 1 9Q2 15 9 10", D:"M1 1L1 12M1 1C12 1 11 12 1 12",
  E:"M9 1L1 2L1 12L9 11M1 7L7 6", F:"M1 12L1 2L9 1M1 7L7 6",
  G:"M9 3C6 -2 0 4 1 9C2 14 9 12 9 7L5 8", H:"M1 1L1 12M9 1L9 12M1 7L9 6",
  I:"M2 2L8 1M5 2L5 12M2 12L8 11", J:"M2 2L9 1M7 2L7 9Q5 15 1 10",
  K:"M1 1L1 12M9 1L1 8M4 6L9 12", L:"M2 1Q1 8 1 12L9 11",
  M:"M0 12L1 1L5 9L9 1L10 12", N:"M1 12L1 1L9 12L9 1",
  O:"M6 1C0 1 -1 13 5 12C11 12 11 1 5 1", P:"M1 12L1 1C11 -1 11 7 2 7",
  Q:"M6 1C0 1 -1 13 5 12C11 12 11 1 5 1M6 9L10 14", R:"M1 12L1 1C11 -1 11 7 2 7L9 12",
  S:"M9 2C4 -1 -2 5 5 6C14 8 5 15 1 11", T:"M0 2L10 1M5 2L5 12",
  U:"M1 1C0 17 9 15 9 6L9 1", V:"M0 1L4 12L10 1", W:"M0 1L2 12L5 5L8 12L10 1",
  X:"M1 1L9 12M9 1L1 12", Y:"M1 1L5 7L9 1M5 7L5 12", Z:"M1 2L9 1L1 12L9 11",
  a:"M7 6C4 2 -2 12 3 12Q6 12 7 5Q6 13 9 11", b:"M1 12Q4 -3 1 3L1 10C5 0 13 9 3 12L1 11",
  c:"M7 6C4 2 -2 12 4 12L8 10", d:"M7 6C3 2 -2 12 3 12Q7 11 8 0Q6 13 9 11",
  e:"M1 9C10 9 7 2 3 6C-1 10 2 15 8 10", f:"M1 15Q2 -1 7 2M0 7L6 6",
  g:"M7 6C3 2 -2 12 3 11Q6 11 7 5Q8 19 1 15", h:"M1 1L1 12Q7 0 7 9Q7 13 9 11",
  i:"M2 6Q1 14 4 11M2 3L2.2 2.7", j:"M4 6Q4 18 0 15M4 3L4.2 2.7",
  k:"M1 1L1 12M7 5L1 9L8 12", l:"M1 10Q5 -2 2 2Q0 14 4 11",
  m:"M1 5L1 12Q4 0 5 11Q9 0 9 11L10 12", n:"M1 5L1 12Q7 0 7 9L8 12",
  o:"M5 5C0 5 0 13 5 12C9 11 8 5 4 5", p:"M1 6L1 16M1 9C7 -1 12 12 2 11",
  q:"M7 6C3 2 -1 12 3 12Q6 12 7 5L7 16", r:"M1 6L1 12Q2 4 7 6",
  s:"M7 6C4 3 -1 8 4 9C10 11 2 14 1 11", t:"M4 2Q1 15 7 11M0 7L7 6",
  u:"M1 5Q0 19 7 6Q6 13 9 11", v:"M1 6L4 12Q8 7 7 5", w:"M0 6Q1 18 5 6Q7 18 10 5",
  x:"M1 6L8 12M7 5L1 12", y:"M1 5Q1 18 7 6Q7 18 1 15", z:"M1 6L7 5L1 12L8 11",
  0:"M5 1C0 1 -1 13 5 12C10 11 10 1 5 1",1:"M1 5L5 1L5 12M2 12L8 12",
  2:"M1 4C5 -3 13 2 1 12L9 11",3:"M1 2C8 -1 11 4 4 6C12 5 9 15 1 11",
  4:"M6 1L0 9L9 8M7 4L7 12",5:"M8 1L2 2L1 7C10 2 11 15 1 11",
  6:"M7 1C0 4 -1 13 6 12C11 9 6 4 2 8",7:"M1 2L9 1L3 12",8:"M5 6C-5 1 12 -2 8 4C7 6 -1 7 2 11C6 15 13 8 5 6",
  9:"M8 4C6 -3 -2 4 2 7Q7 9 8 3L7 12", "!":"M2 1L2 8M2 12L2.2 11.8",
  "?":"M1 4C3 -2 13 1 5 7L4 9M4 12L4.2 11.8", ".":"M2 12L2.2 11.8",",":"M3 11L1 14",
  "-":"M1 8L7 7",":":"M2 6l.2 0M2 11l.2 0","'":"M3 1L2 4","/":"M0 13L8 1","+":"M1 7L9 7M5 3L5 11"
};
const ns="http://www.w3.org/2000/svg";
export function handwriting(text:string, style:"pen"|"pencil"|"marker", size:number, elapsed:number, agent="") {
  const svg=document.createElementNS(ns,"svg");
  const letters=Array.from(text);
  const step=Math.min(82,21000/letters.length);
  let x=3,y=1,width=0;
  const advanceOf=(ch:string)=>"ijl.!,: '".includes(ch)?5:("mwMW".includes(ch)?12:10);
  for (const [i,ch] of letters.entries()) {
    if(ch==="\n"){x=3;y+=19;continue;}
    const advance=advanceOf(ch);
    if(x>3 && /\s/u.test(letters[i-1]) && !/\s/u.test(ch)){
      let end=x+2;
      for(let j=i;j<letters.length && !/\s/u.test(letters[j]);j++)end+=advanceOf(letters[j]);
      if(end*size/16>Math.min(380,innerWidth*.8)){x=3;y+=19;}
    }
    const strokes=glyphs[ch]?.split("M").slice(1) ?? [""];
    for(const [n,d] of strokes.entries()){
      if(/\s/u.test(ch))continue;
      const el=document.createElementNS(ns,d?"path":"text");
      el.setAttribute("transform",`translate(${x+1} ${y+.32*Math.sin(i*7)}) skewX(-8) rotate(${1.6*Math.sin(i*5)})`);
      if(d){
        el.setAttribute("d","M"+d);
        el.setAttribute("pathLength","1");
        el.setAttribute("stroke-dasharray","1 1");
      }else{
        el.textContent=ch;
        el.setAttribute("y","12");
        el.style.cssText="font:13px 'Segoe Print',cursive;fill:currentColor;stroke:none";
      }
      svg.append(el);
      el.animate(d?[{strokeDashoffset:"1"},{strokeDashoffset:"0"}]:[{opacity:0},{opacity:1}],
        {duration:step/strokes.length,delay:(i+n/strokes.length)*step-elapsed,easing:"ease-in-out",fill:"both"});
    }
    x+=advance; width=Math.max(width,x);
  }
  svg.setAttribute("viewBox",`0 0 ${width+2} ${y+18}`);
  svg.style.cssText=`display:block;width:${(width+2)*size/16}px;max-width:100%;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:${style==="marker"?2.1:style==="pencil"?.69:1.1};opacity:${style==="pencil"?.82:1};filter:drop-shadow(0 1px 1px #0009)`;
  trackNib(svg,agent);
  return svg;
}

/** Sample the reveal animation itself so easing, pauses and redraws stay in sync. */
export function trackNib(svg:SVGSVGElement, agent:string) {
  const strokes=Array.from(svg.querySelectorAll<SVGGeometryElement>("path,ellipse,rect"));
  if(!agent || !strokes.length)return;
  svg.style.overflow="visible";
  const nib=document.createElementNS(ns,"circle");
  nib.dataset.nib=agent;
  nib.setAttribute("r","4");
  nib.style.cssText="fill:#fff;stroke:#141416;stroke-width:1.5;visibility:hidden";
  const label=document.createElementNS(ns,"text");
  label.textContent=agent;
  label.style.cssText="font:600 12px Segoe UI;fill:white;stroke:#141416;stroke-width:3;paint-order:stroke;visibility:hidden";
  svg.append(nib,label);
  let index=0;
  function tick(){
    if(!svg.isConnected)return;
    while(index<strokes.length && strokes[index].getAnimations()[0]?.playState==="finished")index++;
    if(index===strokes.length){nib.remove();label.remove();return;}
    const path=strokes[index], anim=path.getAnimations()[0];
    if(!anim){nib.remove();label.remove();return;}
    const progress=anim.effect?.getComputedTiming().progress;
    const root=svg.getScreenCTM(), matrix=path.getScreenCTM();
    if(root && matrix && progress!=null && root.a>0){
      const p=path.getPointAtLength(progress*path.getTotalLength()).matrixTransform(root.inverse().multiply(matrix));
      const transform="translate("+p.x+" "+p.y+") scale("+1/root.a+")";
      nib.setAttribute("transform",transform);
      label.setAttribute("transform",transform+" translate(8 -6)");
      nib.style.visibility=label.style.visibility="visible";
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
