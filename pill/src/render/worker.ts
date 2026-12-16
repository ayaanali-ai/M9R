// Bundled into the broker, executed only in the opaque stage's disposable worker.
import { phosphor, workstation } from "./retro";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { Session } from "../../../src/lib/native/render-contract";

const vertex = "out vec2 coord; void main(){coord=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}";
// Precompute a small local glyph atlas once per shader. No font/network requests.
function atlas() {
  const sheet=new OffscreenCanvas(512,64);
  const pen=sheet.getContext("2d")!;
  pen.fillStyle="white";
  pen.font="26px monospace";
  pen.textAlign="center";
  [" .:-=+*iox%#M8@█"," ･ノハアカサタミネメホマモヨヲ"].forEach((row,y)=>
    Array.from(row).forEach((letter,x)=>pen.fillText(letter,x*32+16,y*32+26)));
  return new THREE.CanvasTexture(sheet);
}
const effects = `
uniform sampler2D glyphs;
vec3 crt(vec3 rgb) {
  return rgb*(.90+.10*sin(gl_FragCoord.y*3.14159))*(1.-.4*dot(coord-.5,coord-.5));
}
vec3 lettering(vec2 p,float size,float row) {
  vec2 cell=p*resolution/size;
  vec3 rgb=texture(image,(floor(cell)+.5)*size/resolution).rgb;
  float index=floor(clamp(dot(rgb,vec3(.2126,.7152,.0722)),0.,1.)*15.);
  return rgb*texture(glyphs,(vec2(index,row)+fract(cell))/vec2(16.,2.)).a;
}
vec3 ascii(vec2 p,float size){return lettering(p,size,1.);}
vec3 kana(vec2 p,float size){return lettering(p,size,0.);}
`;
function pipeline(canvas: OffscreenCanvas, spec: Session, assets: Record<string,unknown>) {
  const flat=spec.dimension==="2d";
  const desktop=spec.mode==="desktop";
  const demo=desktop && !flat && !spec.scene;
  const shader=spec.shader || (demo ? phosphor : "");
  const paper=flat ? (shader ? new OffscreenCanvas(1,1) : canvas) : undefined;
  const ctx=paper?.getContext("2d");
  if(flat && !ctx) throw Error("Canvas 2D unavailable");
  const renderer=flat && !shader ? undefined : new THREE.WebGLRenderer({canvas, antialias:true, alpha:true, premultipliedAlpha:true});
  renderer?.setClearColor(0x000000,0);
  const gl=renderer?.getContext();
  if(renderer) renderer.debug.onShaderError = (context,program,vs,fs) => {
    throw Error([context.getShaderInfoLog(vs),context.getShaderInfoLog(fs),context.getProgramInfoLog(program)].filter(Boolean).join("\n"));
  };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42,1,.01,2000);
  camera.position.z=5;
  let seed = spec.seed ?? 1;
  const random = () => {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
  const math = Object.create(Math,{random:{value:random}});
  const compile = (source:string, name:string) => {
    const args = {ctx,THREE,EffectComposer,ShaderPass,scene,camera,renderer,assets,Math:math};
    return new Function(...Object.keys(args), '"use strict";\n'+source+'\nreturn '+name+';\n//# sourceURL='+name+'.js')(...Object.values(args));
  };
  const timeline = compile(spec.timeline || "function timeline(){return {}}","timeline");
  const demo2d = `function renderFrame(t,w,h,state) {
    ctx.fillStyle="#171819";ctx.fillRect(0,0,w,h);
    ctx.fillStyle="#ff7138";ctx.beginPath();
    ctx.arc(w/2,h/2,h*(.22+.055*Math.cos(state.beat*Math.PI*2)),0,2*Math.PI);ctx.fill();
  }`;
  const frame = demo ? workstation(scene) : compile(spec.scene || (flat ? demo2d : `
    const mesh=new THREE.Mesh(new THREE.TorusKnotGeometry(.92,.26,160,32),new THREE.MeshNormalMaterial());
    scene.add(mesh);
    function renderFrame(t,w,h,state){mesh.rotation.set(.4,t*2*Math.PI/state.duration,.2);}
  `),"renderFrame");
  const texture=paper && renderer ? new THREE.CanvasTexture(paper) : undefined;
  const initialCamera=camera.position.clone();
  const target = new THREE.WebGLRenderTarget(1,1);
  const pass = new THREE.Scene(), lens = new THREE.Camera();
  const uniforms={ image:{value:texture??target.texture}, time:{value:0}, beat:{value:0}, resolution:{value:new THREE.Vector2()} };
  if (shader) {
    // Retain original geometry coverage even when a color pass writes alpha=1.
    const fragment=desktop ? "#define main shadeLayer\n#line 1\n"+shader+
      "\n#undef main\nvoid main(){shadeLayer();float a=texture(image,coord).a;color=vec4(color.rgb*a,a);}" :
      "#line 1\n"+shader;
    const material = new THREE.ShaderMaterial({glslVersion:THREE.GLSL3,uniforms:{...uniforms,glyphs:{value:atlas()}},vertexShader:vertex,
      fragmentShader:"in vec2 coord;\n#define uv coord\nuniform sampler2D image;uniform float time,beat;uniform vec2 resolution;out vec4 color;\n"+effects+"\n"+fragment});
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
    plane.frustumCulled=false;
    pass.add(plane);
  }
  return (t:number,width:number,height:number, controls:Record<string,number>={}) => {
    if (gl?.isContextLost()) throw Error("webglcontextlost");
    seed=spec.seed ?? 1;
    if (canvas.width!==width || canvas.height!==height) {
      renderer?.setSize(width,height,false);
      if (paper) {paper.width=width;paper.height=height;}
      if (shader && !paper) target.setSize(width,height);
    }
    camera.aspect=width/height;
    if (spec.mode==="interactive") {
      camera.position.copy(initialCamera).applyEuler(new THREE.Euler(controls.pitch??0,controls.yaw??0,0,"YXZ"));
      camera.lookAt(0,0,0);
    }
    camera.zoom=controls.zoom ?? 1;
    camera.updateProjectionMatrix();
    ctx?.reset();
    const state={ctx,yaw:0,pitch:0,zoom:1,...controls,beat:t*(spec.bpm??120)/60,duration:spec.duration??6,assets,random,callout:""};
    Object.assign(state,timeline(t,state));
    const result=frame(t,width,height,state);
    const callout=String(state.callout).slice(0,180);
    if(flat && typeof result==="string") return {svg:result,width,height,callout};
    if (texture) texture.needsUpdate=true;
    if (!flat && renderer) {
      if(desktop){
        scene.background=null;
        renderer.autoClear=true;
        renderer.setClearColor(0x000000,0);
      }
      renderer.setRenderTarget(shader ? target : null);
      renderer.render(scene,camera);
    }
    if (shader && renderer) {
      uniforms.time.value=t;
      uniforms.beat.value=state.beat;
      uniforms.resolution.value.set(width,height);
      renderer.setRenderTarget(null);
      renderer.render(pass,lens);
    }
    return {bitmap:canvas.transferToImageBitmap(),callout};
  };
}

self.onmessage = ({ports}:MessageEvent) => {
  const port=ports[0];
  const canvas=new OffscreenCanvas(1,1);
  let draw: ReturnType<typeof pipeline>;
  canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();port.postMessage({error:"webglcontextlost"});});
  port.onmessage = async ({data}) => {
    try {
      if (data.session) {
        const assets: Record<string, unknown> = {};
        for (const [name,file] of Object.entries(data.files as Record<string,Blob>))
          assets[name]=file.type.startsWith("image/") ? await createImageBitmap(file) : await file.arrayBuffer();
        draw=pipeline(canvas,data.session,assets);
      }
      const result=draw(data.t,data.width,data.height,data.controls);
      port.postMessage(result,result.bitmap?[result.bitmap]:[]);
    } catch (e) { port.postMessage({error:e instanceof Error ? e.stack ?? e.message : String(e)}); }
  };
};
