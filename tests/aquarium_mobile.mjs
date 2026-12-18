import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {swimmer,drawKoi} from '../static/aquarium-mobile-rig.js';
import {profiles} from '../static/aquarium-swim.js';

// Include transitive imports in the budget. A shared helper must not pull
// the desktop Three renderer into the mobile document.
const assets=new Set();
function include(file){
  if(assets.has(file.href))return 0;
  assets.add(file.href);
  let size=statSync(file).size;
  if(file.pathname.endsWith('.js')||file.pathname.endsWith('.html')){
    const code=readFileSync(file,'utf-8');
    for(const [,path] of code.matchAll(/(?:from |src=)['"]([^'"]+)['"]/g)){
      size+=include(new URL(path,file));
    }
  }
  return size;
}
const bytes=include(new URL('../static/aquarium-mobile.html',import.meta.url));
assert(bytes<512*1024,'keep the entire phone view under 512 KiB');
assert([...assets].some(path=>path.endsWith('mobile-heads.webp')));

function finite(...args){assert(args.every(Number.isFinite));}
const pen={moveTo:finite,lineTo:finite,quadraticCurveTo:finite,beginPath(){},stroke(){}};
const school=profiles.map((_,i)=>swimmer(i));
const sizes=[[402,874],[874,402],[375,667],[667,375],[320,568],[844,320]];
for(let n=0;n<3600;n++){
  const [w,h]=sizes[Math.floor(n/300)%sizes.length];
  for(const fish of school){
    const {motion,joints,profile}=fish;
    const phase=motion.phase,angle=motion.angle;
    const redraw=n%300===0;
    fish.advance(redraw?0:.05,w,h);
    if(redraw){
      assert.equal(motion.angle,angle,'rotation preserves the cruise');
      assert.equal(motion.phase,phase,'rotation preserves the tail beat');
    }else{
      assert(motion.phase>phase&&motion.angle>angle);
    }
    assert(fish.x>0&&fish.x<w&&fish.y>0&&fish.y<h);
    assert(fish.hit(fish.x,fish.y));
    assert(!fish.hit(-w,-h));
    assert.equal(joints.length,profile.count+1);
    const spacing=(profile.end-profile.neck)/profile.count;
    for(let i=1;i<joints.length;i++){
      const a=joints[i-1],b=joints[i];
      const length=Math.hypot(b.x-a.x,spacing*a.s);
      assert(Math.abs(length-spacing)<1e-6,'the turning spine stays connected');
    }
    if(n%23===0)drawKoi(pen,fish,()=>{},null,(n%101)/100,.8);
  }
}
