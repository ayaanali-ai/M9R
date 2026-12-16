import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

// The case is lit geometry. Only the phosphor panel emits its own light.
export function workstation(scene:THREE.Scene) {
  const casework=new THREE.Group();
  scene.add(casework,new THREE.HemisphereLight(0xfff8e6,0x575569,1.65));
  const key=new THREE.DirectionalLight(0xffedcc,2.1);
  key.position.set(-4,5,3);
  const rim=new THREE.DirectionalLight(0x82bdff,2.5);
  rim.position.set(3,2,-3);
  scene.add(key,rim);
  const shell=new THREE.MeshStandardMaterial({color:0xd2cbb7,roughness:.67});
  const recess=new THREE.MeshStandardMaterial({color:0x2b2c30,roughness:.45});
  const box=(w:number,h:number,d:number,x:number,y:number,z:number,r:number,mat:THREE.Material)=>{
    const part=new THREE.Mesh(new RoundedBoxGeometry(w,h,d,2,r),mat);
    part.position.set(x,y,z);
    casework.add(part);
  };
  box(2.62,2.02,1.5,0,.13,-.25,.15,shell);
  box(2.39,1.62,.16,0,.22,.49,.09,recess);
  box(1.48,.24,.95,0,-.94,-.27,.08,recess);
  box(2.12,.15,1.28,0,-1.08,-.19,.06,shell);
  box(.18,.1,.05,1,-.73,.51,.025,recess);
  box(.04,.04,.04,.79,-.73,.51,.01,new THREE.MeshBasicMaterial({color:0xaff999}));
  const vent=new THREE.BoxGeometry(.015,.084,.012);
  const vents=new THREE.InstancedMesh(vent,recess,16);
  for(let i=0;i<16;i++)vents.setMatrixAt(i,new THREE.Matrix4().makeTranslation(-1+i*.038,-.72,.502));
  casework.add(vents);

  const panel=new OffscreenCanvas(896,588);
  const ctx=panel.getContext("2d")!;
  ctx.fillStyle="#101822";ctx.fillRect(0,0,896,588);
  ctx.fillStyle="#2649aa";ctx.fillRect(0,0,896,54);
  ctx.fillStyle="#202e3c";ctx.fillRect(0,54,896,50);ctx.fillRect(0,104,84,484);
  ctx.font="bold 24px monospace";
  ctx.fillStyle="#fff";ctx.fillText("Visual Studio Code    /    studio.glsl",24,36);
  ctx.fillText("_  □  ×",745,36);
  ctx.fillStyle="#b1bed4";ctx.fillText("File   Edit   View   Run   Terminal",24,87);
  ctx.font="26px monospace";
  const lines=["// phosphor     60 Hz","uniform float time;","uniform vec2 resolution;","","void main() {","  vec2 p = gl_FragCoord.xy / resolution;","  float v = sin(p.y * 320. + time);","  color = vec4(.3, .8, .7, 1.) * v;","}"];
  lines.forEach((line,i)=>{
    ctx.fillStyle="#8292ac";ctx.fillText(String(i+1),40,163+43*i);
    ctx.fillStyle=i===0?"#9ab39b":i<5?"#91c6ff":i===7?"#ffbf8c":"#d5e4f2";
    ctx.fillText(line,110,163+43*i);
  });
  ctx.fillStyle="#225e99";ctx.fillRect(0,540,896,48);
  ctx.fillStyle="#fff";ctx.fillText("main                              GLSL     UTF-8",26,573);
  const map=new THREE.CanvasTexture(panel);
  map.colorSpace=THREE.SRGBColorSpace;
  box(2.24,1.47,.07,0,.22,.566,.035,new THREE.MeshBasicMaterial({map}));
  return (t:number,w:number,h:number,state:{duration:number})=>{
    const a=2*Math.PI*t/state.duration;
    casework.rotation.set(.085+.04*Math.cos(a),-.29+.22*Math.sin(a),-.025);
    casework.position.y=.075*Math.sin(a);
    casework.scale.setScalar(Math.min(.97,w/h*.93));
  };
}

export const phosphor=`void main(){
  vec2 q=(uv-.5)*2.;
  vec2 p=.5+.5*q*(1.+.018*dot(q,q));
  float sweep=1.-smoothstep(0.,.024,abs(fract(time*.51)-p.y));
  float tear=sweep*step(.94,sin(time*6.2));
  p.x+=.006*tear;
  vec3 rgb=texture(image,p).rgb;
  rgb.r=texture(image,p+vec2(.0015,0.)).r;
  rgb.b=texture(image,p-vec2(.0015,0.)).b;
  rgb=pow(max(rgb,vec3(0.)),vec3(.4545));
  color=vec4(crt(rgb)*(.97+.08*sweep),1.);
}`;
