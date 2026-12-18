import assert from 'node:assert/strict';
import {Vector3} from '../static/vendor/three.webgpu.js';
import {specimen} from '../static/aquarium-specimen-rig.js';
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
