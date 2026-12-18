/* Midnight skeletons: four independent swimmers, with no skin assets. */
import * as T from './vendor/three.webgpu.js';
import {attribute,positionGeometry,positionWorld,normalView,screenUV,screenSize,uniform,
  vec2,vec3,vec4,mix,exp,max,smoothstep,mx_noise_float,sin} from './vendor/three.tsl.js';
import {createAquariumEmbed,createFrameCadence,backgroundPixelRatio} from './aquarium-embed.js?v=4';
import {specimen} from './aquarium-specimen-rig.js';
import {createWaveField} from './aquarium-sunlight.js';
import {waterOptics} from './aquarium-optics.js?v=93';

const canvas=document.getElementById('aquarium'),loading=document.getElementById('loading');
const embedded=window.parent!==window;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const params=new URLSearchParams(location.search);
const clock=uniform(0),scene=new T.Scene(),camera=new T.PerspectiveCamera(26,1,.06,24);
const waves=createWaveField(),cadence=createFrameCadence(60),swimmers=[];
const habitat={wire:uniform(.32),scatter:uniform(.093)};
let renderer,optics,paused=reduced.matches,started=false,closed=false,alarm=0,attention=null;
let selected=-1,zoom=0,field=3.5,orbit=0,tilt=0,closeup=0;
const view=new T.Vector3(0,.9,0),focus=view.clone(),projected=new T.Vector3();
const materials=[],geometries=[];
function material(options){
  const mat=new T.MeshBasicNodeMaterial(options);
  materials.push(mat);return mat;
}

function mineral(){
  const mat=material({side:T.DoubleSide});
  const angle=uniform(1);mat.facing=angle;mat.distanceFade=uniform(1);
  // On a sliver triangle MSAA can extrapolate the vertex values outside
  // the facet. Bound them before the occlusion square and glow mip chain.
  const m=attribute('mineral','vec3').clamp(vec3(0,.65,.09),vec3(2,1.2,1));
  const n=normalView.clamp(-1,1);
  const wear=mx_noise_float(positionGeometry.mul(.071));
  const micro=mx_noise_float(positionGeometry.mul(.72));
  // Lamellar striae run along each plate, with finer transverse pits.
  // These coordinates stay attached to the bone through every movement.
  const growth=attribute('growth','vec3').clamp(-1,1);
  const grain=mx_noise_float(vec3(growth.x.mul(8),growth.y.mul(84),wear));
  const pits=smoothstep(.32,.64,micro).mul(.32);
  const surface=m.y.mul(micro.mul(.15).add(wear.mul(.14)).add(1))
    .mul(grain.mul(.25).sub(pits).mul(growth.z).add(1));
  const back=smoothstep(0,32,positionGeometry.z.mul(angle).negate());
  const cavity=m.z.mul(m.z).mul(.865).add(.135).mul(back.mul(.65).oneMinus());
  const key=max(0,n.dot(vec3(-.38,.81,.43)).mul(.56).add(.44));
  const specular=max(0,n.dot(vec3(-.21,.49,.84))).pow(16);
  const rim=n.z.abs().oneMinus().abs().pow(3);
  const tooth=smoothstep(.5,1,m.x).mul(smoothstep(1,1.5,m.x).oneMinus());
  const ivory=mix(vec3(.068,.124,.147),vec3(1.06,.974,.828),key.pow(1.21));
  const albedo=ivory.mul(surface).mul(mix(vec3(1),vec3(1.29,1.07,.81),tooth));
  const lit=albedo.mul(cavity).add(vec3(.052,.046,.036).mul(growth.z)).add(vec3(.066,.08,.082).mul(specular).mul(m.z))
    .add(vec3(.022,.167,.221).mul(rim)).add(vec3(.096,.155,.174).mul(smoothstep(1.5,2,m.x)));
  const haze=smoothstep(-1.3,.8,positionWorld.z);
  const attenuation=mix(vec3(.094,.291,.462),vec3(1.08,1.07,1.07),haze);
  mat.fragmentNode=vec4(lit.clamp(0,1.55).mul(attenuation).mul(mat.distanceFade).mul(waves.light(positionWorld).mul(.86).add(.135))
    .add(vec3(.002,.026,.043).mul(haze.oneMinus())),1);
  return mat;
}

