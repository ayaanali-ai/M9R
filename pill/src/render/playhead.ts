export function clock(seconds:number) {
  const tenths=Math.floor(seconds*10+1e-7);
  return [Math.floor(tenths/600), Math.floor(tenths/10)%60].map(n=>String(n).padStart(2,"0")).join(":")+"."+tenths%10;
}
export function seek(seconds:number,duration:number) {
  return Math.max(0,Math.min(Math.round(seconds*60),Math.round(duration*60)-1))/60;
}
