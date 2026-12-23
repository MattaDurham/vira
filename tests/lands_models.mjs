import assert from "node:assert/strict";
import {study, parts, model} from "../static/lands-models.js";
const titles=["Dovetail joint","half-lap joint","kerf bending","flitch beam","window trim","folding workbench",
  "mortise and tenon","dowel joint","miter joint","dado joint","cabinet shims","notched baseboard"];
const seen=new Set();
for (const title of titles) {
  const st=study({title});
  assert(st,title);
  seen.add(st[1]);
  const {g,move}=model(st,parts());
  const pose=t=>{
    move(t);
    g.updateMatrixWorld();
    const values=[];
    g.traverse(o=>{if(o.isMesh) values.push(...o.matrixWorld.elements);});
    assert(values.length>16 && values.every(Number.isFinite),title);
    return values;
  };
  assert.notDeepEqual(pose(0),pose(1),title);
}
assert.equal(seen.size,titles.length);
assert.equal(study({title:"Workshop prices"}),undefined);

import {places,clear,roomAt,routeBetween,direct,lookControls} from "../static/lands-map.js";
import {build,release} from "../static/lands-design.js";
import {Box3,Vector3} from "../static/vendor/three.module.js";
const origin=[-6,5.9];
assert.equal(new Set(places.map(p=>p.id)).size,29);
for(const dest of places){
  const entrance=dest.point(0,-1.53);
  assert.equal(roomAt(...entrance),dest);
  const route=routeBetween(origin,entrance);
  assert(route.length,dest.name);
  let previous=origin;
  for(const p of route){
    assert(direct(previous,p),dest.name);
    previous=p;
  }
  assert.deepEqual(previous,entrance);
  if(dest.id!=="workshop"){
    for(const local of [[-2.285,-1.54],[2.285,-1.54],[0,-5.86]]){
      const eye=dest.point(...local);
      assert(routeBetween(entrance,eye).length,dest.name+" visit");
      assert(routeBetween(eye,origin).length,dest.name+" return");
    }
    assert(!clear(...dest.point(3,-3.87)),dest.name+" table");
  }
}
assert(!clear(NaN,1));assert(!clear(0,-12));
assert(!routeBetween(origin,[1,200]).length);
const sample=build([{material:"oak",dimensions:[800,30,300],center:[420,40,0],rotation:[0,90,0]}]);
const bounds=new Box3().setFromObject(sample);
assert(bounds.getCenter(new Vector3()).length()<.001);
assert(Math.abs(bounds.getSize(new Vector3()).length()-1)<.001);
release(sample);

import {circuit} from "../static/lands-life.js";
import {taxiPath,roadClear,liftZ,elevation,upstairs} from "../static/lands-transit.js";
for(const street of [-36,0,36]){
  for(const dest of places){
    const route=taxiPath({x:-18,z:street-4},dest);
    for(let i=1;i<route.length;i++){
      const [a,b]=route[i-1],[c,d]=route[i];
      for(let j=0;j<=100;j++){
        assert(roadClear(a+(c-a)*j/100,b+(d-b)*j/100),dest.id);
      }
    }
    assert.deepEqual(route.at(-1),[dest.x,dest.street+4.5]);
  }
}
const line=circuit(-27.2,.2);
assert(line.getPointAt(0).distanceTo(line.getPointAt(1))<.01);
for(let i=0;i<200;i++){
  const p=line.getPointAt(i/200);
  assert(!roomAt(p.x,p.z));
}
for(let x=-32;x<=32;x+=.1){
  for(const level of [0,2])assert(upstairs(x,liftZ,level));
  assert(Math.abs(elevation(x,2)-elevation(x+.1,2))<.05);
}

