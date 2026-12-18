/* Individually articulated axial skeletons, median fins and paired fins.
 * The two skull studies have extrapolated trunks. The two lateral studies
 * specify the entire dorsal and ventral profile through the tail. */
import {Bone,Skeleton,SkinnedMesh,Group,Vector3} from './vendor/three.webgpu.js';
import {skull,profiles} from './aquarium-specimen-heads.js';
import {boneWorkshop} from './aquarium-specimen-bones.js';

const {cos,sin,PI,abs,pow}=Math;
const mix=(a,b,t)=>a+(b-a)*t;
const clamp=x=>Math.max(0,Math.min(1,x));
function ease(t){t=clamp(t);return t*t*(3-2*t);}
const curve=(values,t)=>{
  const k=clamp(t)*(values.length-1),i=Math.min(values.length-2,Math.floor(k));
  const v=values[i],w=values[i+1],u=k-i;
  const m=.5*(w-values[Math.max(0,i-1)]),n=.5*(values[Math.min(values.length-1,i+2)]-v);
  return v+u*(m+u*(3*(w-v)-2*m-n+u*(2*(v-w)+m+n)));
};

// Dorsal and anal fin outlines. Every entry describes the first and
// last attachment, principal ray count, base heights and free margin.
const fans=[
  [[0,.39,18,[70,100,107,76,48],[132,189,201,171,75],.092],
   [.48,.77,10,[38,32,24],[70,91,55],.081],
   [.48,.76,10,[-57,-43,-28],[-114,-105,-57],.088]],
  [[.57,.79,12,[39,43,31],[75,111,93,48],.089],
   [.55,.79,11,[-34,-41,-26],[-73,-98,-70,-36],.10]],
  [[.092,.53,16,[114,181,201,178,147],[169,242,270,249,194],.053],
   [.34,.87,23,[-202,-189,-155,-108,-46],[-217,-254,-245,-167,-72],.079]],
  [[0,.91,29,[132,171,184,175,150,126,92,46],[159,229,245,228,201,178,132,57],.079],
   [.182,.91,24,[-161,-175,-173,-153,-133,-101,-48],[-176,-240,-226,-186,-115,-65],.087]],
];
const spineY=[
  [18,11,4,-1,-6,-7,-6],
  [17,11,5,2,-2,0,1],
  [39,20,-5,-23,-29,-26,-23],
  [24,31,21,6,-8,-19,-17],
];
const upper=[[54,77,50,34,24,12],[42,45,40,30,29,10],[108,140,157,117,79,17],[104,123,134,128,90,14]];
const lower=[[-124,-129,-107,-61,-39,-12],[-64,-70,-54,-40,-31,-10],
  [-176,-198,-182,-148,-93,-48],[-75,-92,-135,-126,-89,-30]];

