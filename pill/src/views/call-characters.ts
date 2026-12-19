import type { voiceMotion } from "../core/live-call";

type Motion = typeof voiceMotion;
export function expression(agent: string, motion: Motion, now: number) {
  if (agent === motion.interrupted && now < motion.until) return "interrupted";
  const f = motion.level;
  if (f?.agent === agent && now - f.at < 100 && f.rms > .004) return "speaking";
  return agent === motion.thinking ? "thinking" : "idle";
}

export function callCharacters(members: string[], motion: Motion) {
  const canvas = document.createElement("canvas");
  const people = members.map(agent => ({ agent, jaw: 0, focus: 0, gaze: 0, width: 0 }));
  const step = 44, width = step * people.length, scale = Math.min(devicePixelRatio, 3);
  canvas.width = width * scale;
  canvas.height = 48 * scale;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", members.join(", "));
  canvas.style.cssText = `width:${width}px;height:auto;min-width:0;transform:translateZ(0)`;
  const context = canvas.getContext("2d");
  if (!context) return {canvas, stop:()=>undefined};
  const ctx = context;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const oval = (x:number, y:number, w:number, h:number) => {
    ctx.beginPath(); ctx.ellipse(x,y,w,h,0,0,2*Math.PI); ctx.fill();
  };
  const box = (x:number, y:number, w:number, h:number, r:number) => {
    ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fill();
  };
  let last = performance.now(), frame = requestAnimationFrame(draw);
  function draw(now: number) {
    const dt = Math.max(0,now-last), f = motion.level;
    last = now;
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.clearRect(0,0,width,48);
    const lead = f && expression(f.agent,motion,now)==="speaking" ? members.indexOf(f.agent) : -1;
    people.forEach((p,i) => {
      const state = expression(p.agent,motion,now);
      const audio = state==="speaking" ? f : undefined;
      const t = reduced.matches ? 0 : now*.001+i*1.7;
      const ease = 1-Math.exp(-dt/(state==="interrupted"?18:85));
      const pulse = state==="thinking" ? .5+.5*Math.sin(t*5) : 0;
      p.focus += ((audio ? 1 : pulse*.55)-p.focus)*ease;
      p.gaze += ((lead<0 ? 0 : Math.sign(lead-i))-p.gaze)*ease;
      const jaw = audio ? Math.min(1,5*audio.rms+6*audio.mid+2*audio.low) : 0;
      p.jaw += (jaw-p.jaw)*(1-Math.exp(-dt/(state==="interrupted"?10:32)));
      p.width += ((audio ? Math.min(1,audio.high*22) : 0)-p.width)*ease;

      const sun = p.agent==="claude", bot = p.agent==="codex";
      const ink = "#1b1626", color = sun ? "#ff966c" : bot ? "#88e7da" : p.agent==="opencode" ? "#c1a2ff" : "#dfdfe4";
      ctx.save();
      ctx.translate(step*(i+.5),25+Math.sin(t*2)*1.1-p.focus*1.7);
      ctx.scale(.92+.1*p.focus,.92+.1*p.focus);
      ctx.fillStyle = color;
      ctx.globalAlpha = p.focus*.24;
      oval(0,0,20,20);
      ctx.globalAlpha = .86+.14*p.focus;
      if (sun) {
        for(let j=0;j<10;j++){
          oval(0,-11,5.5,6);
          ctx.rotate(Math.PI/5);
        }
        oval(0,0,13,13);
      } else if (bot) {
        box(-18,-4,36,10,4);
        box(-15,-14,30,29,10);
        ctx.fillStyle = ink;
        box(-12,-9,24,19,7);
      } else if (p.agent==="opencode") {
        for(const side of [-1,1]){
          ctx.save();ctx.translate(side*9,-9);ctx.rotate(side*.33);
          box(-5,-8,10,16,3);
          ctx.fillStyle = "#825abb";
          oval(0,-3,2.4,3);
          ctx.restore();
        }
        box(-16,-11,32,25,12);
      } else oval(0,0,14,14);
      ctx.translate(1.8*p.gaze,-pulse*1.6);
      const blink = (t+.8)%(3.6+i*.37)<.115;
      for(const side of [-1,1]){
        ctx.fillStyle = bot ? color : ink;
        oval(side*5,-2,1.8,blink ? .6 : 3);
        if(!bot){
          ctx.fillStyle = sun ? "#ed684d" : "#a17cda";
          oval(side*9,2,2.5,1.2);
        }
      }
      ctx.fillStyle = bot ? color : ink;
      if(p.jaw>.05) oval(0,4,2.1+p.width*2,1+p.jaw*3.1);
      else {
        ctx.strokeStyle = ctx.fillStyle;ctx.lineWidth=1.55;ctx.lineCap="round";
        ctx.beginPath();ctx.moveTo(-2.5,3);ctx.quadraticCurveTo(0,5.5,2.5,3);ctx.stroke();
      }
      ctx.restore();
    });
    frame = requestAnimationFrame(draw);
  }
  return {canvas, stop:()=>cancelAnimationFrame(frame)};
}
