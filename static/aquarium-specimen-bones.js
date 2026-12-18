/* The specimens use a thousand model units from snout to caudal tip.
 * Each cross section describes a flattened, ridged blade of bone.
 * Width is in the plane of the profile, thickness normal to it. */
import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute} from './vendor/three.webgpu.js';
const {sin,cos,PI,hypot}=Math;

function sample(path,t,out){
  const f=t*(path.length-1),i=Math.min(Math.floor(f),path.length-2),u=f-i;
  const a=path[Math.max(0,i-1)],b=path[i],c=path[i+1],d=path[Math.min(path.length-1,i+2)];
  for(let k=0;k<b.length;k++){
    const start=b[k],end=c[k];
    out[k]=start+u*(.5*(end-a[k])+u*((end-start)*3-(end-a[k])-.5*(d[k]-start)+
      u*(2*(start-end)+.5*(end-a[k]+d[k]-start))));
  }
}

export function boneWorkshop(){
  const vertices=[],index=[],weight=[],joint=[],surface=[],growth=[];
  let seed=512;
  function random(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/4294967296;
  }
  // Sweep variable facets around the cross section. Parallel-transport
  // the transverse axis on rays that bend out of the sagittal plane.
  function blade(anchor,path,{side=1,detail=4,sides=8,tissue=0,flute=.04,irregular=.02,end=anchor}={}){
    const start=vertices.length/3,m=(path.length-1)*detail;
    const points=Array.from({length:m+1},(_,i)=>{
      const p=[];sample(path,i/m,p);return p;
    });
    const tint=random()*.2+.8;
    let ux=0,uy=0,uz=0;
    for(let i=0;i<=m;i++){
      const [x,y,z,w,h]=points[i],a=points[Math.max(i-1,0)],b=points[Math.min(i+1,m)];
      let dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
      const length=hypot(dx,dy,dz)||1;
      dx/=length;dy/=length;dz/=length;
      if(i===0){
        if(Math.abs(dz)>.965){uy=-dz;uz=dy;}
        else{ux=-dy;uy=dx;}
      }
      const dot=ux*dx+uy*dy+uz*dz;
      ux-=dot*dx;uy-=dot*dy;uz-=dot*dz;
      const scale=hypot(ux,uy,uz)||1;
      ux/=scale;uy/=scale;uz/=scale;
      const vx=dy*uz-dz*uy,vy=dz*ux-dx*uz,vz=dx*uy-dy*ux;
      const f=i/m,blend=end===anchor?0:f*f*(3-2*f);
      for(let j=0;j<sides;j++){
        const angle=2*PI*j/sides,rough=1+irregular*(random()-.5);
        const u=cos(angle)*Math.max(.055,w)*rough;
        const v=sin(angle)*Math.max(.055,h)*rough*(1+flute*cos(angle*4+.44*sin(6*f)));
        vertices.push(x+ux*u+vx*v,y+uy*u+vy*v,side*(z+uz*u+vz*v));
        surface.push(tissue,tint,1);
        growth.push(f,angle,0);
        joint.push(anchor,end,0,0);weight.push(1-blend,blend,0,0);
        if(!i)continue;
        const k=start+(i-1)*sides+j,l=start+(i-1)*sides+(j+1)%sides;
        if(side>0)index.push(k,l,k+sides,l,l+sides,k+sides);
        else index.push(k,k+sides,l,l,k+sides,l+sides);
      }
    }
    for(let j=1;j<sides-1;j++){
      const k=start+m*sides;
      if(side>0)index.push(start,start+j+1,start+j,k,k+j,k+j+1);
      else index.push(start,start+j,start+j+1,k,k+j+1,k+j);
    }
  }

  // Loft the two independently sculpted margins of a plate. Each station
  // stores the two endpoints and signed relief of the exterior face.
  // The ridge runs along the plate, off centre, like a folded sheet.
  function plate(anchor,side,path,ridge=.31){
    const start=vertices.length/3,steps=(path.length-1)*7,n=16,ring=n*2;
    const a=path[0],b=path[1],tint=.78+.18*random();
    const winding=side*((b[0]-a[0])*(a[4]-a[1])-(b[1]-a[1])*(a[3]-a[0]));
    const face=(i,j,k)=>winding>0?index.push(i,j,k):index.push(i,k,j);
    for(let i=0;i<=steps;i++){
      const t=i/steps,p=[];sample(path,t,p);
      const [x,y,z,u,v,w,h]=p;
      for(let j=0;j<ring;j++){
        const f=j/n,r=f<=1?f:2-f,edge=sin(PI*r);
        const seam=r-ridge-.055*sin(t*5);
        const fold=.36+.5*edge+.52*Math.exp(-seam*seam*133)-.22*Math.exp(-((seam-.18)**2)*64);
        const height=(f<=1?fold:-.55)*Math.pow(edge,.57);
        const grain=(random()-.5)*Math.min(h*.27,1.9);
        vertices.push(x+(u-x)*r+grain*.53,y+(v-y)*r+grain*.39,side*(z+(w-z)*r+h*height+grain));
        surface.push(0,tint*(1+.075*sin(30*r+4*t)),1);
        growth.push(t,seam,f<=1?1:.24);
        joint.push(anchor,0,0,0);weight.push(1,0,0,0);
        if(!i)continue;
        const k=start+(i-1)*ring+j,l=start+(i-1)*ring+(j+1)%ring;
        face(k,k+ring,l);face(l,k+ring,l+ring);
      }
    }
    for(let j=1;j<ring-1;j++){
      const k=start+steps*ring;
      face(start,start+j,start+j+1);face(k,k+j+1,k+j);
    }
  }

  // Approximate ambient occlusion from the occupied volume around each
  // vertex at two radii. Bake once in the neutral pose. Contact shadows
  // in the recesses of the skull survive a turn without any screen blur.
  function occlude(positions,normals,pitch,amount){
    const nx=Math.ceil(1120/pitch),ny=Math.ceil(880/pitch),nz=Math.ceil(600/pitch);
    const cells=new Uint8Array(nx*ny*nz);
    const address=(x,y,z)=>Math.floor((x+48)/pitch)+nx*(Math.floor((y+440)/pitch)+ny*Math.floor((z+300)/pitch));
    for(let i=0;i<positions.length;i+=3)cells[address(positions[i],positions[i+1],positions[i+2])]=1;
    for(let i=0;i<positions.length;i+=3){
      const x=positions[i],y=positions[i+1],z=positions[i+2];
      let density=0;
      for(let j=0;j<12;j++){
        const a=2.4*j,b=(j+.5)/6-1,c=Math.sqrt(1-b*b);
        const dx=c*cos(a),dy=c*sin(a),dz=b;
        const facing=normals[i]*dx+normals[i+1]*dy+normals[i+2]*dz;
        if(facing<=0)continue;
        const r=pitch*1.34;
        if(cells[address(x+r*dx,y+r*dy,z+r*dz)])density+=facing;
      }
      surface[i+2]*=Math.max(.32,1-amount*density);
      // Soft overhead shadow in the deep chambers of the skull. Scatter
      // the directions over a broad cone and weight the nearest hits most.
      if(x<337&&pitch===6){
        let shadow=0;
        for(let j=0;j<13;j++){
          const f=Math.sqrt((j+.5)/13),a=j*2.4;
          const dx=cos(a)*f,dy=1-.45*f,dz=sin(a)*f;
          const facing=normals[i]*dx+normals[i+1]*dy+normals[i+2]*dz;
          if(facing<=-.08)continue;
          for(let r=10;r<78;r+=6){
            if(cells[address(x+dx*r,y+dy*r,z+dz*r)]){
              shadow+=(1-r/97)*(.75+.25*facing);break;
            }
          }
        }
        surface[i+2]*=1-shadow*.036;
      }
    }
  }

  function finish(){
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(vertices,3));
    g.setAttribute('skinIndex',new Uint16BufferAttribute(joint,4));
    g.setAttribute('skinWeight',new Float32BufferAttribute(weight,4));
    g.setIndex(index);g.computeVertexNormals();
    occlude(vertices,g.attributes.normal.array,6,.207);
    occlude(vertices,g.attributes.normal.array,19,.141);
    g.setAttribute('growth',new Float32BufferAttribute(growth,3));
    g.setAttribute('mineral',new Float32BufferAttribute(surface,3));
    g.computeBoundingBox();
    return g;
  }
  return {plate,blade,random,finish};
}