function water(){
  const mat=material({depthWrite:false});
  const p=screenUV,uv=p.add(vec2(sin(clock.mul(.12)).mul(.026),0));
  const slope=uv.y.add(.12).reciprocal();
  const pattern=waves.sample(vec2(uv.x.sub(.5).mul(slope),slope.mul(.58)));
  const sheet=pattern.b.mul(.37).add(pattern.r.mul(.42)).pow(3);
  const light=exp(uv.sub(vec2(.38,.13)).mul(vec2(1.8,1.06)).length().mul(-3.4));
  const distance=p.sub(.5).mul(vec2(1.36,1)).length();
  // Scattered light below the short waves fans out with depth.
  const source=uv.x.sub(.37).div(uv.y.mul(.62).add(.46));
  const rays=waves.sample(vec2(source.mul(1.35),clock.mul(.021).add(uv.y.mul(.078))));
  const filaments=rays.x.add(rays.y.mul(.5)).add(rays.z.mul(.6));
  const beam=filaments.mul(filaments).mul(light).mul(smoothstep(.02,.83,uv.y).oneMinus());
  const pool=vec3(.00058,.00135,.0049).add(vec3(.0013,.031,.064).mul(light))
    .add(vec3(.002,.054,.081).mul(beam))
    .add(vec3(.066,.24,.28).mul(sheet).mul(smoothstep(0,.255,uv.y).oneMinus()));
  const dust=mx_noise_float(vec3(p.mul(screenSize),0)).mul(.00032);
  mat.fragmentNode=vec4(pool.mul(smoothstep(.3,.96,distance).mul(.56).oneMinus()).add(dust),1);
  const plane=new T.PlaneGeometry(50,50);geometries.push(plane);
  const backdrop=new T.Mesh(plane,mat);backdrop.position.z=-3;backdrop.renderOrder=-1;scene.add(backdrop);
  // Slowly ascending suspended particles mark the depth of the volume.
  const dots=material({transparent:true,depthWrite:false});
  const radius=normalView.z.abs();
  dots.fragmentNode=vec4(vec3(.32,.78,.86),radius.pow(2).mul(.38));
  const bead=new T.SphereGeometry(1,6,5);geometries.push(bead);
  const particles=new T.InstancedMesh(bead,dots,225),key=new T.Object3D();
  particles.frustumCulled=false;scene.add(particles);
  const fract=x=>x-Math.floor(x),random=i=>fract(Math.sin(i*319.2+55.8)*17195.07);
  const motes=Array.from({length:particles.count},(_,i)=>[random(i)*4.6-2.3,random(i+13),random(i+19)*2.8-1.68,
    random(i+53)**4*.0047+.0013,random(i+109)*6.28]);
  return {update(t){
    motes.forEach(([x,offset,z,r,phi],i)=>{
      const age=fract(offset+t*(r*1.8+.003));
      key.position.set(x+.039*Math.sin(phi+t*.43)+.044*Math.sin(t*.18+offset*7),age*2.9-.52,z);
      key.scale.setScalar(r);key.updateMatrix();particles.setMatrixAt(i,key.matrix);
    });particles.instanceMatrix.needsUpdate=true;
  },dispose:()=>particles.dispose()};
}

const tracks=[
  // length, height, start phase, frequency, depth, turn radius, beat rate
  [1.53,1.095,.43,.185,.12,.53,3.68],
  [1.42,1.52,3.79,.209,-.16,.57,4.63],
  [1.11,.628,-.671,.201,-.25,.52,4.11],
  [.956,.238,2.41,.24,-.035,.44,5.21],
];

