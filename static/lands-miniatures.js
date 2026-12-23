/* Small casts for the archive. Each design shares one buffered mesh across
   all compartments. A cast is a catalogue symbol, never a reconstruction. */
import * as T from "./vendor/three.module.js";
import {mergeGeometries} from "./vendor/BufferGeometryUtils.js";

const designs=[
  ["Observatory",/astronom|planet|telescope|spacecraft|orbit|star(s|ship)?\b/i],
  ["Sailboat",/sail|boat|ship\b|marine|ocean|sea\b|yacht/i],
  ["Townhouse",/architect|house|facade|building|home|floor plan|real estate/i],
  ["Fern",/garden|potting|plant|botan|tree|flower|propagation/i],
  ["Camera",/camera|photograph|portrait|lens|shutter|aperture/i],
  ["Film reel",/movie|cinema|video|film|animation|footage/i],
  ["Headphones",/music|podcast|voice|audio|speaker|sound|recording/i],
  ["Robot",/robot|sensor|motor|electronics|arduino/i],
  ["Computer",/computer|software|machine learning|code|programming|python|javascript|server|\bai\b/i],
  ["Travel trunk",/travel|luggage|flight|tourism|itinerary|hotel/i],
  ["Tea kettle",/kitchen|coffee|recipe|baking|food|cook|restaurant|tea\b/i],
  ["Angle lamp",/lamp|light|fixture|pendant/i],
  ["Chair",/chair|stool|seating|furniture|upholstery/i],
  ["Drawer chest",/drawer|storage|cabinet|organize|shelv|dresser/i],
  ["Hand plane",/carpen|wood|lumber|dovetail|tenon|dowel|joinery|timber|plywood|bench/i],
  ["Anvil",/machin|fabricat|metal|tool|weld|forge|steel/i],
  ["Abacus",/budget|pricing|profit|finance|business|quote|tax|account|sales/i],
  ["Clock",/clock|schedule|daily|week|time|calendar|history/i],
  ["Flask",/research|experiment|laboratory|science|study/i],
  ["Locomotive",/train|railway|engine|transport/i],
  ["Envelope",/message|email|letter|mail\b/i],
  ["Folio",/file|folder|document|paper/i],
  ["Globe",/globe|map\b|global|world|geograph/i],
  ["Quill",/poem|writing|author|writer|draft|journal/i],
  ["Books",/book|library|reading|novel/i],
  ["Bust",/person|people|profile|contact/i]
];
export const names=designs.map(([name])=>name);
export function castFor(item){
  if(item.kind==="artifact"&&!item.artifact?.revision)return "Folio";
  const text=[item.title,item.reason,...item.tags||[]].join(" ").replace(/[-_]/g," ");
  const kind={photo:"Camera",video:"Film reel",audio:"Headphones",link:"Globe",message:"Envelope",
    folder:"Drawer chest",asset:"Folio",doc:"Folio",person:"Bust",document:"Books"};
  return designs.find(([,re])=>re.test(text))?.[0]||kind[item.kind]||
    ["Books","Folio","Quill"][Array.from(text).reduce((n,c)=>n+c.codePointAt(0),0)%3];
}

// Bake the component colours and transforms together, so a case of intricate
// objects renders in one draw per selectable object, not one per rivet.
const brass=0xefaf56,ink=0x203139,ivory=0xffe4b8,red=0xba4b2e,teal=0x289082,
  wood=0x88462d,leaf=0x74ac56,blue=0x407ba0;
