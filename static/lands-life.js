/* The raincoats and transit shells are lofted from measured sections.
   Every joint has its own pivot. No camera-facing pedestrians. */
import * as T from "./vendor/three.module.js";
import {mergeGeometries} from "./vendor/BufferGeometryUtils.js";
import {streets} from "./lands-map.js";

const pi=Math.PI, V=T.Vector3;
function loft(rows,fold=0){
  const xyz=[],index=[],segments=28;
  rows.forEach(([y,w,d,z=0],j)=>{
    for(let i=0;i<segments;i++){
      const a=i*2*pi/segments;
      const ripple=1+fold*(Math.sin(9*a+y*.7)+.34*Math.sin(13*a+y*7));
      xyz.push(Math.sin(a)*w*ripple,y,z+Math.cos(a)*d*ripple);
      const k=j*segments+i,l=j*segments+(i+1)%segments;
      if(j)index.push(k-segments,l-segments,l,l,k,k-segments);
    }
  });
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(xyz,3));g.setIndex(index);g.computeVertexNormals();
  return g;
}
const cloth=new T.MeshStandardMaterial({vertexColors:true,roughness:.52,metalness:.09,side:T.DoubleSide});
const paint=new T.MeshStandardMaterial({vertexColors:true,roughness:.22,metalness:.54,side:T.DoubleSide});
const neon=new T.MeshBasicMaterial({vertexColors:true});
function group(parent,x=0,y=0,z=0){
  const obj=new T.Group();parent.add(obj);obj.position.set(x,y,z);return obj;
}
function batch(parent,material=cloth){
  const shapes=[];
  const add=(g,c,x=0,y=0,z=0,rx=0,ry=0,rz=0)=>{
    g.rotateX(rx);g.rotateY(ry);g.rotateZ(rz);g.translate(x,y,z);
    const color=new T.Color(c);if(material===neon)color.multiplyScalar(4);
    const colors=new Float32Array(3*g.attributes.position.count);
    for(let i=0;i<colors.length;i+=3)color.toArray(colors,i);
    g.deleteAttribute("uv");
    g.setAttribute("color",new T.BufferAttribute(colors,3));
    shapes.push(g);
  };
  const box=(c,x,y,z,w,h,d,...r)=>add(new T.BoxGeometry(w,h,d),c,x,y,z,...r);
  const round=(c,x,y,z,w,h,d,...r)=>add(new T.SphereGeometry(1,16,12).scale(w,h,d),c,x,y,z,...r);
  function finish(){
    const mesh=new T.Mesh(mergeGeometries(shapes),material);parent.add(mesh);
    shapes.forEach(g=>g.dispose());return mesh;
  }
  return {add,box,round,finish};
}
function commuter(scene,i){
  const root=group(scene),body=group(root),coat=batch(body);
  const jacket=[0x3a4951,0xb86224,0x293031,0x48232c,0x223b47,0x828074][i%6],boots=0x19191c;
  root.scale.setScalar(.93+.045*(i%4));
  coat.add(loft([[.62,.26,.19,-.035],[.645,.26,.19,-.035],[.78,.23,.171,-.013],[.95,.208,.158],
    [1.04,.197,.142],[1.12,.184,.152],[1.28,.213,.162,.019],[1.36,.239,.154,.025],
    [1.42,.206,.14,.025],[1.47,.106,.099,.022]],.036),jacket);
  coat.add(loft([[1.34,.186,.17],[1.45,.152,.158,.03],[1.61,.145,.154,.042],
    [1.73,.125,.133,.045],[1.776,.072,.09,.031],[1.79,.005,.01,.014]],.021),jacket);
  coat.round(boots,0,1.595,.147,.108,.139,.085,-.16);
  coat.round(0x313f49,0,1.626,.195,.099,.057,.046,-.07);
  coat.box(0xa38f61,0,1.028,.164,.013,.681,.008,.053);
  coat.box(0x151d24,0,1.229,-.156,.312,.401,.174,-.025);
  coat.box(0x33363d,0,1.31,-.254,.284,.14,.044);
  coat.box(0xc29351,0,1.265,-.281,.135,.017,.012);
  for(const s of [-1,1]){
    coat.box(boots,.143*s,1.301,.14,.044,.317,.021,0,0,-s*.119);
    coat.box(0xd0bfa0,.144*s,1.271,.155,.039,.038,.005);
  }
  coat.finish();
  const joints=[];
  for(const s of [-1,1]){
    const hip=group(root,s*.093,.901,0),knee=group(hip,0,-.407,0),shoulder=group(body,s*.222,1.357,.007);
    const leg=batch(hip),shin=batch(knee),arm=batch(shoulder);
    leg.add(loft([[-.445,.066,.083],[-.38,.072,.082],[-.23,.083,.089],[0,.094,.104]],.041),0x242a31);
    shin.add(loft([[-.398,.057,.063],[-.28,.069,.073],[-.125,.074,.081],[-.02,.068,.072],[.041,.064,.079]],.061),0x222936);
    shin.round(boots,0,-.425,.047,.074,.065,.144);
    shin.round(0x11171b,0,-.468,.051,.074,.026,.145);
    arm.add(loft([[-.56,.052,.052,.136],[-.45,.065,.071,.079],[-.32,.075,.073,.014],
      [-.27,.076,.078,-.017],[-.041,.078,.092],[.041,.069,.064],[.058,.01,.01]],.044),jacket);
    arm.round(boots,0,-.602,.172,.047,.081,.055,-.51);
    arm.box(0xbbae8a,0,-.418,.07,.138,.011,.132,-.27);
    leg.finish();shin.finish();arm.finish();joints.push({s,hip,knee,shoulder});
  }
  const shade=group(body,.21,0,.38),umbrella=batch(shade);
  umbrella.add(loft([[1.829,.617,.617],[1.87,.582,.582],[1.971,.397,.397],[2.02,.152,.152],[2.05,.009,.009]],.017),
    i%3?0x18222b:0x633027);
  umbrella.add(new T.CylinderGeometry(.009,.009,1.2,8),0x716456,0,1.464,0);
  for(let k=0;k<8;k++){
    const a=k*pi/4;
    umbrella.box(0x5f625e,.302*Math.sin(a),1.933,.302*Math.cos(a),.011,.011,.65,.31,a);
  }
  umbrella.finish();
  return (t,pos,rain)=>{
    const rate=.93+.11*(i%4);
    const phase=(t*rate+i*7.17)%98,s=phase<49?1:-1;
    const x=24.5-Math.abs(phase-49),z=streets[i%3]+(i%2?6.88:2.16);
    const d=Math.hypot(pos.x-x,pos.z-z);
    root.visible=d<30&&pos.y<12&&pos.y>0;
    if(!root.visible)return;
    const step=(t*rate+i)*4.97;
    root.position.set(x,-.106,z+(z%9>4?-1:1)*.36*Math.max(0,1-d/2));
    root.rotation.y=s*pi/2;
    body.position.y=.018*Math.cos(step*2);body.rotation.y=.075*Math.cos(step);
    shade.visible=rain&&i%3!==2;
    for(const {hip,knee,shoulder,s} of joints){
      const swing=s*Math.sin(step);
      hip.rotation.x=.365*swing-.075;
      knee.rotation.x=.12+.54*Math.max(0,-s*Math.cos(step));
      shoulder.rotation.x=s===1&&shade.visible?-.41:-.283*swing;
    }
  };
}