function swim(actor,i,dt){
  const [length,y,start,rate,z,radius,stroke]=tracks[i],t=clock.value;
  const scale=Math.min(1,field/2.49),size=length*scale;
  const run=field*.453-size*.215,depth=radius*scale;
  const dir=i===3?-1:1;
  // Travel faster along the short axis of each orbit. The neck follows
  // the tangent. March backwards along the curve in equal lengths to
  // recover the heading at each centrum, including across the +/-pi seam.
  const speed=a=>Math.hypot(run*Math.cos(a),depth*Math.sin(a));
  const heading=a=>Math.atan2(-dir*depth*Math.sin(a),run*Math.cos(a));
  const angle=actor.route+start;
  const impulse=Math.max(0,Math.sin(t*.94+i*1.7)+.32*Math.sin(t*1.62+i));
  const work=.26+.69*impulse+alarm*.79;
  const turn=depth/speed(angle);
  actor.route+=dt*rate*(.77+.34*work)*Math.pow(run/speed(angle),.59);
  actor.phase+=dt*stroke*(.68+work*.36+turn*.24);
  const a=actor.route+start,yaw=heading(a);
  const pitch=.102*Math.cos(.51*t+i*2.3)+.062*Math.cos(.82*t+1.1*i);
  const power=.68*work+.055+.25*turn;
  const step=size*actor.spacing/1000;
  let previous=a;
  for(let j=0;j<actor.trail.length;j++){
    const delta=heading(previous)-yaw;
    actor.trail[j]=1.66*Math.tanh(Math.atan2(Math.sin(delta),Math.cos(delta))*.63);
    previous-=step/speed(previous-.5*step/speed(previous));
  }
  actor.root.scale.setScalar(size/1000);
  const bob=(i===0?.074:.049)*Math.sin(.51*t+i*2.3)+.019*Math.sin(.82*t+1.1*i);
  const up=attention?(.5-attention.y)*.09:0;
  const aim=attention?(.5-attention.x)*.14*scale:0;
  actor.lift+=(up-actor.lift)*(1-Math.exp(-dt*1.6));
  actor.bias+=(aim-actor.bias)*(1-Math.exp(-dt*.86));
  actor.root.position.set(-run*Math.sin(a)+actor.bias,y+bob+actor.lift,z+dir*depth*Math.cos(a));
  const bank=actor.trail.at(-1);
  actor.root.rotation.set(.21*bank+.062*Math.sin(.8*t+i),yaw+.032*power*Math.sin(actor.phase),-pitch,'YXZ');
  actor.pose(actor.phase,power,bank,t);
}

// Give crossing neighbours room. Use both the neck and the tail base
// when checking separation, so even a curled body occupies space.
const ends=tracks.map(()=>new T.Vector3());
function separate(dt){
  swimmers.forEach((fish,i)=>{
    ends[i].copy(fish.tip.position);
    ends[i].x-=fish.neck;
    ends[i].multiplyScalar(fish.root.scale.x).applyQuaternion(fish.root.quaternion).add(fish.root.position);
    fish.clearance=0;
  });
  for(let i=0;i<swimmers.length-1;i++){
    const a=swimmers[i],b=swimmers[i+1];
    let proximity=0;
    for(const p of [a.root.position,ends[i]]){
      for(const q of [b.root.position,ends[i+1]]){
        const distance=((q.x-p.x)/.59)**2+((q.z-p.z)/.46)**2;
        proximity=Math.max(proximity,Math.exp(-distance));
      }
    }
    const gap=Math.max(0,.56-Math.abs(a.root.position.y-b.root.position.y));
    const offset=gap*.48*proximity*Math.sign(tracks[i][1]-tracks[i+1][1]);
    a.clearance+=offset;b.clearance-=offset;
  }
  for(const fish of swimmers){
    fish.drift+=(fish.clearance-fish.drift)*(1-Math.exp(-dt*2.3));
    fish.root.position.y+=fish.drift;
  }
}

