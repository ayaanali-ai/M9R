export async function contactSheet<T extends { close(): void }>(times: number[], frame: (t:number)=>Promise<T>,
  paint: (image:T, column:number, row:number)=>void) {
  const columns = Math.ceil(times.length/2);
  for (const [i,t] of times.entries()) {
    const image = await frame(t);
    try { paint(image,i%columns,Math.floor(i/columns)); }
    finally { image.close(); }
  }
}