// A tool opens a repeatable group from this page, never a nearby result.
// Covers can represent several posts without turning text into visual evidence.
import {collections,wallGroups,connection,counter,sheetItems,sheetLayout,tileAt} from "../static/lands-exhibits.js";
const saw={title:"Choosing a track saw",tags:["cut lists"],thumb:"cover"};
const second={title:"Accuracy tips",match:"A saw guide for narrow stock",tags:["cut lists"]};
const joint={title:"Mortise and tenon",images:[{matched:false,caption:"A saw on a bench"}]};
const press={title:"Setup",reason:"drill press"};
const pricing={title:"Pricing a contract",lane:"speech",match:"Allow for travel time."};
const saves=[second,press,saw,joint,pricing];
const groups=collections(saves);
assert.deepEqual(groups.forProp("handsaw_wood").queue,[second,saw]);
assert.deepEqual(groups.forProp("drill_press_01").queue,[press]);
assert.equal(groups.forProp("wooden_ladder"),undefined);
assert.equal(collections([pricing]).forProp("handsaw_wood"),undefined);
const wall=wallGroups(saves,groups.distinct);
assert.equal(wall.find(g=>g.queue.includes(saw)).item,saw);
assert.deepEqual(wall.find(g=>g.method).queue,[joint]);
assert.equal(connection({item:joint,queue:[joint]},{item:saw,queue:[saw]}),undefined);
assert.deepEqual(connection({item:saw,queue:[saw]},{item:second,queue:[second]}).queue,[saw,second]);
assert.equal(counter(pricing,"office"),"office-0");
assert.equal(counter(joint,"workshop"),"bench");
assert.equal(counter(press,"machine"),"machine-0");
const posts=Array.from({length:36},(_,i)=>({title:"Save "+i}));
for(const n of [1,2,5,10,12,13,24,36]){
  const queue=posts.slice(0,n);
  for(const [i,post] of queue.entries()){
    const sheet=sheetItems(queue,post);
    const {cols,rows}=sheetLayout(sheet.length);
    assert(sheet.length<=12);
    const index=i%12;
    assert.equal(tileAt(sheet,{x:(index%cols+.5)/cols,y:1-(Math.floor(index/cols)+.5)/rows}),post);
    assert.equal(tileAt(sheet,{x:0,y:.5}),undefined);
  }
}

// A more specific model replaces a general cast only where it matches.
import {artifactMesh,matchModel} from "../static/lands-artifacts.js";
import {miniature,names,castFor} from "../static/lands-miniatures.js";
import {archive} from "../static/lands-archive.js";
import {Scene,Texture,Raycaster} from "../static/vendor/three.module.js";
const broad={term:"joinery",revision:2,key:"n:shop"};
const specific={term:"dovetail",parent:"joinery",revision:1};
const child={term:"sliding dovetail",parent:"dovetail",revision:1};
const models=[broad,specific,child,{term:"joinery",revision:0}];
assert.equal(matchModel({title:"Dovetail jig",tags:["joinery"],key:"n:shop"},models),specific);
assert.equal(matchModel({title:"Sliding dovetail",tags:["joinery"]},models),child);
assert.equal(matchModel({title:"Joinery methods"},models),broad);
assert.equal(matchModel({title:"Other"},models),undefined);
assert.equal(castFor({kind:"artifact",artifact:{revision:0},title:"Train"}),"Folio");
const design={parts:["box","sphere","cylinder","ring","cone"].map((shape,i)=>({
  shape,center:[i,1,0],size:[1,2,.5],color:"#CFA023",rotation:[12,0,15]
}))};
const geometries=[artifactMesh(design),artifactMesh({study:"Dovetail joint"}),...names.map(miniature)];
for(const g of geometries){
  const box=new Box3().setFromObject(g,true);
  assert(Math.abs(box.min.y)<.0001,g.name);
  const v=box.getSize(new Vector3());
  assert(v.x>0&&v.y>0&&v.z>0&&v.x<1.001&&v.y<.851&&v.z<.761,g.name);
}
const room=places.find(r=>r.id==="gallery"),testScene=new Scene(),actions=[];
const cases=archive(testScene,()=>new Texture(),action=>actions.push(action),true);
const board={place:"gallery",sheet:true,print:[0,0,0,0,0,2.78,1.71],name:"Catalogue",
  queue:posts,item:posts[0],pager:{page:0,size:36,total:85,local:true}};
