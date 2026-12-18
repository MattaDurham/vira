/* Midnight koi: four independent swimmers, with no skin assets. */
import * as T from './vendor/three.webgpu.js';
import {attribute,positionGeometry,positionWorld,normalView,screenUV,screenSize,uniform,
  vec2,vec3,vec4,float,fwidth,fract,mix,exp,max,smoothstep,mx_noise_float,sin} from './vendor/three.tsl.js';
import {createAquariumEmbed,createFrameCadence,backgroundPixelRatio} from './aquarium-embed.js?v=4';
import {skullStyle} from './aquarium-skull-style.js';
import {tracks,createSwim} from './aquarium-swim.js';
import {specimen} from './aquarium-specimen-rig.js';
import {createWaveField} from './aquarium-sunlight.js';
import {waterOptics} from './aquarium-optics.js?v=94';

const canvas=document.getElementById('aquarium'),loading=document.getElementById('loading');
const embedded=window.parent!==window;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const params=new URLSearchParams(location.search);
const clock=uniform(0),scene=new T.Scene(),camera=new T.PerspectiveCamera(26,1,.06,24);
const waves=createWaveField(),cadence=createFrameCadence(60),swimmers=[];
const habitat={wire:uniform(.53),scatter:uniform(.093)};
let renderer,optics,paused=reduced.matches,started=false,closed=false,attention=null;
let selected=-1,zoom=0,field=3.5,orbit=0,tilt=0,closeup=0;
const view=new T.Vector3(0,.9,0),focus=view.clone(),projected=new T.Vector3();
const materials=[],geometries=[];
function material(options){
  const mat=new T.MeshBasicNodeMaterial(options);
  materials.push(mat);return mat;
}

const anatomy=uniform(.5),opacity=uniform(1);
let swimSpeed=1,targetSpeed=1;
const controls=skullStyle(embedded?null:document.getElementById('skull-style'),(value,speed,transparency)=>{
  targetSpeed=speed;
  if(!started)swimSpeed=speed;
  opacity.value=1-transparency;
  anatomy.value=value;
  habitat.wire.value=.72-.45*value;
  if(started&&!closed&&(embedded?!embed.active:paused))frame(0);
});
function mineral(){
  const mat=material({side:T.DoubleSide,transparent:true,depthWrite:true});
  const angle=uniform(1);mat.facing=angle;mat.distanceFade=uniform(1);
  // Bound interpolated values on the slivers at fin tips before the glow pass.
  const m=attribute('mineral','vec3').clamp(vec3(0,.65,.09),vec3(2,1.2,1));
  const n=normalView.clamp(-1,1);
  const back=smoothstep(0,42,positionGeometry.z.mul(angle).negate());
  const cavity=m.z.mul(m.z).mul(.8).add(.2).mul(back.mul(.62).oneMinus());
  const key=max(0,n.dot(vec3(-.38,.81,.43)).mul(.56).add(.44));
  const rim=n.z.abs().oneMinus().abs().pow(3);
  const ray=smoothstep(1.5,2,m.x);
  const ivory=mix(vec3(.068,.124,.147),vec3(1.06,.974,.828),key.pow(1.21)).mul(m.y);
  const fluor=mix(vec3(.035,.25,.36),vec3(.42,1.22,1.45),key);
  const shade=mix(fluor,ivory,anatomy).mul(cavity);
  const accent=mix(vec3(.012,.31,.46),vec3(.065,.12,.162),anatomy);
  const hinge=smoothstep(.5,1,m.x).mul(smoothstep(1,1.5,m.x).oneMinus());
  const glint=mix(vec3(.14,1.42,1.23),vec3(1.42,.75,.2),smoothstep(0,.5,anatomy));
  const lit=mix(shade.add(accent.mul(rim.add(ray.mul(.88)))),glint.mul(key.mul(.65).add(.54)),hinge);
  const haze=smoothstep(-1.3,.8,positionWorld.z);
  const attenuation=mix(vec3(.094,.291,.462),vec3(1.08,1.07,1.07),haze);
  mat.fragmentNode=vec4(lit.clamp(0,1.55).mul(attenuation).mul(mat.distanceFade).mul(waves.light(positionWorld).mul(.86).add(.135))
    .add(vec3(.002,.026,.043).mul(haze.oneMinus())),opacity);
  return mat;
}

