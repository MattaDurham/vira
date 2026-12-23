/* The catalogue lives in the occupied room. All coordinates here are local
   to the doorway, with the counters and shelves facing positive Z. */
import * as T from "./vendor/three.module.js";
import {casting,castFor,miniature,names} from "./lands-miniatures.js";
import {artifactMesh} from "./lands-artifacts.js";
import {release} from "./lands-design.js";
import {sheetItems} from "./lands-exhibits.js";

const bronze=0xbf8547,ebony=0x241c19,honey=0x93532c,oak=0xc5854f,linen=0xdcbf8b,
  black=0x111d1e,green=0x1a5952;
const finish=new T.MeshStandardMaterial({vertexColors:true,roughness:.58,emissive:0x160c06});
const shapes=new Map(),plane=new T.PlaneGeometry();
function solid(parent,id,design,x=0,y=0,z=0){
  if(!shapes.has(id))shapes.set(id,casting(design));
  const o=new T.Mesh(shapes.get(id),finish);o.position.set(x,y,z);parent.add(o);return o;
}
function group(parent,x,y,z,angle=0){
  const g=new T.Group();g.position.set(x,y,z);g.rotation.y=angle;parent.add(g);return g;
}
export function deskPosition(id){
  return id==="workshop"?[-1.32,-2.94]:[-2.72,-2.69];
}

export function shelfPosition(id){
  return id==="workshop"?[2.74,-3.88]:[2.72,-3.13];
}

function computer({box:b,drum:c}){
  b(ebony,0,-.67,-.21,1.38,.06,.63);
  b(black,0,-.57,-.21,.73,.17,.44);
  b(linen,0,0,-.34,1.21,.97,.62);
  b(ebony,0,0,-.021,1.12,.735,.04);
  b(black,0,0,.001,1.04,.67,.024);
  for(let i=0;i<13;i++)b(ebony,-.51+i*.032,-.42,-.02,.015,.051,.03);
  for(const x of [.37,.49])c(bronze,x,-.42,-.015,.043,.053,.043,Math.PI/2);
  for(const a of [-1,1])b(bronze,a*.52,-.825,-.21,.034,.29,.034);
  // A keyboard sloped towards the aisle.
  b(black,0,-.541,.116,1.05,.057,.233,.25);
  for(let j=0;j<4;j++)for(let k=0;k<15;k++)
    b(k===14?bronze:linen,(k-7)*.068,-.483-j*.014,.034+j*.053,.061,.035,.046,.25);
}

function casework({box:b}){
  b(ebony,0,.86,-.204,2.26,1.74,.08);
  for(let i=0;i<5;i++)b(honey,(i-2)*.55,.86,0,.04,1.73,.42);
  for(let j=0;j<=3;j++){
    b(honey,0,.295+j*.475,0,2.27,.053,.436);
    b(bronze,0,.284+j*.475,.222,2.28,.02,.012);
  }
  b(oak,0,1.77,0,2.34,.08,.49);
  for(let i=0;i<4;i++){
    const x=(i-1.5)*.55;
    b(i%2?oak:honey,x,.135,0,.53,.248,.42);
    b(bronze,x,.155,.217,.292,.111,.025);
    b(linen,x,.155,.233,.252,.077,.01);
    b(ebony,x,.077,.243,.212,.03,.066);
  }
}

