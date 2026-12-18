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
