import assert from "node:assert/strict";
import {study, parts, model} from "../static/lands-models.js";
const titles=["half-lap joint","kerf bending","flitch beam","window trim","folding workbench",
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

import {places,clear,roomAt,routeBetween,direct} from "../static/lands-map.js";
import {build,release} from "../static/lands-design.js";
import {Box3,Vector3} from "../static/vendor/three.module.js";
const origin=[-6,5.9];
assert.equal(new Set(places.map(p=>p.id)).size,18);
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
