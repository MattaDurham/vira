/* A small shoal behind the koi. Local separation and a shared roaming
 * destination steer each swimmer. All bodies and fins share one draw call. */
import * as THREE from './vendor/three.webgpu.js';
import {positionLocal,positionWorld,attribute,vec3,vec4,output,sin,smoothstep} from './vendor/three.tsl.js';
import {createStudyRandom} from './aquarium-study.js?v=90';

const clamp=THREE.MathUtils.clamp;
export function createShoal(count=14){
  const random=createStudyRandom(73);
  const members=Array.from({length:count},(_,i)=>{
    const x=(i%5)*.205+random()*.09;
    const y=(Math.floor(i/5)-1)*.089+random()*.08;
    const z=random()*.26-.13;
    const phase=random()*6.28;
    return {x:x+.16,y:1.27+y,z:-.91+z,vx:-.21,vy:0,vz:0,yaw:0,pitch:0,
      offset:x-.43,rise:y,depth:z,bias:phase,phase,length:.115+random()*.083,
      ax:0,ay:0,az:0,alarm:0};
  });
  function scatter(point){
    if(!point)return;
    for(const m of members){
      const dx=m.x-point.x,dy=m.y-point.y;
      const impulse=1-Math.hypot(dx,dy)/.96;
      if(impulse<=m.alarm)continue;
      m.alarm=impulse;
      m.fleeX=Math.sign(dx);m.fleeY=Math.sign(dy);
    }
  }
  function step(dt,t,koi){
    // Collect all accelerations first. Subsequent fish see the same instant.
    for(const m of members){
      const phase=t*.235+m.offset*.36;
      const x=-.98*Math.sin(phase-.51)+m.offset*.86+.09*Math.sin(t*.79+m.bias);
      const y=1.06+.27*Math.cos(phase*1.43)+m.rise+.054*Math.sin(t*1.21+m.bias);
      const z=-.93+.18*Math.sin(phase*2.13)+m.depth;
      let ax=(x-m.x)*2.7-m.vx*2.3,ay=(y-m.y)*3.2-m.vy*2.8,az=(z-m.z)*3-m.vz*2.7;
      for(const n of members){
        if(n===m)continue;
        const dx=m.x-n.x,dy=m.y-n.y,dz=m.z-n.z;
        const distance=Math.hypot(dx*.65,dy,dz);
        const force=Math.max(0,.14-distance)*8/Math.max(.01,distance);
        ax+=dx*force;ay+=dy*force;az+=dz*force;
      }
      for(const fish of koi){
        // Nearest point along the koi's long axis, including the tail.
        const c=Math.cos(fish.yaw),s=Math.sin(fish.yaw),scale=fish.bodyScale;
        const u=clamp((m.x-fish.x)*c-(m.z-fish.z)*s,-.6*scale,.7*scale);
        const dx=m.x-fish.x-u*c,dy=m.y-fish.y,dz=m.z-fish.z+u*s;
        const d=Math.hypot(dx,dy,dz),force=Math.max(0,.24+.35*scale-d)*7/Math.max(.01,d);
        ax+=dx*force;ay+=dy*force;az+=dz*force;
      }
      if(m.alarm>0){
        ax+=m.fleeX*m.alarm*3;ay+=m.fleeY*m.alarm*1.5;
        m.alarm=Math.max(0,m.alarm-dt*1.5);
      }
      m.ax=ax;m.ay=ay;m.az=az;
    }
    for(const m of members){
      m.vx+=dt*m.ax;m.vy+=dt*m.ay;m.vz+=dt*m.az;
      const speed=Math.hypot(m.vx,m.vy,m.vz),limit=Math.min(1,.58/Math.max(.001,speed));
      m.vx*=limit;m.vy*=limit;m.vz*=limit;
      m.x=clamp(m.x+m.vx*dt,-1.77,1.77);
      m.y=clamp(m.y+m.vy*dt,.29,1.61);
      m.z=clamp(m.z+m.vz*dt,-1.33,-.36);
      // Limit heading changes while the group slows and reverses. Near a
      // stop keep the last heading instead of flipping at zero velocity.
      if(Math.hypot(m.vx,m.vz)>.024){
        const angle=Math.atan2(m.vz,-m.vx)-m.yaw;
        m.yaw+=clamp(Math.atan2(Math.sin(angle),Math.cos(angle)),-5*dt,5*dt);
      }
      const pitch=Math.atan2(m.vy,Math.max(.10,Math.hypot(m.vx,m.vz)));
      m.pitch+=(clamp(pitch,-.58,.58)-m.pitch)*(1-Math.exp(-9*dt));
      m.phase+=dt*(9+speed*limit*43);
    }
  }
  return {members,scatter,step};
}