// Draw bands in plate space so the lines follow each suture and jaw.
// Suppress the fine network as it approaches the pixel spacing.
function filament(x){
  const pitch=max(fwidth(x),.0001);
  const d=fract(x.add(.5)).sub(.5).abs().div(pitch);
  return smoothstep(.16,1.03,d).oneMinus().mul(smoothstep(.34,1.12,pitch).oneMinus());
}
function porcelain(body){
  const mat=material({side:T.DoubleSide,transparent:true,depthWrite:true});
  const n=normalView.clamp(-1,1),a=attribute('mineral','vec2').clamp(0,1);
  const lines=attribute('etching','vec4');
  const rim=n.z.abs().oneMinus().abs().pow(2.2);
  const key=n.dot(vec3(-.28,.84,.46)).mul(.5).add(.5).clamp(0,1);
  const front=smoothstep(-55,36,positionGeometry.z.mul(body.facing));
  const edge=max(rim,lines.z.clamp(0,1)).mul(.82);
  const inner=smoothstep(-.045,.04,lines.w);
  const pearl=anatomy.mul(anatomy.oneMinus()).mul(4);
  const bevel=smoothstep(.035,.16,lines.w.abs()).oneMinus();
  const lattice=max(filament(lines.x),filament(lines.y));
  const glow=max(edge,lattice.mul(smoothstep(.015,.74,anatomy).oneMinus()));
  const mass=smoothstep(.055,1,anatomy);
  const shadow=a.x.mul(.76).add(.24);
  const grain=mx_noise_float(positionGeometry.mul(.63)).mul(.13).add(1);
  const stone=mix(vec3(.065,.151,.195),vec3(.949,.826,.628),key.pow(1.85))
    .mul(grain).mul(shadow);
  const nacre=mix(vec3(.009,.063,.117),vec3(.108,.55,.62),key).mul(shadow);
  const base=mix(nacre,stone,mass);
  const accent=mix(vec3(.11,1.25,1.56),vec3(1.04,.983,.798),anatomy);
  const etch=glow.mul(smoothstep(.28,1,anatomy).mul(.94).oneMinus());
  const sheen=vec3(.39,.178,.052).mul(pearl).mul(key.pow(3)).mul(shadow);
  const lit=base.mul(mass.mul(.78).add(.22)).add(accent.mul(etch)).add(sheen)
    .add(vec3(.86,.94,.62).mul(bevel).mul(anatomy.oneMinus()));
  const haze=smoothstep(-1.3,.8,positionWorld.z);
  const depth=mix(vec3(.12,.355,.52),vec3(1.06,1.11,1.12),haze);
  const alpha=mix(glow.mul(.86).add(.065),float(1),mass.pow(.69))
    .mul(front.mul(.79).add(.21));
  mat.fragmentNode=vec4(lit.mul(depth).mul(body.distanceFade).mul(waves.light(positionWorld).mul(.55).add(.46)),alpha.clamp(0,1).mul(inner).mul(opacity));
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

function swim(actor,i,dt){
  const {length,y,z,radius,skew}=tracks[i],motion=actor.motion;
  const scale=Math.min(1,field/2.49),size=length*scale;
  const run=field*.453-size*.215,depth=radius*scale;
  const dir=i===3?-1:1;
  // Travel faster along the short axis of each orbit. The neck follows
  // the tangent. March backwards along the curve in equal lengths to
  // recover the heading at each centrum, including across the +/-pi seam.
  // Each path opens up at one end and tightens at the other. Use its
  // actual depth derivative for both the arc length and the turn.
  const dz=a=>dir*depth*(skew*Math.cos(2*a)-Math.sin(a));
  const speed=a=>Math.hypot(run*Math.cos(a),dz(a));
  const heading=a=>Math.atan2(dz(a),run*Math.cos(a));
  const pace=speed(motion.angle);
  motion.advance(dt,Math.min(1,depth/pace),Math.pow(run/pace,.59));
  const {angle:a,phase,pitch,power,bob,roll,breathing}=motion,yaw=heading(a);
  const step=size*actor.spacing/1000;
  let previous=a;
  for(let j=0;j<actor.trail.length;j++){
    const delta=heading(previous)-yaw;
    actor.trail[j]=1.66*Math.tanh(Math.atan2(Math.sin(delta),Math.cos(delta))*.63);
    previous-=step/speed(previous-.5*step/speed(previous));
  }
  actor.root.scale.setScalar(size/1000);
  // Only neighbours investigate the cursor. Pulling every track toward
  // the same point used to make all four swimmers slide together.
  let up=0,aim=0;
  if(attention&&selected<0){
    projected.copy(actor.root.position).project(camera);
    const dx=((projected.x+1)*.5-attention.x)*camera.aspect;
    const dy=(1-projected.y)*.5-attention.y;
    const interest=Math.exp(-8*(dx*dx+dy*dy));
    up=dy*interest*.28;
    aim=dx*interest*.4*scale;
  }
  actor.lift+=(up-actor.lift)*(1-Math.exp(-dt*(1.25+.29*i)));
  actor.bias+=(aim-actor.bias)*(1-Math.exp(-dt*(.68+.15*i)));
  actor.root.position.set(-run*Math.sin(a)+actor.bias,y+bob+actor.lift,z+dir*depth*Math.cos(a)*(1+skew*Math.sin(a)));
  const bank=actor.trail.at(-1);
  actor.root.rotation.set(.21*bank+roll,yaw+.032*power*Math.sin(phase),-pitch,'YXZ');
  actor.pose(phase,power,bank,breathing);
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
    const offset=gap*.48*proximity*Math.sign(tracks[i].y-tracks[i+1].y);
    a.clearance+=offset;b.clearance-=offset;
  }
  for(const fish of swimmers){
    fish.drift+=(fish.clearance-fish.drift)*(1-Math.exp(-dt*2.3));
    fish.root.position.y+=fish.drift;
  }
}

