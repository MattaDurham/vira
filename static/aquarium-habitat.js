/* Riverbed, blue water and midnight backdrops with refracted light and rising bubbles. */
import * as THREE from './vendor/three.webgpu.js';
import {createStudyRandom} from './aquarium-study.js?v=90';
import {normalView,screenUV,screenSize,cameraPosition,texture,mix,vec2,vec3,vec4,uniform,min,exp,smoothstep} from './vendor/three.tsl.js';

// A distant river plate with a moving refractive layer, or open water.
// The near volume, particles, illumination and fish stay in world space.
export function createHabitat(map,waves){
  const river=uniform(1),ink=uniform(0),scatter=uniform(.36),wire=uniform(0);
  const material=new THREE.MeshBasicNodeMaterial();
  const aspect=screenSize.x.div(screenSize.y).div(map.image.width/map.image.height);
  const crop=min(vec2(aspect,aspect.reciprocal()),vec2(1));
  const drift=cameraPosition.xy.sub(vec2(0,1.22)).mul(vec2(-.031,.044));
  const p=screenUV.sub(.5).mul(crop).mul(.953).add(.5).add(drift);
  const current=waves.sample(p.mul(vec2(2.8,1.7))).rg.sub(.5);
  const uv=p.add(current.mul(.006));
  const bottom=texture(map,vec2(uv.x,uv.y.oneMinus())).rgb;
  const surface=smoothstep(.5,1,uv.y);
  const blue=mix(vec3(.0007,.005,.024),vec3(.017,.197,.32),uv.y.oneMinus().pow(2));
  const pool=exp(p.sub(vec2(.42,.3)).length().mul(-3));
  const night=vec3(.00065,.0013,.005).add(vec3(.002,.025,.052).mul(pool));
  // The glancing angle compresses surface ripples toward the horizon.
  const distance=p.y.add(.16).reciprocal();
  const sheet=waves.sample(vec2(p.x.sub(.5).mul(distance),distance.mul(.56)));
  const caustic=sheet.b.mul(.36).add(sheet.r.mul(.6)).pow(3);
  const ceiling=vec3(.32,.83,1).mul(caustic).mul(smoothstep(0,.27,p.y).oneMinus());
  const bank=bottom.mul(current.x.mul(surface).mul(.48).add(.83));
  const day=mix(blue.add(ceiling),bank,river).mul(wire.mul(.57).oneMinus());
  material.fragmentNode=vec4(mix(day,night.add(ceiling.mul(.18)),ink),1);
  return {material,scatter,wire,
    configure(habitat,inspection){
      const name=habitat&&habitat!=='auto'?habitat:inspection?'midnight':'river';
      river.value=+(name==='river');ink.value=+(name==='midnight');wire.value=+inspection;
      scatter.value=(ink.value?.15:river.value?.36:1)*(inspection?.55:1);
      return name;
    },
  };
}

// A taper at both ends hides recycling near the surface and floor.
export function addBubbles({scene,ownGeometry,ownMaterial}){
  const random=createStudyRandom(37),count=54;
  const material=ownMaterial(new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false}));
  const rim=normalView.z.abs().oneMinus().abs().pow(2);
  const glint=smoothstep(.80,.99,normalView.dot(vec3(-.37,.67,.64)));
  const base=smoothstep(.5,.99,normalView.y.negate()).mul(.55);
  material.fragmentNode=vec4(vec3(.63,.93,.98).mul(glint.mul(1.8).add(rim).add(base)),
    rim.mul(.64).add(glint).add(base).add(.035));
  const bubbles=new THREE.InstancedMesh(ownGeometry(new THREE.SphereGeometry(1,12,9)),material,count);
  const sources=Array.from({length:count},()=>({
    phase:random()*6.28,offset:random(),radius:.002+random()**2*.009,drift:random()-.5,
  }));
  bubbles.frustumCulled=false;scene.add(bubbles);
  const pose=new THREE.Object3D();
  function update(time){
    sources.forEach(({phase,offset,radius,drift},i)=>{
      const age=(offset+time*(.064+radius*8))%1;
      const wobble=Math.sin(phase+time*3.5);
      pose.position.set(1.04+drift*(.044+age*.24)+wobble*.015+.067*Math.sin(time*.73+age*5),
        .055+age*1.72,-.57+.08*Math.cos(phase+age*9));
      const scale=radius*Math.min(1,age*12,(1-age)*40);
      pose.scale.set(scale,scale*(.87+.11*wobble),scale);
      pose.updateMatrix();bubbles.setMatrixAt(i,pose.matrix);
    });
    bubbles.instanceMatrix.needsUpdate=true;
  }
  update(0);
  return {update,dispose:()=>bubbles.dispose()};
}
