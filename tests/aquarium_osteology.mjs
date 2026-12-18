import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from '../static/vendor/GLTFLoader.js';
import {Texture,Vector3} from '../static/vendor/three.webgpu.js';
import {prepareKoi} from '../static/aquarium-conformation.js';
import {createKoiInstance} from '../static/aquarium-fish-instance.js';
import {createXRay} from '../static/aquarium-livery.js';
import {createStudyRandom} from '../static/aquarium-study.js';

const bytes=await readFile('static/aquarium/refined/koi.glb');
const loader=new GLTFLoader().register(()=>({name:'geometry',loadTexture:()=>Promise.resolve(new Texture())}));
const source=(await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'')).scene;
const massProfile=JSON.parse(await readFile('static/aquarium/refined/body-mass.json','utf8'));
prepareKoi(source,massProfile);
const fish=createKoiInstance(source,{background:true,massProfile,scale:.72,random:createStudyRandom(114)});
const skin=fish.asset.getObjectByName('Koi_skin'),p=skin.geometry.attributes.position;
const rings=new Map();
for(let i=0;i<p.count;i++){
  const x=p.getX(i);
  if(x<.18||x>.481)continue;
  const r=rings.get(x)??[-1,1,0];
  rings.set(x,[Math.max(r[0],p.getY(i)),Math.min(r[1],p.getY(i)),Math.max(r[2],Math.abs(p.getZ(i)))]);
}
let height=1,breadth=1;
assert.ok(rings.size>50);
for(const [x,[upper,lower,width]] of [...rings].sort(([x],[y])=>x-y)){
  const h=upper-lower;
  assert.ok(h<=height&&width<=breadth&&h>.11&&(height===1||height-h<.007),'continuous taper at '+x);
  height=h;breadth=width;
}

const fins=[],original=new Map();
fish.asset.traverse(mesh=>{
  if(!mesh.isMesh)return;
  original.set(mesh,[mesh.material,mesh.visible]);
  if(!mesh.name.includes('_membrane'))return;
  const {position,uv}=mesh.geometry.attributes,roots=[];
  for(let i=0;i<uv.count;i++)if(uv.getY(i)===1)roots.push(i);
  roots.sort((a,b)=>uv.getX(a)-uv.getX(b));
  const tip=i=>new Vector3().fromBufferAttribute(position,i);
  assert.ok(tip(roots[0]).distanceTo(tip(roots.at(-1)))>.04,mesh.name+' has a distributed insertion');
  fins.push({mesh,roots,rest:roots.map(tip)});
});
assert.equal(fins.length,7);
const keep=x=>x,look=createXRay(fish.asset,keep,keep);
const rays=fish.asset.getObjectByName('Anatomy_principal_fin_rays');
assert.equal(rays.skeleton,skin.skeleton);


// The solid skull replaces the old lip tubes and the duplicate orbital
// ring. Each moving plate follows exactly one anatomical articulation.
const skull=fish.asset.getObjectByName('Anatomy_cranium');
assert.equal(skull.skeleton,skin.skeleton);
assert.ok(!skull.material.transparent);
for(const name of ['Anatomy_mandibular_ramus','Anatomy_premaxillary_arch','Anatomy_cranial_complex']){
  assert.equal(fish.asset.getObjectByName(name),undefined);
}
const parts=new Map();
const cranium=skull.geometry.attributes;
for(let i=0;i<cranium.position.count;i++){
  const joint=skull.skeleton.bones[cranium.skinIndex.getX(i)].name;
  assert.equal(cranium.skinWeight.getX(i),1);
  if(!parts.has(joint))parts.set(joint,i);
}
assert.deepEqual([...parts.keys()].sort(),['jaw_lower','jaw_upper','operculum_L','operculum_R','spine_00']);
assert.ok(cranium.normal.array.every(Number.isFinite));
const jawOpening=()=>point(skull,parts.get('jaw_lower')).distanceTo(point(skull,parts.get('jaw_upper')));
const openings=[];

