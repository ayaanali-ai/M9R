// One indexed surface, reshaped in local space at each joint. Units are head radii.
export type Pose={yaw:number;tilt:number;nod:number;breath:number;lift:number;arm:number;blink:number;jaw:number;width:number;smile:number;focus:number};
export const rest=():Pose=>({yaw:0,tilt:0,nod:0,breath:0,lift:0,arm:0,blink:0,jaw:0,width:0,smile:.72,focus:0});

const vertex=`#version 300 es
uniform int part;
uniform vec3 turn,body;
uniform vec3 view;
uniform vec4 expression;
uniform float detail;
out vec3 p,n;
out vec2 uv;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
void main(){
  float a=(float(gl_VertexID%97)/96.-.5)*6.2831853;
  float b=(float(gl_VertexID/97)/60.-.5)*3.1415926;
  // At portrait resolution the stippled finish also breaks the silhouette.
  if(part==8){a=(float(gl_VertexID%72)-35.5)/11.5;b=(float(gl_VertexID/72)-16.5)/11.5;}
  float y=sin(b), e=(part==0||part==8)?(y>0.?2.08:2.92):part==1?2.25:part<4?2.4:3.1;
  float r=pow(max(0.,1.-pow(abs(y),e)),1./e);
  vec3 q=vec3(r*sin(a),y,r*cos(a));
  uv=vec2(a,b);p=q;
  n=vec3(sin(a)*pow(r,e-1.),sign(y)*pow(abs(y),e-1.),cos(a)*pow(r,e-1.));
  float side=part%2==0?-1.:1.;
  if(part==0||part==8){
    q.xz*=1.-.083*y;
    n.y+=.083*r;
    p=q;
    // Soft muzzle and a recessed mouth that changes depth as the jaw opens.
    vec2 d=(q.xy+vec2(0.,.56))*vec2(4.,6.);
    if(q.z>0.)q.z+=.043*exp(-dot(d,d))-(.018+expression.y*.038)*exp(-6.*dot(d,d));
    q.y+=1.;q.yz=rot(turn.z)*q.yz;q.y-=1.;
    n.yz=rot(turn.z)*n.yz;
    q.xz=rot(-turn.x)*q.xz;n.xz=rot(-turn.x)*n.xz;
    q.xy=rot(turn.y)*q.xy;n.xy=rot(turn.y)*n.xy;
    q.y+=body.x+body.y;
    if(part==8){
      float bump=smoothstep(.08,.78,p.x)+.61*smoothstep(.38,.87,-p.y);
      gl_PointSize=clamp(.029*bump*(1.-.62*abs(p.y))/detail,1.,9.);
      if(abs(n.z)>.26||bump<.24)q.z=-6.;
    }
  }else{
    vec3 size=part==1?vec3(.56,.591+body.x*.42,.49):part<4?vec3(.15,.355,.204):part<6?vec3(.23,.29,.32):vec3(.071,.094,.089);
    q*=size;n/=size;
    if(part==1){q.y+=-1.22+body.x*.45+body.y*.6;q.z+=.145;}
    else if(part<4||part>=6){
      float swing=.33+body.z*(side>0.?1.:.57);
      q.y-=.30;
      if(part>=6)q+=vec3(-.098*side,-.189,.112);
      q.xy=rot(side*swing)*q.xy;n.xy=rot(side*swing)*n.xy;
      q+=vec3(side*.458,-1.06+body.x*.6+body.y*.72,.045);
    }else{
      q.x+=side*(.28-.025*y);
      q.y-=1.845;q.z-=.083+.07*y;
    }
  }
  n=normalize(n);
  gl_Position=vec4(q.x*view.x,(q.y+view.y)*view.x*view.z,-q.z*.38,1.);
}`;

const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform int part;
uniform vec3 paint[6];
uniform vec4 expression;
uniform sampler2D seal;
uniform float detail;
in vec3 p,n;
in vec2 uv;
out vec4 color;

