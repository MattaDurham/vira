/* Rooted ribbons and low rosettes at the edges of the desktop aquarium.
 * Build a single indexed canopy. The current bends the tips in the vertex
 * shader, leaving the creased blades attached to their individual roots. */
import * as THREE from './vendor/three.webgpu.js';
import {positionLocal,positionWorld,attribute,vec3,vec4,output,sin,mix,normalView,smoothstep} from './vendor/three.tsl.js';
import {createStudyRandom} from './aquarium-study.js?v=90';

export function addGarden({scene,ownGeometry,ownMaterial,waves,clock}){
  const random=createStudyRandom(519),points=[],colors=[],sway=[],indices=[];
  const palettes=[[0x0e3734,0x79a955],[0x083c40,0x429a74],[0x041719,0x26565b],[0x202e24,0x898e49]];
  function crown(x,z,height,count,broad,palette){
    const [base,tip]=palettes[palette].map(hex=>new THREE.Color(hex));
    for(let i=0;i<count;i++){
      const azimuth=i*2.4+random(),twist=(random()-.5)*4,phase=random()*6.28;
      const length=height*(.35+.65*random()),radius=length*(broad?1.05:.37)*random();
      const width=(broad?.037:.014)*(.64+.72*random()),shade=.36+.83*random();
      const segments=broad?8:18;
      for(let j=0;j<=segments;j++){
        const t=j/segments,arc=azimuth+twist*t;
        const reach=radius*t**1.4;
        const px=x+reach*Math.cos(azimuth)+length*.06*t*Math.sin(t*7+phase);
        const py=.01+length*t*(1-(broad?.58:.13)*t*radius/length);
        const pz=z+reach*Math.sin(azimuth);
        const span=width*(broad?Math.sin(t*Math.PI)**.76:(.43+.57*Math.sin(t*3.2))*(1-t**7));
        for(let k=-1;k<=1;k++){
          const ridge=k===0?span*.24:0;
          const n=points.length/3;
          points.push(px+k*span*Math.cos(arc)-ridge*Math.sin(arc),py,pz+k*span*Math.sin(arc)+ridge*Math.cos(arc));
          const color=base.clone().lerp(tip,t**1.25).multiplyScalar(shade*(k<0?.60:k===0?1.28:.88));
          colors.push(...color.toArray());sway.push(t*t*length);
          if(j&&k>-1)indices.push(n-4,n-3,n,n-4,n,n-1);
        }
      }
    }
  }
  for(const side of [-1,1]){
    for(let i=0;i<34;i++){
      const x=((side<0?.46:.82)+random()*1.14)*side;
      const height=(.22+.86*random())*Math.abs(x)*(side<0?1.04:.72);
      crown(x,-1.36+random()*.27,Math.min(1.52,height),9,false,2);
    }
    for(let i=0;i<24;i++){
      const x=(1.41+random()*.49)*side;
      crown(x,-.9+random()*.86,.45+random()*(side<0?1.17:.78),10,false,i%2);
    }
    for(let i=0;i<45;i++){
      const z=-.94+random()*1.52,x=side*((side<0?1.05:1.32)-z*.18+random()*.61);
      crown(x,z,.09+random()*.34,11,true,i%7===0?3:i%2);
    }
  }
  for(let i=0;i<72;i++){
    const x=(random()-.5)*3.8;
    crown(x,-1.35+random()*.18,.05+random()*.16+.18*x*x,9,true,i%3);
  }
  const geometry=ownGeometry(new THREE.BufferGeometry());
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('sway',new THREE.Float32BufferAttribute(sway,1));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  const material=ownMaterial(new THREE.MeshBasicNodeMaterial({vertexColors:true,side:THREE.DoubleSide}));
  const phase=positionLocal.x.mul(3).add(positionLocal.z.mul(3.9)).sub(positionLocal.y.mul(2.7));
  const flow=sin(phase.add(clock.mul(.83))).mul(.055).add(sin(phase.mul(1.7).add(clock.mul(1.27))).mul(.019));
  material.positionNode=positionLocal.add(vec3(flow,0,flow.mul(.37)).mul(attribute('sway','float')));
  const distance=positionWorld.z.negate().add(1).mul(.5).clamp(0,1);
  const soft=vec3(.003,.033,.042);
  material.outputNode=vec4(mix(output.rgb.mul(waves.light(positionWorld)).mul(.65),soft,distance.mul(.51)),1);
  const plants=new THREE.Mesh(geometry,material);
  plants.layers.enable(1);scene.add(plants);
}

// A loose stream of pearly air bubbles rises from a gap between the stones.
// Staggered ages and a taper at each end hide recycling below the gravel
// and at the waterline. Shading uses the actual camera-facing sphere normals.
export function addBubbles({scene,ownGeometry,ownMaterial}){
  const random=createStudyRandom(37),count=54;
  const material=ownMaterial(new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false}));
  const rim=normalView.z.abs().oneMinus().pow(2);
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