export function casting(build){
  const pieces=[];
  const shape=(geo,color,x,y,z,w,h,d,rx=0,ry=0,rz=0)=>{
    geo.scale(w,h,d);geo.rotateX(rx);geo.rotateY(ry);geo.rotateZ(rz);geo.translate(x,y,z);
    const n=geo.attributes.position.count,colors=new Float32Array(n*3),c=new T.Color(color);
    for(let i=0;i<n;i++)c.toArray(colors,i*3);
    geo.setAttribute("color",new T.BufferAttribute(colors,3));
    pieces.push(geo);
  };
  const box=(c,...v)=>shape(new T.BoxGeometry(),c,...v);
  const ball=(c,...v)=>shape(new T.SphereGeometry(1,16,10),c,...v);
  const drum=(c,x,y,z,r,h,top=r,rx=0,ry=0,rz=0,scale=[1,1,1])=>shape(new T.CylinderGeometry(top,r,h,20),c,x,y,z,...scale,rx,ry,rz);
  const ring=(c,x,y,z,r,t,rx=0,ry=0,rz=0,scale=[1,1,1])=>shape(new T.TorusGeometry(r,t,8,28),c,x,y,z,...scale,rx,ry,rz);
  build({box,ball,drum,ring});
  return mergeGeometries(pieces);
}
const finish=new T.MeshStandardMaterial({vertexColors:true,metalness:.21,roughness:.47,emissive:0x160e06});
const moulds=new Map();
export function miniature(name){
  if(!moulds.has(name)){
    const geo=casting(tools=>design(name,tools));
    geo.computeBoundingBox();
    const size=geo.boundingBox.getSize(new T.Vector3()),center=geo.boundingBox.getCenter(new T.Vector3());
    geo.translate(-center.x,-geo.boundingBox.min.y,-center.z);
    const scale=1/Math.max(size.x,size.y*1.18,size.z*1.32);
    geo.scale(scale,scale,scale);
    moulds.set(name,geo);
  }
  const mesh=new T.Mesh(moulds.get(name),finish);
  mesh.name=name;mesh.receiveShadow=true;
  return mesh;
}
function design(name,{box:b,ball:s,drum:c,ring:r}){
  const half=Math.PI/2,both=[-1,1];
  const dial=(x,y,z,radius)=>{
    c(brass,x,y,z,radius,.12,radius,half);
    c(ivory,x,y,z+.08,radius*.84,.05,radius*.84,half);
    b(ink,x,y+radius*.25,z+.12,.035,radius*.56,.03);
    b(ink,x+radius*.24,y-radius*.13,z+.12,radius*.55,.037,.03,0,0,-.5);
  };
  switch(name){
    case "Observatory":
      for(const a of [-1,0,1])b(wood,a*.24,.5,a?0:.32,.086,1.1,.09,a?0:-.55,0,a*.49);
      c(brass,0,1,0,.2,.2);
      for(const [x,radius,length,color] of [[0,.19,1.56,brass],[.73,.235,.23,ink],[-.84,.095,.24,ink],[-.55,.21,.08,wood]])
        c(color,x,1.22+x*.42,0,radius,length,radius,0,0,-1.17);
      break;
    case "Sailboat":
      b(wood,0,.17,0,1.7,.3,.55);b(ivory,0,.28,0,1.8,.08,.6);
      c(brass,0,1,0,.04,1.5);
      for(let i=0;i<14;i++)for(const a of both){
        const w=(14-i)*.052;
        b(a>0?ivory:teal,a*(w/2+.065),.43+i*(a>0?.085:.063),0,w,.089,.08);
      }
      b(red,.16,1.68,0,.29,.14,.06);break;
    case "Townhouse":
      b(ivory,0,.72,0,1.41,1.44,.91);
      for(const a of both)b(red,a*.41,1.66,0,1.02,.1,1.1,0,0,-a*.53);
      b(wood,.42,1.81,0,.2,.55,.2);
      for(let i=-1;i<=1;i++)for(const y of [.39,1.04]){
        b(ink,i*.44,y,.48,.25,.39,.06);b(brass,i*.44,y,.52,.025,.39,.02);
        b(brass,i*.44,y,.52,.25,.025,.02);
      }break;
    case "Fern":
      c(red,0,.33,0,.36,.66,.5);c(brass,0,.64,0,.53,.1);
      for(let i=0;i<13;i++){
        const a=i*2.4;
        s(i%2?leaf:teal,.36*Math.cos(a),.99+i*.025,.32*Math.sin(a),.14,.54,.07,.81*Math.sin(a),0,-.84*Math.cos(a));
      }break;
    case "Camera":
      b(ink,0,.5,0,1.63,1,.6);b(ivory,0,.95,0,1.69,.22,.65);
      b(ink,0,1.12,0,.58,.22,.48);c(red,-.59,1.11,0,.13,.12);
      for(const [z,rad,col] of [[.37,.45,brass],[.48,.39,ink],[.58,.29,blue],[.61,.2,ink]])c(col,0,.5,z,rad,.13,rad,half);
      s(ivory,-.09,.61,.69,.045,.045,.02);break;
    case "Film reel":
      for(const z of [-.19,.19])c(brass,0,.87,z,.86,.055,.86,half);
      c(ink,0,.87,0,.78,.35,.78,half);
      for(let i=0;i<6;i++)c(ink,.53*Math.sin(i*1.047),.87+.53*Math.cos(i*1.047),.23,.19,.05,.19,half);
      c(red,0,.87,.25,.15,.12,.15,half);break;
    case "Headphones":
      for(let i=0;i<17;i++){
        const a=(i-8)*.208;
        b(ink,.71*Math.sin(a),.62+.8*Math.cos(a),0,.21,.1,.22,0,0,-a);
      }
      for(const a of both){s(ink,.65*a,.42,0,.24,.43,.36);s(red,.81*a,.42,0,.16,.32,.31);}
      break;
    case "Robot":
      b(teal,0,.76,0,.83,.84,.56);b(ivory,0,1.46,0,1,.47,.65);
      c(brass,0,1.81,0,.032,.29);s(red,0,1.98,0,.1,.1,.1);
      for(const a of both){
        b(ink,a*.25,.22,0,.24,.44,.34);b(red,a*.25,.1,.06,.37,.2,.51);
        b(brass,a*.59,.83,0,.2,.71,.25,0,0,a*.16);s(ink,a*.24,1.47,.33,.11,.11,.06);
      }
      dial(0,.79,.3,.23);break;
    case "Computer":
      b(ivory,0,.79,0,1.5,1.27,.88);b(ink,0,.89,.46,1.3,.89,.08);
      for(let i=0;i<4;i++)b(leaf,-.23+i*.043,1.12-.12*i,.51,.58+i*.077,.04,.02);
      b(ink,0,.1,.19,1.67,.2,1.25);b(ivory,0,.132,.84,1.54,.11,.34);
      b(red,.55,.29,.46,.15,.065,.05);break;
    case "Travel trunk":
      b(wood,0,.55,0,1.74,1.1,.64);r(ink,0,1.11,0,.24,.059);
      for(const a of both){b(brass,a*.58,.55,0,.12,1.12,.67);b(ink,a*.58,.66,.35,.2,.21,.06);}
      b(ivory,-.19,.41,.34,.43,.24,.02,0,0,.33);break;
    case "Tea kettle":
      r(wood,0,1.04,0,.54,.068);s(teal,0,.53,0,.75,.54,.69);
      c(teal,-.75,.72,0,.22,.82,.126,0,0,.73);c(brass,0,1,0,.38,.09);s(ink,0,1.11,0,.1,.11,.1);break;
    case "Angle lamp":
      c(ink,0,.075,0,.54,.15);b(brass,-.25,.61,0,.099,1.18,.11,0,0,.52);
      b(brass,-.13,1.34,0,1.1,.095,.12,0,0,.55);s(ink,-.53,1.07,0,.132,.132,.132);
      c(red,.46,1.42,0,.48,.6,.16,0,0,.56);s(ivory,.63,1.15,0,.2,.2,.2);break;
    case "Chair":
      for(const a of both)for(const z of both)b(wood,a*.5,z<0?.88:.41,z*.42,.1,z<0?1.76:.82,.1);
      b(teal,0,.86,0,1.24,.16,1.04);b(teal,0,1.55,-.45,1.17,.39,.14);break;
    case "Drawer chest":
      b(wood,0,.69,0,1.63,1.38,.84);
      for(let j=0;j<4;j++)for(const a of both){
        const z=j===2&&a>0?.29:.04;
        b(j%2?red:wood,a*.4,.19+j*.33,z,.74,.29,.84);
        b(brass,a*.4,.19+j*.33,z+.45,.24,.086,.09);
      }break;
    case "Hand plane":
      b(ink,0,.08,0,2,.16,.68);b(wood,0,.23,0,1.93,.24,.64);
      b(ivory,0,.6,0,.14,.88,.54,0,0,-.66);r(wood,.58,.59,0,.32,.105);
      c(brass,-.63,.47,0,.13,.33);s(wood,-.63,.69,0,.24,.21,.24);break;
    case "Anvil":
      b(ink,0,.1,0,1.48,.2,.83);b(ink,0,.49,0,.76,.84,.66);b(blue,0,.91,0,1.54,.38,.84);
      c(blue,-1.04,.94,0,.32,.74,.035,0,0,half);b(brass,.94,.94,0,.36,.22,.61);break;
    case "Abacus":
      for(const a of both){b(wood,a*.9,.75,0,.13,1.6,.29);b(wood,0,.75+a*.74,0,1.85,.13,.29);}
      for(let j=0;j<5;j++){
        c(brass,0,.24+j*.255,0,.022,1.72,.022,0,0,half);
        for(let k=0;k<7;k++)s(k<4?red:ivory,k*.166-.74+(k>j?.48:0),.24+j*.255,0,.08,.107,.11);
      }break;
    case "Clock":
      c(wood,0,.86,0,.84,.46,.84,half);dial(0,.86,.27,.78);
      for(const a of both)s(brass,.55*a,1.58,0,.35,.21,.24,0,0,-a*.55);
      b(wood,0,.08,0,1.64,.16,.59);break;
    case "Flask":
      c(teal,0,.59,0,.81,1.18,.25);c(ivory,0,1.44,0,.25,.54);c(red,0,1.78,0,.215,.22);
      for(let i=0;i<4;i++)b(ivory,.12,.21+i*.18,.72-i*.083,.24,.033,.033);break;
    case "Locomotive":
      b(red,0,.4,0,2.34,.16,.91);b(teal,.68,.94,0,.79,1.14,.83);b(ink,.68,1.53,0,.95,.1,1.03);
      c(ink,-.42,.85,0,.42,1.59,.42,0,0,half);c(brass,-.81,1.38,0,.16,.41,.25);
      for(const x of [-.81,0,.81])for(const a of both)c(red,x,.31,.47*a,.31,.12,.31,half);break;
    case "Envelope":
      b(ivory,0,.57,0,1.86,1.14,.1);for(const a of both)b(wood,a*.44,.78,.071,1.16,.029,.021,0,0,a*.61);
      s(red,0,.53,.09,.18,.18,.06);break;
    case "Folio":
      b(wood,0,.6,0,1.69,1.2,.43);b(brass,-.53,1.24,0,.62,.16,.4);
      for(let i=0;i<4;i++)b(ivory,0,.68,i*.072,1.55,1.16-.04*i,.053,0,0,.03*i);
      b(red,0,.49,.34,1.68,.98,.07);b(ivory,0,.59,.39,.81,.27,.018);break;
    case "Globe":
      c(wood,0,.07,0,.56,.14);c(brass,0,.32,0,.085,.52);
      s(blue,0,1.14,0,.71,.71,.71);r(brass,0,1.14,0,.82,.041);
      for(const y of [-.4,0,.4])r(ivory,0,1.14+y,0,Math.sqrt(.505-y*y),.012,half);
      for(let i=0;i<4;i++)r(teal,0,1.14,0,.718,.022,0,i*.785,.36);break;
    case "Quill":
      c(ink,0,.25,0,.51,.5,.34);c(brass,0,.51,0,.27,.12);
      s(ivory,.32,1.31,0,.23,.8,.07,0,0,-.43);b(wood,.31,1.24,.063,.032,1.64,.03,0,0,-.43);break;
    case "Books":
      for(let i=0;i<5;i++){
        const x=(i-2)*.32,h=1.24+.26*Math.cos(i*3);
        b([teal,red,wood,blue,ink][i],x,h/2,0,.31,h,.74);
        for(const y of [.12,h-.14,h-.22])b(brass,x,y,.38,.29,.036,.032);
        b(ivory,x,h*.56,.38,.16,.4,.03);
      }break;
    case "Bust":
      c(wood,0,.12,0,.68,.24);s(ivory,0,.4,0,.78,.31,.4);
      c(ivory,0,.74,0,.23,.6);s(ivory,0,1.24,0,.43,.57,.46);s(ivory,0,1.18,.42,.083,.133,.12);break;
    default:throw new Error("Unknown catalogue model");
  }
}
