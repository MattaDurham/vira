/* Three elevations connected by lifts on the service roads. */
import * as T from "./vendor/three.module.js";
import {nearestStreet} from "./lands-map.js";
export const liftZ=22.5;
export const levels=[-4.5,0,13.62];
export const levelNames=["Underground passage","Street","Roof garden"];
export function elevation(x,level){
  if(level!==2)return levels[level];
  return levels[2]+Math.min(1.44,Math.max(0,24.5-Math.abs(x))*.48);
}
export function upstairs(x,z,level){
  return Math.abs(x)<=32.7&&Math.abs(z-liftZ)<(level===0?1.58:Math.abs(x)>26?.91:1.08);
}
export function roadClear(x,z){
  return (Math.abs(x)<31.91&&Math.abs(z-nearestStreet(z)-4.5)<=1.59)||
    (Math.abs(x)>28.6&&Math.abs(x)<32&&z>-33&&z<42);
}
export function stopAt(pos){
  const z=nearestStreet(pos.z)+4.5;
  if(Math.abs(pos.x)>28.6)return [Math.sign(pos.x)*30.4,T.MathUtils.clamp(pos.z,-31.5,40.5)];
  return [pos.x,z];
}
export function taxiPath(from,place){
  const [x,z]=stopAt(from),end=place.street+4.5;
  const via=(Math.abs(x)>28?Math.sign(x):Math.sign(x+place.x)||1)*30.4;
  const legs=[[x,z]];
  if(z!==end){
    if(x!==via)legs.push([via,z]);
    legs.push([via,end]);
  }
  legs.push([place.x,end]);
  return legs;
}

export function elevations({box,cyl,prop,lit,sign,glow,lights,cement,steel,iron,rust,brick,brass,warm,blue,dark}){
  const r=levels[2],u=levels[0],z=liftZ;
  box(dark,0,u-.17,z,68,.34,4.3);
  box(cement,0,u+3.34,z,68,.42,4.3);
  for(const s of [-1,1]){
    box(brick,0,u+1.51,z+2.14*s,68,3.23,.24);
    box(brass,0,u+.91,z+1.92*s,67.9,.05,.07);
    for(let j=0;j<3;j++)cyl(j?steel:rust,0,u+2.79,z+s*(1.25+j*.25),.103,67,0,Math.PI/2);
    for(let j=-8;j<=8;j++){
      box(steel,j*4,u+1.48,z+s*1.946,.27,3.22,.19);
      box(j%3?blue:warm,j*4,u+.24,z+s*1.831,.24,.075,.038);
      box(steel,j*4,u+2.949,z,.22,.179,3.76);
      if(s===1){
        box(j%3?blue:warm,j*4,u+2.814,z,.121,.084,1.87);
        lights.push([j*4,u+2.56,z,j%3?0x66eaff:0xffa557,17,5.6]);
      }
    }
    const x=33.65*s;
    for(const [level,y] of levels.entries()){
      const floor=y-(level===1?.106:0);
      box(iron,x,floor+1.52,z,.37,3.16,3.27);
      box(steel,x-.25*s,floor+1.31,z,.151,2.62,2.3);
      box(brass,x-.34*s,floor+1.31,z,.03,2.62,.04);
      for(const dir of [-1,1])box(blue,x-.37*s,floor+1.42,z+dir*1.18,.036,2.75,.032);
      sign("LIFT   /   "+["B","01","R"][level],x-.43*s,floor+2.86,z,2.32,.34,0x68eaff,-s*Math.PI/2);
      glow(x-.55*s,floor+2.78,z,0x65d6ff,2.2,1.3,.3);
      lights.push([x-s*1.1,floor+2.64,z,0x6ad4ed,14,5]);
    }
    box(steel,28.96*s,r-.135,z,9.72,.27,2.74);
    for(let j=0;j<9;j++){
      const a=(24.33-j/3)*s,t=.16*(j+1);
      box(cement,a,r+t/2,z,.333,t,2.78);
      box(warm,a+s*.158,r+t-.04,z,.024,.014,2.66);
    }
    for(const dir of [-1,1]){
      for(let j=0;j<=32;j++){
        const a=j*s,h=elevation(a,2);
        box(iron,a,h+.49,z+dir*1.32,.049,.98,.05);
        box(brass,a,h+.98,z+dir*1.32,1.09,.062,.067,0,0,a*s>21&&a*s<25?-s*.45:0);
      }
    }
    for(let j=0;j<8;j++){
      const a=s*(1.35+j*2.65);
      prop("planter_box_01",a,r+1.42,20.44,0,1.25);
      prop(j%2?"potted_plant_02":"potted_plant_04",a,r+1.75,20.44,0,1.68);
      box(blue,a,r+1.56,20.91,.73,.047,.04);
      lights.push([a,r+2.16,21.48,0x91d4d4,11,6]);
    }
  }
  box(cement,0,r+.62,z,43,1.64,4.94);
  for(const dir of [-1,1]){
    for(let k=0;k<9;k++){
      const x=dir*(2+k*3.47),side=k%2?1:-1;
      prop("power_box_01",x,u+.5,z+side*1.83,side>0?Math.PI:0,1.23);
      box(steel,x,u+1.94,z+side*1.86,1.51,.4,.061);
      sign((dir>0?"EAST":"WEST")+"   /   "+(9-k),x,u+1.94,z+side*1.79,1.35,.29,0xbcdad9,side>0?Math.PI:0);
    }
    for(let k=0;k<11;k++){
      const x=dir*(1.01+k*1.78);
      prop("potted_plant_04",x,r+1.46,24.68,0,2.25+k%4*.51);
      cyl(brass,x,r+1.98,24.45,.035,3.97);
      cyl(warm,x,r+3.97,24.45,.138,.24);
      glow(x,r+4,24.45,0xff8831,1.81,1.81,.35);
    }
  }
  // HVAC screens and roof beacons break up the high view.
  for(const lane of [-36,0,36])for(const s of [-1,1]){
    const y=lane===0?22:18;
    for(const k of [-2,-1,0,1,2]){
      const x=k*10.8+3.9,back=lane+(s>0?-7:16);
      cyl(steel,x,y+8,back,.081,23);
      cyl(lit(0xff432a,4),x,y+19.5,back,.113,.18);
    }
  }
}
export function cockpit(scene){
  const g=new T.Group();scene.add(g);g.visible=false;
  const shell=new T.MeshStandardMaterial({color:0x1a252b,roughness:.29,metalness:.67});
  const light=new T.MeshBasicMaterial({color:0x72e3ff});
  const add=(m,x,y,z,w,h,d,r=0)=>{
    const part=new T.Mesh(new T.BoxGeometry(w,h,d),m);
    part.position.set(x,y,z);part.rotation.z=r;g.add(part);
  };
  add(shell,0,-.456,-.738,2.03,.19,.28);
  for(const s of [-1,1]){
    add(shell,.787*s,.04,-.829,.077,1.38,.122,s*.26);
    add(light,.772*s,.04,-.762,.007,1.32,.02,s*.26);
    add(shell,.89*s,-.541,-.051,.24,.27,1.72);
  }
  for(let j=-12;j<=12;j++)add(light,j*.035,-.357,-.664,.021,.013,.048);
  return g;
}