// Count distinct tooth crowns from the mesh, independent of vertex order.
const teeth=fish.asset.getObjectByName('Anatomy_pharyngeal_teeth');
assert.equal(teeth.skeleton,skin.skeleton);
const enamel=teeth.geometry.attributes.position,faces=teeth.geometry.index;
const parent=Array.from({length:enamel.count},(_,i)=>i);
const find=i=>parent[i]===i?i:parent[i]=find(parent[i]);
for(let i=0;i<faces.count;i+=3){
  const root=find(faces.getX(i));
  parent[find(faces.getX(i+1))]=root;parent[find(faces.getX(i+2))]=root;
}
const crowns=new Map();
for(let i=0;i<enamel.count;i++){
  const root=find(i),v=new Vector3().fromBufferAttribute(enamel,i);
  assert.ok(v.x>-.46&&v.x<-.365&&v.y<0,'dentition stays in the pharynx');
  if(!crowns.has(root))crowns.set(root,{sum:new Vector3(),count:0,top:-Infinity});
  const crown=crowns.get(root);
  crown.sum.add(v);crown.count++;crown.top=Math.max(crown.top,v.y);
}
for(const side of [-1,1]){
  const half=[...crowns.values()].filter(c=>Math.sign(c.sum.z)===side);
  const rows=[[],[],[]];
  for(const c of half){
    const z=Math.abs(c.sum.z/c.count);
    rows[z<.02?0:z<.036?1:2].push(c);
  }
  assert.deepEqual(rows.map(row=>row.length),[3,1,1]);
  const [front,...back]=rows[0].sort((a,b)=>a.sum.x/a.count-b.sum.x/b.count);
  assert.ok(back.every(c=>c.top>front.top+.004),'lower dome in the medial row');
}

// Bound each bone by the nearest section of the exported skin in bind
// space. Include articulated face patches missing from the main envelope.
// This tests protrusion beyond the outer profile, not soft-tissue clearance.
const sections=new Map();
function nearest(x){
  let distance=Infinity,points;
  for(const [station,row] of sections){
    if(Math.abs(x-station)>=distance)continue;
    distance=Math.abs(x-station);points=row;
  }
  return points;
}
for(let i=0;i<p.count;i++){
  const x=p.getX(i);
  if(!sections.has(x))sections.set(x,[]);
  sections.get(x).push([p.getY(i),Math.abs(p.getZ(i))]);
}
fish.asset.traverse(mesh=>{
  if(!/^(Opercular_plate.*_1|Orbital_dermal_annulus|Rostral_lip_attachment)/.test(mesh.name))return;
  const a=mesh.geometry.attributes.position;
  for(let i=0;i<a.count;i++)nearest(a.getX(i)).push([a.getY(i),Math.abs(a.getZ(i))]);
});
fish.asset.traverse(mesh=>{
  if(mesh===rays||!mesh.name.startsWith('Anatomy_'))return;
  const a=mesh.geometry.attributes.position;
  for(let i=0;i<a.count;i++){
    const x=a.getX(i),y=a.getY(i),z=Math.abs(a.getZ(i));
    const inside=nearest(x).some(([h,w])=>Math.hypot(Math.max(0,y>0?y-h:h-y),Math.max(0,z-w))<=.003);
    assert.ok(inside,mesh.name+' outside skin at '+x);
  }
});

const point=(mesh,i)=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld);
const center=i=>point(rays,i).lerp(point(rays,i+3),.5);
look.set(true);
fish.asset.traverse(mesh=>{
  if(!mesh.isMesh)return;
  assert.equal(mesh.visible,mesh.name.startsWith('Anatomy_'),mesh.name);
  if(mesh.visible)assert.ok(!mesh.material.wireframe);
});
fish.setInspection(true);
for(let frame=0;frame<55;frame++){
  fish.step(1/60);look.update();
  if(frame%9)continue;
  fish.asset.updateMatrixWorld(true);
  openings.push(jawOpening());
  const a=rays.geometry.attributes;
  assert.ok(a.position.array.every(Number.isFinite)&&a.normal.array.every(Number.isFinite));
  let i=0;
  for(const {mesh,roots,rest} of fins){
    const {position,uv}=mesh.geometry.attributes;
    const steps=uv.count/roots.length-1,split=Math.round(steps*.625);
    for(let j=1;j<roots.length;j+=2){
      const root=roots[j];
      assert.ok(rest[j].distanceTo(new Vector3().fromBufferAttribute(position,root))<1e-5,'pinned '+mesh.name);
      assert.ok(point(mesh,root).distanceTo(center(i))<1e-6,'shared socket '+mesh.name);
      const simple=j===1||mesh.name.startsWith('Caudal')&&j===roots.length-2;
      const tip=Array.from({length:uv.count},(_,k)=>k).find(k=>uv.getX(k)===uv.getX(root)&&uv.getY(k)===0);
      if(simple)assert.ok(point(mesh,tip).distanceTo(center(i+6*steps))<1e-6,'shared moving ray '+mesh.name);
      i+=6*(simple?steps+1:split+1+2*(steps-split+1));
    }
  }
  assert.equal(i,a.position.count);
}
assert.ok(Math.max(...openings)-Math.min(...openings)>.0001,'mouth opens on the moving skull');
const pose=fish.joints.map(j=>j.quaternion.toArray());
fish.setInspection(false);look.set(false);
assert.deepEqual(fish.joints.map(j=>j.quaternion.toArray()),pose);
for(const [mesh,[material,visible]] of original){
  assert.equal(mesh.material,material);assert.equal(mesh.visible,visible);
}
assert.ok(!rays.visible);
fish.dispose();