let particles;
function frame(dt){
  clock.value+=dt;
  // Scale elapsed swim time only. Camera controls and water stay responsive.
  swimSpeed+=(targetSpeed-swimSpeed)*(1-Math.exp(-dt*8));
  const swimDt=dt*swimSpeed;
  field=2.23*camera.aspect;
  swimmers.forEach((actor,i)=>swim(actor,i,swimDt));
  separate(swimDt);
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
    projected.set(head-fish.neck,-14,0);
    focus.lerp(projected,closeup).multiplyScalar(scale)
      .applyQuaternion(fish.root.quaternion).add(fish.root.position);
  }
  const zoomTarget=selected<0?0:1-Math.min(1,swimmers[selected].root.scale.x*
    Math.max(1310,728*camera.aspect)*(1-.667*closeup)/field);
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

function startle(p){
  for(const fish of swimmers){
    projected.copy(fish.root.position).project(camera);
    fish.motion.tap(Math.hypot(((projected.x+1)*.5-p.x)*camera.aspect,(1-projected.y)*.5-p.y));
  }
}
function tap(p){
  // Hit-test the posed spine, including the curved tail during a turn.
  let target=-1,best=Infinity;
  if(selected===-1){
    swimmers.forEach(({mesh,neck,spine,tip,root},i)=>{
      const test=radius=>{
        projected.applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const depth=-projected.z;
        projected.applyMatrix4(camera.projectionMatrix);
        const distance=Math.hypot(((projected.x+1)*.5-p.x)*camera.aspect,(1-projected.y)*.5-p.y);
        const width=radius*root.scale.x*camera.projectionMatrix.elements[5]/(2*depth);
        if(distance<Math.max(.024,width)&&distance<best){best=distance;target=i;}
      };
      for(let x=30;x<neck;x+=55){projected.set(x,0,0);test(107);}
      for(const bone of spine){projected.copy(bone.position);test(125);}
      for(let x=0;x<=200;x+=50){
        projected.set(x,0,0).applyQuaternion(tip.quaternion).add(tip.position);test(90);
      }
    });
  }
  if(target<0&&selected<0&&!paused)startle(p);
  follow(target);
}

const embed=embedded?createAquariumEmbed({onActivity:activity,onTap:tap,onPointer:p=>{attention=p?.x==null?null:p;},
  onVisible:()=>{if(started)frame(0);}}):null;
function close(){
  if(closed)return;
  closed=true;controls.dispose();renderer?.setAnimationLoop(null);embed?.dispose();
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
    const body=mineral(),actor=specimen(i,body,porcelain(body));
    scene.add(actor.root);swimmers.push(Object.assign(actor,{motion:createSwim(i),lift:0,bias:0,offset:0,tilt:0,drift:0}));
  });
  size();optics=waterOptics(renderer,scene,camera,waves,habitat);
  optics.resize();embed?.progress('compile',{engine});
  frame(0);await optics.prepare();if(closed)return;
  started=true;frame(0);canvas.dataset.ready='true';loading.hidden=true;
  embed?.ready({model:'specimens',engine});activity();
}
if(!embedded){
  let drag;
  canvas.addEventListener('contextmenu',e=>{
    if(e.shiftKey)return;
    e.preventDefault();drag=null;controls.toggle();
  });
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.ctrlKey||!e.isPrimary||!started)return;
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
    if(e.code==='KeyH'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){controls.toggle();return;}
    if(e.key==='Escape'&&started){follow(-1);return;}
    if(e.target===document.getElementById('skull-style')||!started||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.code==='Space'&&!e.repeat){e.preventDefault();paused=!paused;activity();}
    if(/^[1-4]$/.test(e.key))follow(Number(e.key)-1);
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