export function archive(scene,art,operate,reduced){
  const targets=new Map(),dispose=[],sliders=[],custom=[];
  let root,room,queue,selection,age=0;
  function label(parent,x,y,z,w,h,draw){
    const map=art(768,Math.round(768*h/w),draw);
    const mat=new T.MeshBasicMaterial({map});
    dispose.push(map,mat);
    const face=new T.Mesh(plane,mat);face.position.set(x,y,z);face.scale.set(w,h,1);
    parent.add(face);return face;
  }
  function plaque(parent,text,x,y,z,w,h,paper,ink){
    return label(parent,x,y,z,w,h,(c,a,b)=>{
      c.fillStyle=paper;c.fillRect(0,0,a,b);c.fillStyle=ink;
      c.font="bold "+Math.round(b*.59)+"px monospace";c.textAlign="center";c.textBaseline="middle";
      c.fillText(text,a/2,b*.54,a*.91);
    });
  }
  function keys(parent,spot,board,w){
    const pager=board.pager||{},step=spot.sheet?12:1;
    const start=Math.floor(Math.max(0,spot.queue.indexOf(spot.item))/step)*step;
    const previous=start>0||pager.page>0;
    const next=start+step<spot.queue.length||(pager.page+1)*pager.size<pager.total;
    const offset=pager.local&&spot.sheet?pager.page*pager.size:0;
    const total=pager.local&&spot.sheet?pager.total:spot.queue.length;
    const range=(offset+start+1)+(step===1?"":"–"+(offset+Math.min(start+step,spot.queue.length)));
    const rail=group(parent,0,0,0);rail.scale.setScalar(w/2);
    solid(rail,"rail",({box:b})=>{
      b(ebony,0,0,-.052,2.07,.4,.12);
      b(bronze,0,0,.005,2.02,.34,.023);
    });
    const count=spot.queue.length?range+" / "+total:"INDEX";
    const controls=[
      ["previous","< PREV",-.72,.53,previous],["open","OPEN",0,.82,true],["next","NEXT >",.72,.53,next],
      ["library","LIBRARY",-.72,.53,true],["open",count,0,.82,true],["back","BACK",.72,.53,pager.back]
    ];
    controls.forEach(([action,text,x,width,enabled],i)=>{
      const key=group(rail,x,i<3?.079:-.079,.032);
      key.scale.x=width;
      solid(key,"key",({box:b})=>b(black,0,0,0,1,.143,.055));
      const light=enabled&&i===1;
      plaque(key,text,0,0,.029,.973,.13,light?"#efaf5d":"#11221e",light?"#271708":enabled?"#f6deb4":"#53605b");
      targets.set(key,enabled?{name:action==="open"?"Open "+spot.name:text,
        activate:()=>operate(action,spot)}:null);
    });
  }
  function cabinet(x,y,z,angle,items,board,scale=1){
    const shelf=group(root,x,y,z,angle);shelf.scale.setScalar(scale);
    solid(shelf,"case",casework);
    for(let i=0;i<12;i++){
      const item=items[i],j=i%4,k=Math.floor(i/4);
      if(!item&&board.pager?.models)continue;
      const holder=group(shelf,(j-1.5)*.55,.323+(2-k)*.475,0);
      const name=item?castFor(item):names[(room.district*5+i+Math.round(Math.abs(x*11)))%names.length];
      const obj=item?.artifact?.design?artifactMesh(item.artifact.design):miniature(name);
      if(item?.artifact?.design)custom.push(obj);
      obj.scale.setScalar(.438);obj.rotation.y=.24*Math.sin(i*5+x);obj.position.y=.026;
      holder.add(obj);
      solid(holder,"tray",({box:b})=>{
        b(ebony,0,.012,0,.491,.024,.396);
        b(bronze,0,.015,.206,.49,.04,.021);
      });
      if(item){
        const index=board.queue.indexOf(item);
        const num=(board.pager?.local?board.pager.page*board.pager.size:0)+index+1;
        const caption=item.kind==="artifact"&&!item.artifact.revision?"Requested · "+item.title:item.title;
        const title=caption.length>21?caption.slice(0,20)+"…":caption;
        plaque(holder,num+"  "+title,0,.02,.222,.485,.064,"#ead7ad","#302319");
        targets.set(holder,{item,queue:[item],board,name:item.title,object:{name:item.artifact?.name||name,holder:obj}});
        sliders.push({holder,delay:.026*(j+k)});
      }else{
        // A decorative cast has no catalogue number or unrelated save.
        targets.set(holder,{name:"Examine "+name,activate:()=>operate("examine",{name,holder:obj})});
      }
    }
  }
  function update(p,board,jobs){
    const signature=jobs.map(s=>s.queue.indexOf(s.item)).join(",");
    if(room===p&&queue===board?.queue&&signature===selection)return;
    if(root)scene.remove(root);
    custom.splice(0).forEach(release);
    dispose.splice(0).forEach(r=>r.dispose());targets.clear();sliders.length=0;
    room=p;queue=board?.queue;selection=signature;root=null;age=0;
    if(!p||!board)return;
    root=group(scene,p.x,0,p.z,p.side===1?0:Math.PI);
    const shop=p.id==="workshop",studio=p.id==="studio";
    const pager=board.pager||{};
    const [cx,cz]=deskPosition(p.id);
    if(!studio){
      const terminal=group(root,cx,1.61,cz);
      solid(terminal,"computer",computer);
      label(terminal,0,0,.015,1,.63,(c,w,h)=>{
        c.fillStyle="#071e1a";c.fillRect(0,0,w,h);
        c.fillStyle="#a4f5c5";c.font="bold 42px monospace";
        c.fillText("VIRA   /   CATALOGUE",52,82);
        c.fillRect(52,113,w-104,4);
        c.font="bold 65px monospace";c.fillText("> SEARCH _",52,229);
        c.font="36px monospace";c.fillText(pager.title||p.name,52,330,w-104);
        c.fillStyle="#e9b473";c.fillText((queue.length+" on display").toUpperCase(),52,409);
        for(let y=0;y<h;y+=6){c.fillStyle="#06171538";c.fillRect(0,y,w,2);}
      });
      targets.set(terminal,{name:"Search at terminal",activate:()=>operate("terminal",board)});
    }
    const items=sheetItems(queue,board.item);
    const wide=board.print?.[5]>4;
    if(!studio){
      const [x,z]=shelfPosition(p.id);
      const front=group(root,x,0,z);
      solid(front,"stand",({box:b})=>{
        for(const side of [-1,1])b(ebony,side*.87,1.04,0,.08,.24,.37);
        b(honey,0,1.17,0,2.28,.08,.48);
      });
      cabinet(front.position.x,1.21,front.position.z,0,items,board,.92);
      if(p.id==="gallery"||p.id==="archives"||p.collection){
        const rest=queue.filter(i=>!items.includes(i));
        for(const side of [-1,1]){
          const xx=side*(wide?3.67:2.83);
          const rack=group(root,xx,0,-7.56,-side*.25);
          solid(rack,"base",({box:b})=>{
            b(ebony,0,.41,0,2.23,.82,.53);
            for(let j=0;j<3;j++)for(let i=-1;i<=1;i++){
              b(honey,i*.72,.147+j*.262,.267,.69,.239,.07);
              b(bronze,i*.72,.147+j*.262,.325,.23,.063,.082);
            }
          });
          cabinet(xx,.82,-7.56,-side*.25,rest.slice(side<0?0:12,side<0?12:24),board,wide?.88:1);
        }
      }
    }
    // The keys stand proud of the lip so the board never catches their rays.
    const rear=group(root,shop?-1.55:0,shop?.986:1.94-board.print[6]/2-.245,shop?-7.705:-8.22);
    rear.rotation.x=-.28;keys(rear,board,board,shop?1.38:2.5);
    for(const side of [-1,1]){
      const spot=jobs.find(s=>s.id===(shop?(side<0?"bench":"desk"):p.id+(side<0?"-0":"-1")));
      if(!spot)continue;
      const panel=group(root,shop?(side<0?-1.32:2.65):side*2.72,shop?.965:.882,shop?-2.741:-2.414);
      panel.rotation.x=-.66;
      keys(panel,spot,board,1.29);
    }
    root.updateMatrixWorld(true);
  }
  function animate(dt){
    if(reduced||age>.68||!sliders.length)return;
    age+=dt;
    for(const {holder,delay} of sliders){
      const t=T.MathUtils.smoothstep(age,delay,delay+.5);
      holder.position.z=-.185*(1-t)+.081*Math.sin(t*Math.PI);
      holder.scale.setScalar(.72+.28*t);holder.updateMatrixWorld();
    }
  }
  return {targets,update,animate,get root(){return root;}};
}