// Electric shuttles run on continuous loops through both service roads.
export function circuit(z1,z2){
  const points=[];
  for(const [x,z,a] of [[26,z1,-pi/2],[26,z2,0],[-26,z2,pi/2],[-26,z1,pi]]){
    for(let k=0;k<=6;k++){
      const angle=a+k*pi/12;
      points.push(new V(x+4.3*Math.cos(angle),2.99,z+4.3*Math.sin(angle)));
    }
  }
  const curve=new T.CatmullRomCurve3(points,true,"centripetal");
  curve.arcLengthDivisions=800;
  return curve;
}
function shuttle(scene,i){
  const g=group(scene),shell=batch(g,paint),lamps=batch(g,neon);
  const color=[0x945137,0x576c76,0x485363,0x272a30][i%4];
  shell.add(loft([[-.51,.51,1.42],[-.38,.83,1.66],[-.241,.911,1.91],[.067,.936,1.91],
    [.168,.87,1.73],[.39,.79,1.27,-.11],[.472,.618,1.04,-.1],[.48,0,0]],0),color);
  shell.add(loft([[.062,.942,1.944],[.133,.92,1.888],[.392,.804,1.29,-.11],[.446,.69,1.156,-.11]]),0x15252e);
  for(const s of [-1,1]){
    shell.box(0x101417,.868*s,-.206,.034,.151,.124,2.03);
    lamps.box(i%2?0x4cd9eb:0xffc790,.953*s,-.179,.023,.011,.021,1.52);
    for(const k of [-1,1]){
      shell.round(0x222c31,s*.699,-.325,k*1.17,.261,.238,.591);
      shell.add(new T.CylinderGeometry(.203,.243,.086,24),0x161b24,s*.713,-.521,k*1.18);
      lamps.add(new T.TorusGeometry(.184,.018,8,32),0x5eacdc,s*.713,-.565,k*1.18,pi/2);
      shell.box(0x182126,.742*s,-.26,k*1.13,.24,.074,.58);
    }
    for(let k=0;k<6;k++)shell.box(0x17242a,.838*s,-.034,-.627+k*.105,.113,.09,.044,.38);
    lamps.box(0xb1eaff,.32*s,-.082,1.809,.484,.074,.063,0,s*.67);
    lamps.box(0xff3421,.319*s,-.071,-1.809,.519,.059,.072,0,-s*.67);
  }
  shell.round(0x10151a,0,-.19,1.831,.46,.078,.145);
  shell.finish();lamps.finish();
  return g;
}
export function life(scene){
  const people=Array.from({length:15},(_,i)=>commuter(scene,i));
  const loops=[circuit(-27.2,.2),circuit(8.8,36.2)];
  const vehicles=Array.from({length:4},(_,i)=>shuttle(scene,i));
  let nearest=Infinity;
  const source=new V();
  function update(t,pos,rain){
    nearest=Infinity;
    for(const step of people)step(t,pos,rain);
    for(const [i,g] of vehicles.entries()){
      const loop=loops[i%2],u=(t*.036+.25*i+.16)%1;
      loop.getPointAt(u,g.position);
      const d=pos.distanceTo(g.position);
      g.visible=d<48&&d>1.52;
      if(!g.visible)continue;
      const tangent=loop.getTangentAt(u);
      g.rotation.y=Math.atan2(tangent.x,tangent.z);
      if(d<nearest){nearest=d;source.copy(g.position);}
    }
  }
  return {update,source};
}