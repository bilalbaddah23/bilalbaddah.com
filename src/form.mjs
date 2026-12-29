import {Vector3} from 'three/src/math/Vector3.js';
import {Euler} from 'three/src/math/Euler.js';

const {sin, cos, exp, PI, max, min, pow} = Math;
const point = t => new Vector3(sin(t)+2*sin(2*t),cos(t)-2*cos(2*t),-1.19*sin(3*t));
const angle = new Euler(-0.27,0.10,-0.22,"ZYX");
const saturate = x=>min(1,max(0,x));
const band = (x,w)=>exp(-x*x/(w*w));
export const frame = 4.32;

export function shape() {
  const rings = 284, steps = 10, slices = 84;
  const rows = rings*steps;
  const vertices = new Float32Array((rows+1)*slices*6);
  const indices = new Uint32Array(rows*slices*6);
  const samples = Array.from({length:80},(_,i)=>point(i*2*PI/80));
  const sky = new Vector3(-.42,.8,.46).normalize();
  const glow = new Vector3(.94,.28,.18).normalize();
  let k=0,j=0;
  const box=[Infinity,-Infinity,Infinity,-Infinity];
  for(let i=0;i<=rows;i++){
    const t=i*2*PI/rows;
    const c=point(t), T=point(t+.001).sub(point(t-.001)).normalize();
    const B=new Vector3(-T.y,T.x,0).normalize(), N=new Vector3().crossVectors(T,B);
    const p=t*rings, groove=pow(.5+.5*cos(p),3);
    const w=.80+.054*sin(3*t+1.1)-.031*groove;
    const near=samples.filter(s=>s.distanceTo(c)<4);
    for(let a=0;a<slices;a++){
      const v=2*PI*a/slices;
      const n=B.clone().multiplyScalar(cos(v)).addScaledVector(N,sin(v));
      const x=c.clone().addScaledVector(n,w);
      let occlusion=0;
      for(const s of near){
        const dx=s.x-x.x,dy=s.y-x.y,dz=s.z-x.z;
        const d=dx*dx+dy*dy+dz*dz;
        occlusion+=max(0,dx*n.x+dy*n.y+dz*n.z)/(d*d);
      }
      const ao=1/(1+occlusion*.66);
      n.applyEuler(angle); x.applyEuler(angle);
      const l=saturate(.42+.58*n.dot(sky));
      const s=sin(p);
      const rib=.87-.49*groove+.125*s;
      const dim=rib*ao*(.93+.07*cos(t*3));
      const fres=pow(1-Math.abs(n.z),3);
      const reflection=band(n.y-.46*n.x-.66,.17)+.8*band(n.x+.2*n.y-.88,.13);
      const strip=band(n.y-.46*n.x-.69-.047*s,.043)*.8 + band(n.x+.2*n.y-.94+.04*s,.045)*.65;
      const shine=pow(max(0,n.dot(sky)),10)+.6*pow(max(0,n.dot(glow)),9);
      const spec=ao*(.19*reflection+.68*strip+.6*shine+.33*fres)*(.7+.3*s)*(1-groove*.96);
      const light=ao*max(0,s)*(.14+reflection*.27+.33*fres);
      vertices[k++]=x.x; vertices[k++]=x.y; vertices[k++]=x.z;
      vertices[k++]=saturate(dim*(.012+.026*l)+spec*.87+light*.46);
      vertices[k++]=saturate(dim*(.03+.22*l)+spec*.92+light*.76);
      vertices[k++]=saturate(dim*(.38+.85*l)+spec*.8+light);
      box[0]=min(box[0],x.x);box[1]=max(box[1],x.x);
      box[2]=min(box[2],x.y);box[3]=max(box[3],x.y);
      if(i<rows){
        const m=i*slices+a,b=i*slices+(a+1)%slices;
        indices[j++]=m;indices[j++]=b;indices[j++]=m+slices;
        indices[j++]=m+slices;indices[j++]=b;indices[j++]=b+slices;
      }
    }
  }
  for(let i=0;i<vertices.length;i+=6){
    vertices[i]-=(box[0]+box[1])/2;
    vertices[i+1]-=(box[2]+box[3])/2;
  }
  return {vertices,indices};
}