let particles;
function frame(dt){
  clock.value+=dt;alarm*=Math.exp(-dt*1.7);
  field=2.23*camera.aspect;
  swimmers.forEach((actor,i)=>swim(actor,i,dt));
  separate(dt);
  const t=clock.value;
  focus.set(.055*Math.sin(t*.16),.90+.024*Math.sin(t*.29),0);
  const blend=paused&&!embedded?1:1-Math.exp(-dt*4.8);
  for(const [i,fish] of swimmers.entries()){
    const inspecting=i===selected;
    const dim=fish.mesh.material.distanceFade;
    dim.value+=((selected<0||inspecting?1:0)-dim.value)*blend;
    fish.root.visible=dim.value>.044;
    fish.offset+=((inspecting?orbit:0)-fish.offset)*blend;
    fish.tilt+=((inspecting?tilt:0)-fish.tilt)*blend;
    fish.root.rotation.y+=fish.offset;
    fish.root.rotateX(fish.tilt);
    fish.mesh.material.facing.value=Math.cos(fish.root.rotation.y);
  }
  if(selected>=0){
    const fish=swimmers[selected];
    const scale=fish.root.scale.x;
    // Follow the midpoint of the bent body. At high magnification
    // progressively move the focal point forward into the cranium.
    const head=fish.neck*.49;
    const tail=fish.tip.position;
    focus.set((tail.x+head)*.5-fish.neck,tail.y*.5,tail.z*.5);
    projected.set(head-fish.neck,0,0);
    focus.lerp(projected,closeup).multiplyScalar(scale)
      .applyQuaternion(fish.root.quaternion).add(fish.root.position);
  }
  const zoomTarget=selected<0?0:1-Math.min(1,swimmers[selected].root.scale.x*
    Math.max(1310,728*camera.aspect)*(1-(selected===2 ? .52 : .68)*closeup)/field);
  zoom+=(zoomTarget-zoom)*blend;
  view.lerp(focus,blend);
  camera.position.set(view.x+.175*Math.sin(t*.125),view.y+.28+.1*Math.sin(t*.22),view.z+4.6);
  camera.fov=T.MathUtils.radToDeg(2*Math.atan(field*(1-zoom)/(9.2*camera.aspect)));
  camera.lookAt(view);camera.updateProjectionMatrix();camera.updateMatrixWorld();
  waves.update(t);particles.update(t);optics.render();
  canvas.dataset.age=t.toFixed(3);
}
function draw(now){
  if(!cadence.accept(now))return;
  try{frame(Math.min(.08,cadence.elapsed));}catch(error){failure(error);}
}
function activity(){
  if(!started||closed)return;
  const run=embedded?embed.active:!paused&&!document.hidden;
  cadence.reset();renderer.setAnimationLoop(run?draw:null);
}
function size(){
  if(!renderer||closed)return;
  const w=innerWidth||1,h=innerHeight||1;
  camera.aspect=w/h;
  renderer.setPixelRatio(backgroundPixelRatio(w,h,devicePixelRatio));
  renderer.setSize(w,h,false);optics?.resize();
  if(started){
    frame(0);
    // Re-render once the resized postprocessing attachments have settled
    // even when the simulation is paused or prefers reduced motion.
    requestAnimationFrame(()=>{if(!closed&&!(embedded?embed.active:!paused))frame(0);});
  }
}
function follow(index){
  selected=index;
  orbit=tilt=closeup=0;
  canvas.dataset.follow=swimmers[index]?.mesh.name||'';
  canvas.style.cursor=selected<0?'default':'grab';
  if(paused&&started)frame(0);
}

