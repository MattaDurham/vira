/* Orthographic projection of the Midnight skeleton. Each fish keeps a small
 * chain of local frames. A turn works its way down the spine in world space
 * even when the fish is pointing straight at the glass. */
import {createSwim,profiles,tracks} from './aquarium-swim.js';

const {abs,atan2,cos,sin,hypot,max,min,PI}=Math;
const lanes=[.421,.214,.631,.834];
const offsets=[.19,.47,.56,.76];
export function swimmer(i){
  const profile=profiles[i],motion=createSwim(i);
  motion.angle+=offsets[i];
  const {length,skew,radius}=tracks[i],dir=i===3?-1:1;
  const {neck,end,depth,count}=profile,step=(end-neck)/count;
  const joints=Array.from({length:count+1},()=>({}));
  let run,reach;
  const dz=a=>dir*reach*(skew*cos(2*a)-sin(a));
  const pace=a=>hypot(run*cos(a),dz(a));
  const heading=a=>atan2(dz(a),run*cos(a));
  return {
    i,profile,motion,joints,
    advance(dt,w,h){
      const size=min(.795*w,.46*w+.206*h,.95*h)*length/1.53;
      run=.46*w-.234*size;
      reach=radius*min(w*.64,size*.74);
      const velocity=pace(motion.angle);
      motion.advance(dt,min(1,reach/velocity),(run/velocity)**.59);
      const {angle,phase,bob,pitch,roll,power}=motion;
      const yaw=heading(angle),z=dir*cos(angle)*(1+skew*sin(angle));
      this.scale=size*(.96+.096*z)/1000;
      this.x=w*.5-run*sin(angle);
      this.y=h*(lanes[i]-bob*.56)-size*.22*pitch;
      this.z=z+tracks[i].z;
      this.yaw=yaw+.032*power*sin(phase);
      this.pitch=pitch*cos(yaw);
      const stride=step*this.scale;
      let a=angle,x=0,y=-34*depth;
      for(let k=0;k<=count;k++){
        const f=joints[k],t=k/count;
        const delta=heading(a)-yaw;
        const bank=1.66*Math.tanh(atan2(sin(delta),cos(delta))*.63);
        const theta=yaw+bank+power*(.044+.55*t*t)*sin(phase-5.4*t);
        const tilt=.19*bank+roll+.038*t*sin(phase-4*t);
        f.x=x;f.y=y;f.c=cos(theta);f.s=sin(theta);f.tilt=tilt;
        x+=step*f.c;
        y+=depth*34*6*t*(1-t)/count+.034*step*sin(phase*.65-4*t);
        a-=stride/pace(a-.5*stride/pace(a));
      }
      // Center the projected silhouette in follow mode. The midpoint of
      // the spine drifts toward one side when the tail rounds a corner.
      const last=joints[count],snout=-neck*cos(this.yaw),tip=last.x+(1000-end)*last.c;
      let left=min(snout,tip),right=max(snout,tip);
      for(const joint of joints){
        left=min(left,joint.x);
        right=max(right,joint.x);
      }
      const mid=(left+right)*.5;
      this.cx=this.x+this.scale*mid*cos(this.pitch);
      this.cy=this.y+this.scale*mid*sin(this.pitch);
    },
    // Test the projected centerline, including both ends of the turning fish.
    hit(x,y){
      const dx=(x-this.x)/this.scale,dy=(y-this.y)/this.scale;
      const u=dx*cos(this.pitch)+dy*sin(this.pitch),v=dy*cos(this.pitch)-dx*sin(this.pitch);
      const last=joints[count],pad=10/this.scale;
      if(hypot(u+.52*neck*cos(this.yaw),v)<neck*.48+pad)return true;
      if(hypot(u-last.x-94*last.c,v-last.y)<100+pad)return true;
      return joints.some((p,k)=>hypot(u-p.x,v-p.y)<pad+96-57*(k/count)**2);
    },
  };
}