cases.update(room,board,[board]);
assert.equal(new Set([...cases.targets.values()].filter(x=>x?.item).map(x=>x.item)).size,36);
function pressKey(name){
  const [key,action]=[...cases.targets].find(([,a])=>a?.name===name);
  const pos=key.getWorldPosition(new Vector3());
  const direction=key.getWorldDirection(new Vector3());
  const ray=new Raycaster(pos.clone().addScaledVector(direction,.65),direction.negate());
  let obj=ray.intersectObject(cases.root,true)[0]?.object;
  while(obj&&!cases.targets.has(obj))obj=obj.parent;
  assert.equal(cases.targets.get(obj),action);
  action.activate();
}
assert(![...cases.targets.values()].some(a=>a?.name==="< PREV"));
pressKey("NEXT >");pressKey("Open Catalogue");pressKey("LIBRARY");pressKey("Search at terminal");
board.item=posts[12];
cases.update(room,board,[board]);
pressKey("< PREV");
assert.deepEqual(actions,["next","open","library","terminal","previous"]);
cases.update(null,null,[]);
assert.equal(cases.targets.size,0);
assert.equal(testScene.children.length,0);

// View shelf goes straight to the requested tray, even on a later page.
import {artifacts} from "../static/lands-artifacts.js";
const catalogue=Array.from({length:119},(_,i)=>({id:String(i),revision:1,name:"Piece "+i,term:"piece",parent:""}));
const store=artifacts({api:async path=>path.endsWith("/models")?catalogue:
  {...catalogue[Number(path.split("/").at(-1))],design}});
const finalPage=await store.page("",0,"118");
assert.equal(finalPage.page,3);
assert.equal(finalPage.items.at(-1).artifact.design,design);
for(const dest of places){
  if(dest.id==="studio")continue;
  assert(clear(...dest.point(...(dest.id==="workshop"?[2.74,-1.58]:[2.72,-.98]))));
}

// Each camera axis can be reversed independently and survives reopening.
const prefs=new Map();
const browser={localStorage:{getItem:key=>prefs.get(key),setItem:(key,value)=>prefs.set(key,value)}};
const look=lookControls(browser);
for(const [h,v] of [[false,false],[true,false],[true,true],[false,true],[false,false]]){
  look.set("horizontal",h);
  look.set("vertical",v);
  for(const control of [look,lookControls(browser)]){
    assert.equal(control.yaw(12),h?12:-12);
    assert.equal(control.pitch(-9),v?-9:9);
  }
}
const temporary=lookControls({});
assert.equal(temporary.yaw(5),-5);
temporary.set("horizontal",true);
assert.equal(temporary.yaw(5),5);

// A newer frontend can meet the previous server until it restarts. Keep the
// index usable without treating a missing folder as a request for all saves.
import {loadPage,loadError} from "../static/lands-library.js";
const library={place:"gallery",shelf:"library",title:"Library",page:0,q:"",kind:"all",near:""};
const missing=new Error(JSON.stringify({detail:"Not Found"}));
const unavailable=new Error(JSON.stringify({detail:"Collection unavailable. Check the connected source or index."}));
const requests=[];
const oldServer={api:async url=>{
  const {pathname,searchParams}=new URL(url,"http://localhost");
  requests.push(pathname);
  if(pathname==="/api/lands/library")throw missing;
  assert.equal(pathname,"/api/lands");
  return {items:[{title:"Indexed save"}],warnings:["One source offline"],page:Number(searchParams.get("page"))};
}};
const entrance={...library};
const fallback=await loadPage(entrance,oldServer);
assert.deepEqual(requests,["/api/lands/library","/api/lands"]);
assert.equal(fallback.items[0].title,"Indexed save");
assert.match(fallback.warnings[0],/indexed saves only/i);
assert.equal(fallback.warnings[1],"One source offline");
const more=await loadPage({...entrance,page:1},oldServer);
assert.equal(more.page,1);
assert.deepEqual(more.warnings,fallback.warnings);
const folder={...library,shelf:"files",source:"primary",folder:"wiki",title:"Wiki"};
await assert.rejects(loadPage(folder,oldServer),missing);
await assert.rejects(loadPage({...library,q:"oak"},oldServer),missing);
assert.deepEqual(requests.slice(3),["/api/lands/library","/api/lands/library"]);
let attempts=0;
await assert.rejects(loadPage({...library},{api:async()=>{attempts++;throw unavailable;}}),unavailable);
assert.equal(attempts,1);
assert.match(loadError(unavailable,folder),/Wiki/);
assert.match(loadError(missing,{shelf:"models"}),/Restart Vira/);
assert.match(loadError(new Error("no CPU slot"),folder),/busy/);