function tap(p){
  if(embedded){alarm=1;optics?.tap(p);return;}
  let target=-1,best=.144;
  if(selected===-1){
    swimmers.forEach(({root,neck},i)=>{
      for(let x=35;x<990;x+=60){
        projected.set(x-neck,0,0).applyMatrix4(root.matrixWorld).project(camera);
        const distance=Math.hypot(((projected.x+1)*.5-p.x)*camera.aspect,(1-projected.y)*.5-p.y);
        if(distance<best){best=distance;target=i;}
      }
    });
  }
  if(target<0&&selected<0&&!paused){alarm=1;optics?.tap(p);}
  follow(target);
}

const embed=embedded?createAquariumEmbed({onActivity:activity,onTap:tap,onPointer:p=>{attention=p?.x==null?null:p;},
  onVisible:()=>{if(started)frame(0);}}):null;
function close(){
  if(closed)return;
  closed=true;renderer?.setAnimationLoop(null);embed?.dispose();
  particles?.dispose();optics?.dispose();waves.map.dispose();
  swimmers.forEach(s=>s.dispose());geometries.forEach(g=>g.dispose());
  materials.forEach(m=>m.dispose());renderer?.dispose();
}
function failure(error){
  console.error(error);loading.hidden=false;loading.textContent=String(error.message).slice(0,220);
  embed?.error(loading.textContent);close();
}
async function start(){
  embed?.progress('data');
  renderer=new T.WebGPURenderer({canvas,antialias:true,forceWebGL:params.get('renderer')==='webgl'});
  await renderer.init();
  if(closed)return;
  const engine=renderer.backend.isWebGPUBackend?'webgpu':'webgl2';
  canvas.dataset.engine=engine;embed?.progress('rig',{engine});
  particles=water();
  tracks.forEach((_,i)=>{
    const actor=specimen(i,mineral());
    scene.add(actor.root);swimmers.push(Object.assign(actor,{route:0,phase:i*2,lift:0,bias:0,offset:0,tilt:0,drift:0}));
  });
  size();optics=waterOptics(renderer,scene,camera,waves,clock,habitat);
  optics.resize();embed?.progress('compile',{engine});
  frame(0);await optics.prepare();if(closed)return;
  started=true;frame(0);canvas.dataset.ready='true';loading.hidden=true;
  embed?.ready({model:'specimens',engine});activity();
}
if(!embedded){
  let drag;
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary||!started)return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,orbit,tilt,moved:false};
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag||!e.isPrimary)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.hypot(dx,dy)>4)drag.moved=true;
    if(!drag.moved||selected<0)return;
    canvas.style.cursor='grabbing';
    orbit=drag.orbit+dx*.008;
    tilt=T.MathUtils.clamp(drag.tilt+dy*.008,-1.42,1.42);
    if(paused)frame(0);
  });
  canvas.addEventListener('pointerup',e=>{
    if(!drag||!e.isPrimary)return;
    if(!drag.moved)tap({x:e.clientX/innerWidth,y:e.clientY/innerHeight});
    canvas.style.cursor=selected<0?'default':'grab';drag=null;
  });
  canvas.addEventListener('pointercancel',()=>{drag=null;});
  canvas.addEventListener('wheel',e=>{
    if(selected<0)return;
    e.preventDefault();
    closeup=T.MathUtils.clamp(closeup-e.deltaY*(e.deltaMode ? .056 : .0015),0,1);
    if(paused)frame(0);
  },{passive:false});
  window.addEventListener('keydown',e=>{
    if(!started||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.code==='Space'&&!e.repeat){e.preventDefault();paused=!paused;activity();}
    if(/^[1-4]$/.test(e.key))follow(Number(e.key)-1);
    if(e.key==='Escape')follow(-1);
    if(selected>=0&&['+','=','-'].includes(e.key)){
      closeup=T.MathUtils.clamp(closeup+(e.key==='-'?-.2:.2),0,1);
      if(paused)frame(0);
    }
  });
  document.addEventListener('visibilitychange',activity);
  reduced.addEventListener('change',()=>{paused=reduced.matches;activity();});
}
window.addEventListener('resize',size);
window.addEventListener('pagehide',close,{once:true});
start().catch(failure);