// Two layers of 33 views baked by scripts/aquarium/mobile_heads.mjs.
// Interpolate neighbouring views and mirror about the axis of travel.
export function headBrush(){
  // Blend the views on a transparent tile so overlapping pixels retain
  // constant brightness as the head crosses a frame boundary.
  const tile=document.createElement('canvas');
  tile.width=tile.height=112;
  const ink=tile.getContext('2d');
  ink.globalCompositeOperation='lighter';
  return function head(ctx,atlas,fish,detail,alpha){
    const {yaw,profile:{neck}}=fish;
    const frame=(Math.asin(sin(yaw))/PI+.5)*32;
    const k=min(31,Math.floor(frame)),t=frame-k;
    const side=neck*264/218;
    ctx.save();
    ctx.translate(-neck*.5*cos(yaw),0);
    if(cos(yaw)<0)ctx.scale(-1,1);
    ink.clearRect(0,0,112,112);
    for(let layer=0;layer<2;layer++){
      const weight=layer?detail:1-detail;
      for(let v=k;v<=k+1;v++){
        const blend=v===k?1-t:t;
        if(weight*blend<.005)continue;
        ink.globalAlpha=weight*blend;
        ink.drawImage(atlas,v%11*112,(Math.floor(v/11)+layer*3)*112,112,112,0,0,112,112);
      }
    }
    ctx.globalAlpha=alpha;
    ctx.drawImage(tile,-side/2,-side/2,side,side);
    ctx.restore();
  };
}

