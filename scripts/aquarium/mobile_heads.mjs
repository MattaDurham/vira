// Run with node scripts/aquarium/mobile_heads.mjs (requires cwebp).
// Bake only the rigid cranium. Mobile never downloads Three or the mesh.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {profiles,skull} from '../../static/aquarium-specimen-heads.js';

const model=skull(profiles[0],{}),indices=model.index.array;
const {position,normal,mineral,etching}=model.attributes;
const tile=112,views=33,width=tile*11,height=tile*6;
const pixels=Buffer.alloc(width*height*4);
const {abs,sin,cos,min,max,round,floor,ceil,PI}=Math;
const line=t=>max(0,1-abs(t-round(t))*10);
const clamp=t=>min(1,max(0,t));
const size=tile*3; // supersample thin sutures before reducing to phone size
const depth=new Float32Array(size*size),planes=new Uint8ClampedArray(size*size*8);

for(let view=0;view<views;view++){
  const yaw=PI*(view/(views-1)-.5),c=cos(yaw),s=sin(yaw);
  depth.fill(-Infinity);
  planes.fill(0);
  const points=Array.from({length:position.count},(_,i)=>{
    const x=position.getX(i)-109,z=position.getZ(i),nx=normal.getX(i),nz=normal.getZ(i);
    const facing=nz*c-nx*s;
    const light=clamp(.5+.42*normal.getY(i)+.23*facing-.14*(nx*c+nz*s));
    return [(x*c+z*s+132)*size/264,(132-position.getY(i))*size/264,
      z*c-x*s,etching.getW(i),etching.getX(i),etching.getY(i),
      max(etching.getZ(i),(1-abs(facing))**2),light,.24+.76*min(1,mineral.getX(i))];
  });
  for(let i=0;i<indices.length;i+=3){
    const a=points[indices[i]],b=points[indices[i+1]],d=points[indices[i+2]];
    const bx=b[0]-a[0],by=b[1]-a[1],dx=d[0]-a[0],dy=d[1]-a[1];
    const det=bx*dy-dx*by;
    if(abs(det)<1e-6)continue;
    const right=floor(max(a[0],b[0],d[0])),bottom=floor(max(a[1],b[1],d[1]));
    const left=ceil(min(a[0],b[0],d[0]));
    for(let y=ceil(min(a[1],b[1],d[1]));y<=bottom;y++)for(let x=left;x<=right;x++){
      const u=((x-a[0])*dy-(y-a[1])*dx)/det,v=((y-a[1])*bx-(x-a[0])*by)/det;
      if(u<0||v<0||u+v>1)continue;
      const sample=k=>a[k]+u*(b[k]-a[k])+v*(d[k]-a[k]);
      const p=y*size+x,z=sample(2);
      if(z<=depth[p]||sample(3)<0)continue;
      depth[p]=z;
      const rim=sample(6),grid=max(line(sample(4)),line(sample(5)),rim);
      const light=sample(7)**1.8*sample(8),j=p*8;
      planes[j]=42+grid*121;
      planes[j+1]=142+grid*144;
      planes[j+2]=178+grid*120;
      planes[j+3]=36+grid*274;
      planes[j+4]=41+218*light+rim*78;
      planes[j+5]=82+163*light+rim*73;
      planes[j+6]=104+119*light+rim*81;
      planes[j+7]=255;
    }
  }
  for(let y=0;y<tile;y++)for(let x=0;x<tile;x++)for(let layer=0;layer<2;layer++){
    let r=0,g=0,b=0,a=0;
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const p=((3*y+j)*size+x*3+i)*8+4*layer,w=planes[p+3];
      a+=w;r+=w*planes[p];g+=w*planes[p+1];b+=w*planes[p+2];
    }
    if(!a)continue;
    const p=((y+(floor(view/11)+3*layer)*tile)*width+x+view%11*tile)*4;
    pixels[p]=r/a;pixels[p+1]=g/a;pixels[p+2]=b/a;pixels[p+3]=a/9;
  }
}
const pam=Buffer.from(`P7\nWIDTH ${width}\nHEIGHT ${height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`);
const webp=execFileSync('cwebp',['-quiet','-q','88','-alpha_q','84','-o','-','--','-'],{input:Buffer.concat([pam,pixels]),maxBuffer:4000000});
writeFileSync(new URL('../../static/aquarium/mobile-heads.webp',import.meta.url),webp);
