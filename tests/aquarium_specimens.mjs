import assert from 'node:assert/strict';
import {Vector3} from '../static/vendor/three.webgpu.js';
import {specimen} from '../static/aquarium-specimen-rig.js';
import {createSwim,tracks} from '../static/aquarium-swim.js';
import {profiles} from '../static/aquarium-specimen-heads.js';

for(const [i,profile] of profiles.entries()){
  const fish=specimen(i);
  const {geometry,skeleton}=fish.mesh;
  const {position,normal,mineral,skinIndex,skinWeight}=geometry.attributes;
  const spine=skeleton.bones.filter(b=>b.name.includes('_centrum_'));
  const mandible=skeleton.bones.findIndex(b=>b.name.includes('_jaw_'));
  assert.equal(spine.length,profile.count);
  assert.equal(fish.mesh.name,profile.name);
  assert(geometry.index.array.every(index=>index<position.count));
  for(const attr of [position,normal,mineral,skinWeight]){
    assert.equal(attr.count,position.count);
    assert(attr.array.every(Number.isFinite));
  }
  assert(skinIndex.array.every(index=>index<skeleton.bones.length));

  for(let j=0;j<position.count;j++){
    assert(Math.abs(skinWeight.getX(j)+skinWeight.getY(j)-1)<1e-6);
  }
  // The same cranium carries the translucent surface and the linework.
  assert.equal(fish.skullMesh.skeleton,skeleton);
  const cranium=fish.skullMesh.geometry.attributes;
  const anchors=new Set();
  for(let j=0;j<cranium.position.count;j++){
    anchors.add(skeleton.bones[cranium.skinIndex.getX(j)].name.split('_')[1]);
  }
  assert.deepEqual(anchors,new Set(['head','jaw','maxilla','gill']));
  assert.equal(cranium.etching.count,cranium.position.count);
  assert(cranium.etching.array.every(Number.isFinite));
  assert(cranium.normal.array.every(Number.isFinite));
  const axial=[...spine,fish.tip];
  const lengths=spine.map((b,j)=>b.position.distanceTo(axial[j+1].position));
  const base=skeleton.bones[mandible].position.clone();
  const jaw=skeleton.bones[mandible],front=new Vector3(0,base.y,0).sub(base);
  const mouth=()=>front.clone().applyQuaternion(jaw.quaternion).add(jaw.position);
  const before=mouth();
  for(let k=1;k<=64;k++){
    fish.trail.forEach((_,j)=>fish.trail[j]=Math.sin(k/9)*j/profile.count);
    fish.pose(k*.27,.92,fish.trail.at(-1),k/24);
    assert(jaw.position.equals(base),'the jaw stays seated at its hinge');
    assert(Math.abs(mouth().distanceTo(base)-front.length())<1e-6);
    spine.forEach((bone,j)=>{
      assert(Math.abs(bone.position.distanceTo(axial[j+1].position)-lengths[j])<1e-6,
        'turning must preserve the length of every vertebral segment');
    });
    fish.root.updateMatrixWorld(true);
    skeleton.update();
    assert(skeleton.boneMatrices.every(Number.isFinite));
  }
  assert(mouth().distanceTo(before)>.01);
  assert(Math.abs(fish.tip.position.z)>1);
  let disposed=false;
  geometry.addEventListener('dispose',()=>{disposed=true;});
  fish.dispose();assert(disposed);
}

// Exercise an hour of swimming, including glides, turns and nearby taps.
// A single coincident pose is natural. Matching stroke rates would let the
// two tails keep that alignment for the rest of a glide.
const motions=tracks.map((_,i)=>createSwim(i));
const rates=new Float64Array(motions.length);
const ordered=tracks.map((_,i)=>i).sort((a,b)=>tracks[a].stroke-tracks[b].stroke);
let smallestGap=Infinity;
for(let frame=0;frame<3600*60;frame++){
  const dt=1/60;
  for(const [i,fish] of motions.entries()){
    if(frame%1021===0)fish.tap((i+frame%4)%4*.2);
    const previous=fish.phase;
    const turn=1-Math.abs(Math.cos(fish.angle));
    fish.advance(dt,turn,1+turn);
    rates[i]=(fish.phase-previous)/dt;
    assert(Number.isFinite(fish.breathing+fish.power+fish.angle+fish.pitch+fish.bob+fish.roll));
  }
  for(let k=1;k<ordered.length;k++){
    smallestGap=Math.min(smallestGap,rates[ordered[k]]-rates[ordered[k-1]]);
  }
}
assert(smallestGap>.15,'each koi must hold a distinct tail cadence, even during turns');
for(const fish of motions){
  const before=[fish.angle,fish.phase,fish.breathing,fish.bob];
  fish.advance(0,.7,1);
  assert.deepEqual([fish.angle,fish.phase,fish.breathing,fish.bob],before,'paused redraw keeps the same pose');
}
const nearby=createSwim(1),distant=createSwim(1);
nearby.tap(.1);distant.tap(.8);
for(let i=0;i<12;i++){nearby.advance(1/60,.35,1);distant.advance(1/60,.35,1);}
assert(nearby.power>distant.power+.1,'a distant koi does not jump in unison with the nearest one');
console.log('Minimum stroke separation over one simulated hour:',smallestGap.toFixed(3),'rad/s');