float spot(vec2 delta){return exp(-dot(delta,delta));}
float grain(vec2 v){
  vec3 r=fract(vec3(v.xyx)*vec3(.1031,.1030,.0973));
  r+=dot(r,r.yzx+33.33);
  return fract((r.x+r.y)*r.z);
}
void main(){
  vec3 N=normalize(n);
  bool head=part==0||part==8;
  vec2 xy=p.xy;
  vec3 pigment=mix(paint[0],paint[1],smoothstep(-.81,.27,xy.x-.08*xy.y));
  pigment=mix(pigment,paint[2],smoothstep(-.09,.58,xy.x-.54*xy.y));
  pigment=mix(pigment,paint[3],smoothstep(.28,.87,-xy.y-.075*xy.x));
  pigment=mix(pigment,paint[1],.89*spot((xy+vec2(.66,.39))*vec2(2.5,3.15)));
  if(!head)pigment=mix(paint[4],paint[5],spot((xy-vec2(.08,.03))*vec2(1.25,1.55))*(part==1?1.:.37));
  vec3 light=normalize(vec3(-.42,.76,.58));
  float rim=pow(1.-clamp(N.z,0.,1.),2.);
  float shade=.79+.21*dot(N,light);
  vec3 col=pigment*shade+.078*pigment+.116*rim;
  col=mix(col,vec3(.98,.95,.94),.052+.063*max(0.,N.y));
  col+=.075*pow(max(0.,dot(N,normalize(light+vec3(0,0,1)))),9.);
  col+=.12*rim*smoothstep(-.4,.8,N.y);
  if(!head){
    col*=1.-.24*smoothstep(.15,.62,p.y);
    if(part==1)col*=1.-.28*smoothstep(.57,1.,abs(xy.x));
    if(part>1)col*=.97-.15*smoothstep(.1,.91,-sign(float(part%2)-.5)*xy.x);
    if(part>3&&part<6)col*=.91-.16*smoothstep(.05,.99,-xy.y)-.2*smoothstep(-.7,.37,xy.y);
    if(part==1)col+=vec3(.045,.012,-.02)*spot(xy*vec2(1.4,1.05));
    col+=.11*spot((xy-vec2(-.33,-.31))*vec2(3.2,4.1));
  }
  float aa=max(fwidth(xy.y),detail);
  vec2 grid=uv*(head?11.5:part==1?14.:7.);
  float fine=1.-smoothstep(.012,.058,detail);
  float mask=head?smoothstep(.28,.92,length((xy+vec2(.04,.09))*vec2(1.35,1.35))):.28;
  mask*=head?(.56+.44*smoothstep(-.15,.72,xy.x)):1.;
  if(head)mask*=1.-smoothstep(.09,.43,-xy.x)*smoothstep(-.58,.12,xy.y);
  vec2 bead=fract(grid)-.5;
  float l=length(bead);
  float relief=(.135*spot((bead+vec2(.085,.10))*6.)-.085*spot((bead-vec2(.03,.085))*5.));
  col+=fine*(mask*relief*1.37+.046*(grain(floor(uv*223.))-.5)+.026*(grain(floor(uv*461.))-.5));
  col+=.04*mask*(1.-smoothstep(.08,.41,l));
  if(part==8){
    if(length(gl_PointCoord-.5)>.48)discard;
    col+=.10*(.5-gl_PointCoord.y);
  }else if(head&&p.z>.0){
    vec2 st=(xy-vec2(-1.02,-.257))/vec2(.94,.99);
    float stamp=texture(seal,st).r;
    float edge=texture(seal,st+vec2(-.01,.009)).r-texture(seal,st-vec2(-.01,.009)).r;
    col+=smoothstep(.02,.3,p.z)*(.124*edge-.025*stamp)*(.36+.64*fine);
    vec2 eye=vec2(abs(xy.x)-.417,xy.y+.335);
    float blink=max(.045,1.-expression.x);
    eye.y-=mix(.12-1.16*eye.x*eye.x,eye.x*(.39-.14*expression.w),blink);
    float glow=spot(eye*vec2(3.2,4.8))*blink;
    float h=mix(.015,.256,blink);
    vec2 lens=vec2(eye.x/mix(.20,.268,blink),eye.y/h);
    float curve=(length(lens)-1.)*h;
    float cut=-eye.y-.005;
    float d=max(curve,cut)+.027*pow(max(0.,1.-abs(curve-cut)/.108),2.)*blink;
    float inside=(1.-smoothstep(-.006-aa,.004+aa,d))*(1.-smoothstep(.22,.31,abs(eye.x)));
    col+=vec3(.36,.25,.34)*glow+.19*exp(-abs(d)*21.)*blink;
    col=mix(col,vec3(1.),inside);
    float w=.11+.033*expression.z-.024*expression.y;
    vec2 lip=vec2(xy.x,xy.y+.563-expression.w*.042*pow(min(1.,abs(xy.x)/w),2.));
    float deep=.011+expression.y*.088+detail*.30;
    float md=(length(lip/vec2(w,deep))-1.)*deep;
    col+=.16*exp(-abs(md-.012)*96.)*smoothstep(.0,.035,-lip.y);
    col-=.048*exp(-abs(md)*84.);
    vec3 mouth=vec3(.115,.058,.112)+vec3(.56,.20,.19)*smoothstep(.17,.88,-lip.y/deep)*expression.y;
    col=mix(col,mouth,1.-smoothstep(-aa*.58,aa*.58,md));
  }
  float alpha=1.-.135*rim;
  color=vec4(col*alpha,alpha);
}`;

function emblem(gl:WebGL2RenderingContext){
  const c=document.createElement("canvas");c.width=c.height=256;
  const ctx=c.getContext("2d")!;
  ctx.translate(5,5);ctx.scale(.94,.94);
  ctx.beginPath();ctx.moveTo(17,18);
  ctx.bezierCurveTo(47,150,147,63,166,173);
  ctx.bezierCurveTo(171,220,133,201,107,175);
  ctx.bezierCurveTo(45,119,37,203,135,241);
  ctx.bezierCurveTo(238,277,272,141,170,93);
  ctx.bezierCurveTo(114,66,46,99,17,18);
  ctx.lineJoin="round";ctx.lineCap="round";ctx.strokeStyle="white";ctx.globalAlpha=.065;
  for(let i=32;i>=2;i--){ctx.lineWidth=i;ctx.stroke();}
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c);
  for(const wrap of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,wrap,gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);return tex;
}

export function model(gl:WebGL2RenderingContext){
  const program=gl.createProgram()!;
  for(const [kind,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
    const shader=gl.createShader(kind)!;
    gl.shaderSource(shader,src);gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)??"Character shader failed");
  gl.useProgram(program);
  const loc=(key:string)=>gl.getUniformLocation(program,key);
  const turn=loc("turn"),body=loc("body"),view=loc("view"),part=loc("part"),paint=loc("paint"),face=loc("expression"),detail=loc("detail");
  const buffer=gl.createBuffer(),seal=emblem(gl);
  const indices:number[]=[];
  for(const step of [1,3])for(let y=0;y<60;y+=step)for(let x=0;x<96;x+=step){
    const i=y*97+x,j=i+97*step;
    indices.push(i,i+step,j,j,i+step,j+step);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buffer);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);gl.enable(gl.CULL_FACE);
  return {
    draw(p:Pose,colors:Float32Array,x:number,w:number,h:number,crop:boolean,y=0){
      gl.viewport(x,y,w,h);
      const scale=Math.min(w*.465,h/(crop?2.18:3.54));
      gl.uniform3f(view,scale*2/w,crop?0:.56,w/h);
      gl.uniform3f(turn,p.yaw,p.tilt,p.nod);
      gl.uniform3f(body,p.breath,p.lift,p.arm);
      gl.uniform4f(face,p.blink,p.jaw,p.width,p.smile);
      gl.uniform1f(detail,1/scale);
      gl.uniform3fv(paint,colors);
      for(let i=0;i<(crop?1:8);i++){
        gl.uniform1i(part,i);
        const low=i>0||scale<92;
        gl.drawElements(gl.TRIANGLES,low?3840:34560,gl.UNSIGNED_SHORT,low?69120:0);
      }
      if(scale>=92){gl.uniform1i(part,8);gl.drawArrays(gl.POINTS,0,72*34);}
    },
    dispose(){gl.deleteBuffer(buffer);gl.deleteTexture(seal);gl.deleteProgram(program);}
  };
}
