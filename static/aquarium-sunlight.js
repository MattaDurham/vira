/* One periodic wave field for the desktop water, refracted light and haze.
 * The blue channel counts rays focused onto a reference plane. This is a
 * shallow-slope lighting approximation, shared across the tank at every depth. */
import * as THREE from './vendor/three.webgpu.js';
import {vec2,vec3,float,texture,smoothstep,exp} from './vendor/three.tsl.js';
import {waterMax} from './aquarium-space.js?v=90';

const size=192,period=2.4;
const modes=[
  [2,1,.007,.78],[-1,3,.004,.91],[4,-2,.003,1.12],[-3,-5,.0021,1.35],
  [1,6,.0024,1.54],[7,3,.0018,1.62],[-7,5,.0015,1.78],[4,-9,.001,1.95],
  [-2,12,.0007,2.12],[13,-3,.00055,2.25],[-11,-10,.00042,2.42],
];

export function createWaveField(){
  const height=new Float32Array(size*size),energy=new Float32Array(height.length);
  const pixels=new Uint8Array(height.length*4),row=new Float32Array(size);
  const map=new THREE.DataTexture(pixels,size,size);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.minFilter=map.magFilter=THREE.LinearFilter;
  let previous;
  function update(time){
    if(time===previous)return;
    previous=time;
    height.fill(0);energy.fill(0);
    // Integer spatial frequencies close at both seams. Evaluate each sine
    // just once per phase along the tile, then walk it with integer strides.
    for(const [kx,kz,amplitude,frequency] of modes){
      for(let i=0;i<size;i++)row[i]=amplitude*Math.sin(i*2*Math.PI/size+time*frequency+kx*7);
      for(let z=0,i=0;z<size;z++){
        let j=(z*kz+size*size)%size;
        for(let x=0;x<size;x++,i++){
          height[i]+=row[j];j+=kx;
          if(j>=size)j-=size;else if(j<0)j+=size;
        }
      }
    }
    const gradient=size/(2*period);
    for(let z=0,i=0;z<size;z++)for(let x=0;x<size;x++,i++){
      const dx=(height[x===size-1?i-size+1:i+1]-height[x===0?i+size-1:i-1])*gradient;
      const dz=(height[(i+size)%height.length]-height[(i+height.length-size)%height.length])*gradient;
      pixels[4*i]=Math.round(128+dx*480);pixels[4*i+1]=Math.round(128+dz*480);
      pixels[4*i+3]=Math.round(128+height[i]*4600);
      // Bilinear splat of each ray into the periodic irradiance buffer.
      const u=x+size+dx*size*.46/period,v=z+size+dz*size*.46/period;
      const a=Math.floor(u),b=Math.floor(v),s=u-a,t=v-b;
      const left=a%size,right=(a+1)%size,top=b%size*size,bottom=(b+1)%size*size;
      energy[top+left]+=(1-s)*(1-t);energy[top+right]+=s*(1-t);
      energy[bottom+left]+=(1-s)*t;energy[bottom+right]+=s*t;
    }
    for(let i=0;i<height.length;i++)pixels[4*i+2]=Math.min(255,Math.round(energy[i]*46));
    map.needsUpdate=true;
  }
  update(0);
  const sample=xz=>texture(map,xz.div(period));
  const project=point=>point.xz.add(vec2(.39,-.14).mul(float(waterMax[1]).sub(point.y)));
  const light=point=>{
    const p=project(point);
    const rays=sample(p).b.mul(.76).add(sample(p.yx.mul(1.67)).b.mul(.24));
    const well=exp(p.x.sub(.37).abs().pow(2).mul(-.85));
    return rays.mul(well.mul(2.12).add(.64)).add(.66);
  };
  const shaft=point=>{
    const p=project(point),field=sample(p).rg.sub(.5);
    const stripe=field.x.add(field.y.mul(.4));
    const well=exp(p.x.sub(.38).abs().pow(2).mul(-1.7));
    return vec3(.19,.62,.63).mul(well).mul(smoothstep(-.05,.33,stripe).add(.09))
      .mul(smoothstep(.08,1.96,point.y));
  };
  return {map,update,sample,light,shaft};
}
