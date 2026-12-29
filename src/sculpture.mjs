import {shape,frame} from './form.mjs';
import {Matrix4} from 'three/src/math/Matrix4.js';
import {Euler} from 'three/src/math/Euler.js';

const surface=document.querySelector('#sculpture'), canvas=surface.querySelector('canvas');
const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
if(gl) setup();
function setup(){
  const program=gl.createProgram();
  function shader(type,code){
    const sh=gl.createShader(type);
    gl.shaderSource(sh,code);
    gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program,sh);
  }
  shader(gl.VERTEX_SHADER,`#version 300 es
    in vec3 pos;
    in vec3 col;
    uniform mat4 turn;
    uniform float size;
    out vec3 tint;
    void main(){
      vec3 p=(turn*vec4(pos,1.)).xyz;
      gl_Position=vec4(p.x/size,p.y/size,-p.z/6.,1.);
      tint=col;
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint;
    out vec4 color;
    void main(){color=vec4(tint,1.);}`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const {vertices,indices}=shape();
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
  for(const [name,offset] of [['pos',0],['col',12]]){
    const a=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a,3,gl.FLOAT,false,24,offset);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.uniform1f(gl.getUniformLocation(program,'size'),frame);
  const rotation=gl.getUniformLocation(program,'turn'), mat=new Matrix4(), angles=new Euler();
  let x=0,y=0,dx=0,dy=0,px=0,py=0,t=0,drag=false,visible=true,last=0,id;
  const motion=()=>!document.documentElement.classList.contains('still');
  function paint(ms){
    id=null;
    if(!visible||document.hidden)return;
    if(ms-last<30 && motion()){start();return;}
    if(motion()) t+=Math.min(ms-last,50)*.001;
    last=ms;
    x+=(dx-x)*.17;y+=(dy-y)*.17;
    const a=x+.155*Math.sin(.81*t),b=y+.23*Math.sin(.57*t);
    mat.makeRotationFromEuler(angles.set(a,b,.135*Math.sin(.48*t)));
    gl.uniformMatrix4fv(rotation,false,mat.elements);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_INT,0);
    if(motion()||Math.abs(dx-x)+Math.abs(dy-y)>.001)start();
  }
  function start(){if(!id) id=requestAnimationFrame(paint)}
  const resize=()=>{
    const n=Math.min(1500,Math.round(surface.clientWidth*Math.max(1.35,devicePixelRatio)));
    canvas.width=canvas.height=n;gl.viewport(0,0,n,n);
    start();
  };
  new ResizeObserver(resize).observe(surface);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;start()}).observe(surface);
  document.addEventListener('visibilitychange',start);
  document.addEventListener('motion',start);
  canvas.addEventListener('pointerdown',e=>{
    canvas.setPointerCapture(e.pointerId);px=e.clientX;py=e.clientY;drag=true;
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag)return;
    dy+=(e.clientX-px)*.009; dx+=(e.clientY-py)*.009;
    px=e.clientX;py=e.clientY;start();
  });
  canvas.addEventListener('lostpointercapture',()=>drag=false);
  canvas.addEventListener('keydown',e=>{
    if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Home')dx=dy=0;
    dx+=.18*((e.key==='ArrowDown')-(e.key==='ArrowUp'));
    dy+=.18*((e.key==='ArrowRight')-(e.key==='ArrowLeft'));
    start();
  });
  canvas.addEventListener('webglcontextlost',()=>surface.classList.remove('live'));
  resize();
  surface.classList.add('live');canvas.tabIndex=0;
}