export function drawKoi(ctx,fish,head,atlas,detail,alpha){
  const {joints,profile,motion}=fish;
  const {phase,power,breathing}=motion;
  const {depth,fin,fork,end,count}=profile;
  const light=`rgb(${161+79*detail} 251 255)`;
  const warm=`rgb(${111+144*detail} ${251-15*detail} ${255-56*detail})`;
  const blue='#76dffa';
  function stroke(color,width,opacity){
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.globalAlpha=alpha*opacity;ctx.stroke();
    ctx.beginPath();
  }
  // Project a point in a joint's longitudinal, vertical and lateral axes.
  let f=joints[0];
  const px=(x,y,z)=>f.x+x*f.c+(z-y*f.tilt)*f.s;
  const py=(y,z)=>f.y+y+z*f.tilt;
  const begin=(x,y,z=0)=>ctx.moveTo(px(x,y,z),py(y,z));
  const line=(x,y,z=0)=>ctx.lineTo(px(x,y,z),py(y,z));
  const arc=(x,y,z,u,v,w)=>ctx.quadraticCurveTo(px(x,y,z),py(y,z),px(u,v,w),py(v,w));
  const away=max(0,-sin(fish.yaw));
  if(away>.54)head(ctx,atlas,fish,detail,alpha*(1-.36*away));
  ctx.lineCap='round';
  ctx.beginPath();
  // Narrow neural arches, then paired ribs bowing out from the vertebrae.
  for(let k=0;k<count;k++){
    f=joints[k];
    const t=k/count,rake=min(end-profile.neck-k*15,22+35*t);
    const top=depth*(45+16*sin(PI*t)-30*t**3);
    begin(3,-2);arc(7,-top*.54,0,rake,-top,0);
    if(k>18){
      const bottom=depth*(108-94*t**3);
      begin(4,2);arc(10,bottom*.55,0,rake,bottom,0);
    }
  }
  stroke(blue,3.4,.78);
  for(const side of [-1,1]){
    for(let k=0;k<19;k++){
      f=joints[k];
      const t=k/19,w=side*depth*(68-23*t),h=depth*(122+26*sin(t*PI)-31*t*t);
      begin(4,0);arc(3,h*.22,w*1.3,11,h*.54,w);
      arc(19,h*.82,w*.87,37+t*34,h,w*.29);
    }
    stroke(side===1?light:blue,side===1?3.9:3,.79);
  }
  // Flared discs along the axial column.
  for(let k=0;k<count;k++){
    f=joints[k];
    const next=joints[k+1];
    ctx.moveTo(f.x,f.y);ctx.lineTo(next.x,next.y);
  }
  stroke('#95d8eb',10,.8);
  for(let k=0;k<count;k++){
    f=joints[k];
    const r=depth*(10.7-k*.16);
    begin(0,-r);line(2,r);begin(2,-r*.65);line(12,-r*1.35);
  }
  stroke(light,4.8,.92);
  for(let k=0;k<count;k++){
    f=joints[k];begin(3,-2);line(9,-2);
  }
  stroke(warm,5,.84);

  // Dorsal and anal fans. Supports follow the back, free rays flex in the flow.
  for(const side of [-1,1]){
    const n=side<0?22:7;
    for(let k=0;k<n;k++){
      const t=k/(n-1);
      f=joints[side<0?7+k:22+k];
      const h=side*depth*(side<0?76+9*sin(PI*t)-37*t*t:83-36*t);
      const tip=h+side*fin*(11+48*sin((.06+t*.94)*PI))*(1-.51*t);
      const flare=power*16*sin(phase-2*t);
      const reach=fin*(39+41*t);
      begin(2,0);arc(-3,h*.81,0,13,h,0);
      arc(reach*.52,tip,flare,reach,tip,flare);
      if(k<n-1){begin(13,h);line(32,h-side*3*t);}
    }
    stroke(light,3.35,.87);
  }
  // Filaments fan out in two lobes, lagging the last tail beat.
  f=joints[count];
  const swing=.33*power*sin(phase-6);
  for(let k=-5;k<=5;k++){begin(-33,0);line(9,k*5);}
  stroke(light,4.2,.8);
  for(let k=0;k<24;k++){
    const t=2*k/23-1,a=abs(t),h=t*fork;
    const tip=(1000-end)*(1-.31*(1-a)**1.72)-21*a**10+2*sin(k*37);
    const z=tip*(swing+.095*power*sin(phase-6.4-a));
    begin(0,t*25);
    const mid=t*25+(h-t*25)*.39;
    line(tip*.49,mid,z*.32);
    arc(tip*.8,h*.79+2,z*.69,tip,h+2,z);
    begin(tip*.49,mid,z*.32);
    arc(tip*.8,h*.79-2,z*.69,tip-3,h-2,z);
  }
  stroke(blue,2.6,.91);
  for(let k=-6;k<=6;k++){
    begin(-15,k*2);line(47,k*8,swing*30);
  }
  stroke(light,2.6,.76);

  for(const side of [-1,1]){
    for(const k of [1,14]){
      f=joints[k];
      const flap=phase*.75+fish.i+k*.1,r=k===1?1:.62;
      const base=k===1?76:125,spread=side*(k===1?58+9*sin(breathing*2.34):19);
      if(k===1){
        begin(-41,-12,spread*.55);arc(10,14,spread,0,base,spread);
        arc(-21,119,spread*.51,-72,121,0);
        begin(0,base,spread);arc(26,130,spread*.44,119,133,side*9);
      }else{
        begin(-93,115,0);arc(-60,base,spread,0,base,spread);
      }
      for(let j=0;j<14;j++){
        const t=j/13;
        const tip=r*fin*(79+38*sin(PI*t)+45*t+13*cos(flap));
        const z=spread+side*r*(32+29*sin(flap)+28*t);
        begin(0,base+t*10,spread);
        arc(tip*.44,base+59-55*t,z,tip,base+r*(85-113*t+18*cos(flap)),z);
      }
    }
    stroke(side>0?light:blue,3,.79);
  }
  // Small amber radials at the pelvic articulation.
  f=joints[14];
  for(const side of [-1,1]){
    begin(-4,123,side*19);line(11,127,side*19);
  }
  stroke('#ffce73',7,.88*detail);
  // On the far turn the vertebrae pass in front of the head.
  if(away<=.54)head(ctx,atlas,fish,detail,alpha*(1-.36*away));
}