export function specimen(type,material){
  const profile=profiles[type],{neck:[neck],end,count,hinge}=profile;
  const shop=boneWorkshop(),{blade,random}=shop;
  const joints=[],links=[],axial=[];
  function joint(x,y,z=0,parent=-1,motion='',side=0,t=0){
    const b=new Bone();b.position.set(x,y,z);
    const index=joints.length;
    b.name=profile.name+'_'+(motion||'centrum')+'_'+index;
    joints.push(b);
    if(parent>=0)links.push({parent,b,motion,side,t,offset:b.position.clone().sub(joints[parent].position)});
    return index;
  }
  const head=joint(0,0,0,-1,'head');
  const jaw=joint(...hinge,0,head,'jaw');
  const cover={};
  for(const s of [-1,1])cover[s]=joint(neck*.69,38,s*28,head,'gill',s);
  skull(shop,type,head,jaw,cover);
  const span=end-neck,dx=span/count;
  const height=t=>curve(spineY[type],t);
  const station=t=>Math.min(count-1,Math.floor(clamp(t)*count));
  for(let i=0;i<count;i++){
    const t=i/count,x=neck+span*t,y=height(t);
    const j=joint(x,y);axial.push(j);
    const size=[11.2,7.5,12,10.5][type]*(1-.53*t)*(.95+.11*random());
    // Centrum with flared articular faces and narrow chordal waist.
    blade(j,[[x,y,0,size,size],[x+dx*.21,y,0,size*.86,size*.8],
      [x+dx*.49,height(t+.5/count),0,size*.72,size*.76],
      [x+dx*.85,height(t+1/count),0,size*.91,size*.91],
      [x+dx*.965,height(t+1/count),0,size,size]],{detail:2,sides:12,flute:.094});
    // Interlocking articular processes above and below the centrum.
    // Tapering arches pass either side of the spinal canal.
    for(const side of [-1,1]){
      const spur=y+size*1.12;
      blade(j,[[x+dx*.19,y+size*.3,size*.66,1.7,1.55],[x+dx*.55,spur,size*.45,2.8,2.26],
        [x+dx*1.03,spur+size*.4,size*.38,.45,.46]],{side,detail:2});
      blade(j,[[x+dx*.71,y-size*.15,size*.7,2.1,1.6],[x+dx*.21,y-size*.72,size*.68,2.7,2.2],
        [x-dx*.16,y-size*.92,size*.56,.91,.84]],{side,detail:2});
    }
    const ribs=[.46,.38,.60,.25][type],offset=[44,43,80,53][type];
    const top=curve(upper[type],t),bottom=curve(lower[type],t);
    const rake=Math.min(end-x,offset*(.44+.61*t));
    blade(j,[[x+dx*.29,y+size*.54,0,dx*.37,3.4],[x+dx*.6,y+size*1.56,0,dx*.2,2.3],
      [x+rake*.54,mix(y,top,.62),0,1.7,1.3],[x+rake,top,0,.52,.43]],{detail:3});
    if(t<ribs){
      const r=t/ribs;
      const width=[57,32,78,46][type]*(1-.4*r);
      for(const side of [-1,1]){
        const sweep=[58,47,68,37][type]*(.57+.54*r)+3*(random()-.5);
        const tip=bottom+[8,5,10,16][type]*r+5*(random()-.5);
        blade(j,[[x+dx*.38,y-4,5,3.4,2.3],[x+6,y-16,width*.51,2.5,2.2],
          [x+7,mix(y,tip,.41),width,2.26,1.45],
          [x+sweep*.36,mix(y,tip,.76),width*.83,1.6,1.2],
          [x+sweep,tip,width*.35,.52,.42]],{side,detail:4});
      }
    }else{
      blade(j,[[x+dx*.45,y-size*.53,0,dx*.37,3.1],[x+dx*.7,y-size*1.53,0,3.8,2.2],
        [x+rake*.48,mix(y,bottom,.57),0,1.78,1.45],[x+rake,bottom,0,.5,.49]],{detail:3});
    }
  }

  for(const [a,b,n,bases,tips,sweep] of fans[type]){
    for(let i=0;i<n;i++){
      const u=i/(n-1),t=mix(a,b,u),x=neck+span*t;
      const y=curve(bases,u),sign=Math.sign(y),top=curve(tips,u)+random()*4-2;
      const j=axial[station(t)],pivot=joint(x,y,0,j,'fan',sign,u);
      const reach=sweep*1000*(type===0?.38+.8*u:.22+.78*u)+sin(u*PI)*8+random()*4;
      const thick=(i===0?3.8:i<3?2.7:1.86)*(.8+random()*.36);
      const start=height(t)+sign*6;
      blade(j,[[x-10,start,0,1.1,.95],[x-16,mix(start,y,.7),0,2.04,1.5],
        [x,y,0,3.4,2.7]],{detail:3});
      // The line of distal radials curves through each neighbouring base.
      if(i<n-1){
        const t2=mix(a,b,(i+1)/(n-1));
        blade(j,[[x,y,0,3.8,3],[neck+span*t2,curve(bases,(i+1)/(n-1)),0,3.5,2.8]],
          {end:axial[station(t2)],detail:3,tissue:2});
      }
      // Each spine sweeps back in a continuous arc. Paired distal branches
      // share a root, then diverge just enough to catch a separate glint.
      const tall=type===0&&a===0;
      const arch=(tall?17:Math.min(13,Math.abs(top-y)*.13))*sign;
      const point=(f,w,h,split=0)=>[
        x+reach*(f*(.64+.36*f))+(random()-.5)*f*2+split,
        mix(y,top,f)+arch*sin(f*PI)+.8*sin(f*7+u*5)*f-sign*split*.45,
        sin(u*9+f*4)*f*2,w,h];
      const mid=point(.56,thick*.82,1.04);
      blade(pivot,[[x,y-sign*1.5,0,thick*1.4,2.1],point(.23,thick,1.4),mid,
        point(.82,thick*.54,.68),point(1,.35,.28)],{detail:3,tissue:2});
      if(i>2)blade(pivot,[mid,point(.81,thick*.48,.64,2),point(.99,.25,.23,4.6)],
        {detail:3,tissue:2});
    }
  }
  // Caudal complex and flexible fork. The paired branches share an
  // endpoint exactly at the bifurcation of their principal ray.
  const last=axial.at(-1),base=height(1);
  const fan=joint(end,base,0,last,'tail');
  const fork=[144,113,202,139][type];
  for(let i=-3;i<3;i++){
    blade(last,[[end-26,base,0,3,3],[end+5,base+(i+.5)*10,0,5.6,2.7]],{end:fan});
  }
  // The hypural plates fill the space between the last centrum and
  // the paired bases of the caudal rays. A narrow cleft divides the lobes.
  for(const sign of [-1,1]){
    for(const s of [-1,1])shop.plate(last,s,[
      [end-37,base+sign*4,3,end-32,base+sign*2,3,1],
      [end-13,base+sign*16,2,end-10,base+sign*2,3,3],
      [end+3,base+sign*27,1,end+2,base+sign*3,1,2]]);
    for(let i=1;i<=7;i++){
      const f=i/7;
      blade(last,[[end-44+26*f,base,2,2.2,2],[end-17+18*f,base+sign*(9+18*f),0,2.3,2],
        [end+12+52*f,base+sign*(18+fork*.29*f),0,.5,.4]],{detail:3,end:fan,tissue:2});
    }
  }
  for(let i=0;i<24;i++){
    const v=(i/23)*2-1,q=abs(v);
    const root=[end+4,base+v*29,0,3.1,1.9];
    const x=1002-[78,95,40,20][type]*pow(1-q,1.54)-[26,23,37,9][type]*pow(q,9);
    const y=base+fork*(v*.94+.06*v*v*v)+random()*5;
    const tip=joint(end+65,base+v*54,0,fan,'lobe',0,v);
    const mid=[mix(end,x,.49),mix(root[1],y,.39),0,1.98,1.5];
    blade(fan,[root,mid],{detail:4,tissue:2,end:tip});
    for(const sign of [-1,1]){
      const offset=sign*fork*.017;
      blade(tip,[mid,[mix(end,x,.83),mix(root[1],y,.8)+offset,0,1.3,.8],
        [x+random()*6,y+offset,0,.64,.45]],{detail:3,tissue:2});
    }
  }

  for(const side of [-1,1]){
    const x=neck-6,y=[-56,-32,-73,-38][type],w=[49,32,71,45][type];
    blade(head,[[x-48,49,w*.71,3,4],[x,8,w*.94,9,5],[x,y,w,12,6],
      [x-32,y-34,w*.71,5,5],[x-69,y-47,4,2,2]],{side});
    for(const paired of [true,false]){
      const u=paired?0:[.34,.39,.22,.142][type];
      const px=paired?x:neck+span*u,py=paired?y:curve(lower[type],u)-3;
      const pz=paired?w:17,j=paired?head:axial[station(u)];
      const pivot=joint(px,py,pz*side,j,'paddle',side,paired?1:0);
      if(!paired){
        blade(j,[[px-84,py+22,4,1.5,2],[px-42,py+3,13,5,4],[px,py,pz,5,5]],{side});
        blade(head,[[x-24,y-31,w*.66,3,2],[x+8,(y+py)*.5,w*.42,4.1,2.6],
          [px-62,py+10,9,2.7,2.2],[px,py,pz,3.9,2.7]],{side,end:j});
      }
      // Small radials leading into the fan on the girdle.
      for(const sign of [-1,1]){
        blade(j,[[px-12,py,pz-2,3.9,2.6],[px,py+sign*5,pz,4.7,2.8],
          [px+9,py+sign*6,pz+5,1.4,1]],{side,tissue:2,end:pivot});
      }
      const n=paired?15:8;
      for(let k=0;k<n;k++){
        const r=k/(n-1),length=(paired?132:78)*(.7+.28*sin(PI*r)+random()*.052);
        const ox=px+length*(.72+r*.27),oy=py-length*(.68-r*.84);
        const oz=pz+length*(.23+.45*(1-r));
        blade(pivot,[[px,py+(r-.5)*14,pz,2,1.5],
          [mix(px,ox,.56),mix(py,oy,.63),mix(pz,oz,.74),1.52,1],
          [ox,oy,oz,.43,.42]],{side,detail:3,tissue:2});
      }
    }
  }

  const geometry=shop.finish(),mesh=new SkinnedMesh(geometry,material),root=new Group();
  mesh.name=profile.name;
  mesh.add(...joints);mesh.updateMatrixWorld(true);
  const skeleton=new Skeleton(joints);
  mesh.bind(skeleton);mesh.frustumCulled=false;
  const trail=new Float32Array(count);
  mesh.position.x=-neck;root.add(mesh);
  const pos=new Vector3(),next=new Vector3();
  function pose(phase,power,turn,time){
    pos.set(neck,height(0),0);
    for(let i=0;i<count;i++){
      const t=i/count,b=joints[axial[i]];
      const bend=power*(.044+.55*t*t)*sin(phase-5.4*t)+trail[i];
      b.position.copy(pos);
      b.rotation.set(.028*t*sin(phase-4*t),bend,.043*t*sin(phase*.65-4*t),'YXZ');
      pos.add(next.set(dx,height((i+1)/count)-height(t),0).applyQuaternion(b.quaternion));
    }
    for(const {parent,b,motion,side,t,offset} of links){
      const p=joints[parent];
      b.position.copy(offset).applyQuaternion(p.quaternion).add(p.position);
      b.quaternion.copy(p.quaternion);
      switch(motion){
        case 'jaw':b.rotateZ(.029*sin(time*2.34+type)+.021*sin(phase*.5));break;
        case 'gill':b.rotateY(-side*.063*(.51+.49*sin(time*2.34+type-.76)));break;
        case 'fan':b.rotateX(side*power*.094*sin(phase-2*t));break;
        case 'tail':b.rotateY(.225*power*sin(phase-5.63)+turn*.14);break;
        case 'lobe':b.rotateY(.163*power*sin(phase-6.31-.72*abs(t)));break;
        case 'paddle':
          b.rotateY(side*(.32*sin(phase*.75+type)+.16*turn)*(.4+t*.6));
          b.rotateX(side*.26*cos(phase*.75+type-.4));break;
      }
    }
  }
  return {root,mesh,pose,trail,spacing:dx,neck,tip:joints[fan],dispose(){geometry.dispose();skeleton.dispose();root.removeFromParent();}};
}