function minnow(){
  const points=[],colors=[],triangles=[];
  function vertex(x,y,z,color){
    points.push(x,y,z);colors.push(...new THREE.Color(color).toArray());return points.length/3-1;
  }
  // Elliptical sections taper into a narrow peduncle. The lateral stripe
  // wraps around both flanks, with a pale belly and a slate-blue back.
  const rings=[[-.43,.012],[-.37,.060],[-.27,.092],[-.13,.105],[.01,.092],[.17,.056],[.31,.022]];
  const shades=[0x234650,0x477480,0x82bac3,0xffdf86,0x466671,0xd7e4d8,0xd0d6bf,0xbdb799,0xb6ac92];
  for(const [x,r] of rings)for(let i=0;i<16;i++){
    const angle=i*Math.PI/8;
    const j=vertex(x,r*Math.cos(angle),r*.61*Math.sin(angle),shades[Math.min(i,16-i)]);
    if(j>=16){
      const next=i===15?j-15:j+1;
      triangles.push(j-16,next-16,j,j,next-16,next);
    }
  }
  function fin(coords,color){
    const ids=coords.map(([x,y,z=0])=>vertex(x,y,z,color));
    for(let i=2;i<ids.length;i++)triangles.push(ids[0],ids[i-1],ids[i]);
  }
  for(const side of [-1,1]){
    fin([[.28,0],[.52,side*.108],[.465,side*.018],[.42,0]],0xec9450);
    fin([[-.21,-.01,.05*side],[-.06,-.076,.119*side],[-.13,-.015,.054*side]],0xeeb56b);
    const eye=vertex(-.321,.024,.054*side,0x040f16);
    for(let i=0;i<=10;i++){
      const a=i*Math.PI/5;
      const rim=vertex(-.321+.025*Math.cos(a),.024+.025*Math.sin(a),.051*side,0x132129);
      if(i)triangles.push(eye,rim-1,rim);
    }
  }
  fin([[-.11,.09],[.026,.161],[.11,.064]],0xeac181);
  fin([[.05,-.068],[.14,-.108],[.18,-.043]],0xffbc62);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(triangles);geometry.computeVertexNormals();
  return geometry;
}

export function addShoal({scene,ownGeometry,ownMaterial,waves}){
  const school=createShoal(),count=school.members.length;
  const geometry=ownGeometry(minnow()),phases=new THREE.InstancedBufferAttribute(new Float32Array(count),1);
  geometry.setAttribute('tailPhase',phases);
  const material=ownMaterial(new THREE.MeshStandardNodeMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.34,metalness:.25}));
  const bend=sin(attribute('tailPhase','float').sub(positionLocal.x.mul(5.6)));
  material.positionNode=positionLocal.add(vec3(0,0,bend.mul(smoothstep(-.21,.59,positionLocal.x)).mul(.123)));
  material.outputNode=vec4(output.rgb.mul(waves.light(positionWorld)).mul(vec3(.38,.57,.69)),1);
  const mesh=new THREE.InstancedMesh(geometry,material,count),pose=new THREE.Object3D();
  mesh.frustumCulled=false;scene.add(mesh);
  function update(dt,time,koi){
    const steps=Math.ceil(dt*60);
    for(let i=0;i<steps;i++)school.step(dt/steps,time-dt+(i+1)*dt/steps,koi);
    school.members.forEach((m,i)=>{
      pose.position.set(m.x,m.y,m.z);
      const {yaw,pitch}=m;
      pose.rotation.set(.13*Math.sin(m.phase*.5),yaw,-pitch,'YZX');
      pose.scale.setScalar(m.length*.76);pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);phases.setX(i,m.phase);
    });
    phases.needsUpdate=mesh.instanceMatrix.needsUpdate=true;
  }
  return {mesh,count,update,scatter:school.scatter};
}
