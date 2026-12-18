import assert from 'node:assert/strict';
import {createCruiser} from '../static/aquarium-cruise.js';

function simulate(hz){
  const home={x:.23,y:.84,yaw:.09,z:.24,phase:0};
  const actor=createCruiser(()=>.57,{home}),f=actor.fish;
  let last=f.yaw,travel=0,lag=0,power=0,coast=0,ticks=0;
  for(let i=0;i<hz*90;i++){
    if(i===hz*9)actor.follow({x:.7,y:1,z:.14});
    if(i===hz*11)actor.follow(null);
    if(i===hz*27)actor.flick({x:-.2,y:.7,z:.14});
    actor.step(1/hz,pose=>{
      const turn=Math.atan2(Math.sin(pose.yaw-last),Math.cos(pose.yaw-last));
      assert.ok(Math.abs(turn)<=1.26/120,'no snap across a heading wrap');
      assert.ok(Math.abs(pose.x)<1.55&&Math.abs(pose.z+.205)<.83&&Math.abs(pose.y-.84)<.35);
      assert.ok(pose.speed>0&&pose.speed<.55);
      travel+=pose.speed/120;last=pose.yaw;ticks++;
      lag=Math.max(lag,Math.abs(pose.yawLag3));
      if(pose.stroke>.87)power++;
      if(pose.stroke<.37)coast++;
    });
  }
  assert.equal(ticks,90*120);
  assert.ok(travel>14&&lag>.5&&power>100&&coast>100);
  return [f.x,f.y,f.z,f.phase,f.yawLag3,f.bank,f.muscle3];
}
assert.deepEqual(simulate(30),simulate(60),'identical motion at different display cadences');
