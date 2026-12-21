// Generate the small Direct2D source atlas from the exact pill artwork.
// Run with node scripts/cursor-badges.mjs when the provider SVGs change.
import sharp from "sharp";
import { readFile, writeFile } from "node:fs/promises";

const icons=[];
for(const name of ["codex","claude","opencode","gemini-color","hermesagent"]){
  const svg=await readFile(new URL("../pill/src/assets/providers/"+name+".svg",import.meta.url),"utf8");
  const pixels=await sharp(Buffer.from(svg)).resize(32,32).ensureAlpha().raw().toBuffer();
  for(let i=0;i<pixels.length;i+=4){
    const a=pixels[i+3], rgb=name==="gemini-color"?[pixels[i+2],pixels[i+1],pixels[i]]:[255,255,255];
    pixels.set(rgb.map(c=>Math.round(c*a/255)),i);
  }
  icons.push(pixels);
}
await writeFile(new URL("../native-input-host/src/cursor_badges.bgra",import.meta.url),Buffer.concat(icons));
