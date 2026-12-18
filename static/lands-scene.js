import * as T from "./vendor/three.module.js";
import {parts,model} from "./lands-models.js";
import {street,art,reduced} from "./lands-street.js";
import {atmosphere} from "./lands-light.js";

const V=T.Vector3,clamp=T.MathUtils.clamp;
const obstacles=[
  [-3.22,.02,-4.39,-2.69], [1.42,4.27,-4.41,-2.61],
  [-3.05,-2.18,-2.7,-1.91],[3.29,4,-2.93,-2.15],
  [-5,-2.19,-7.8,-6.05], [2.44,4.6,-7.8,-6.02],
  [-5,-4.11,-6,-1], [4.2,5,-5.34,-1],
  [-5,-1.51,-1.55,.53],[1.51,5,-1.42,.53],
  ...[-4.42,4.42,8.6,-10,11,-12,-6.9].map(x=>[x-.29,x+.29,1,1.62])
];
function clear(x,z) {
  if(Math.abs(x)>21||z>7.54||z< -7.47)return false;
  if(z<.8&&Math.abs(x)>(z<-.5?4.64:1.34))return false;
  return !obstacles.some(([a,b,c,d])=>x>a&&x<b&&z>c&&z<d);
}
// Route taps through the bay and around furniture. Simplify the grid path
// with the same body clearance used for WASD.
function path(from,to) {
  function direct(a,b) {
    const n=Math.ceil(a.distanceTo(b)*14);
    for(let i=1;i<=n;i++)if(!clear(a.x+(b.x-a.x)*i/n,a.z+(b.z-a.z)*i/n))return false;
    return true;
  }
  if(!clear(to.x,to.z))return [];
  if(direct(from,to))return [to];
  const work=[from],prev=new Map([[from,null]]),used=new Set();
  for(const p of work){
    if(p.distanceTo(to)<.43&&direct(p,to)){
      const route=[to];
      for(let v=p;v;v=prev.get(v))route.unshift(v);
      for(let i=0;i<route.length-2;){
        if(direct(route[i],route[i+2]))route.splice(i+1,1);else i++;
      }
      return route.slice(1);
    }
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const x=Math.round(p.x*4)+dx,z=Math.round(p.z*4)+dz,k=x+200*z;
      if(used.has(k)||!clear(x/4,z/4))continue;
      used.add(k);
      const next=new V(x/4,1.61,z/4);
      if(p===from&&!direct(p,next))continue;
      work.push(next);prev.set(next,p);
    }
  }
  return [];
}

function soundscape() {
  let ctx,filter,level,machine,pan;
  return {
    toggle(){
      if(ctx){ctx.close();ctx=null;return false;}
      ctx=new AudioContext();ctx.resume();
      const noise=ctx.createBuffer(1,ctx.sampleRate*4,ctx.sampleRate);
      const samples=noise.getChannelData(0);
      for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
      const rain=ctx.createBufferSource();rain.buffer=noise;rain.loop=true;
      level=ctx.createGain();level.gain.value=.068;
      filter=ctx.createBiquadFilter();filter.frequency.value=2400;
      rain.connect(filter).connect(level).connect(ctx.destination);rain.start();
      machine=ctx.createGain();machine.gain.value=.012;pan=ctx.createStereoPanner();
      machine.connect(pan).connect(ctx.destination);
      for(const hz of [59,119.4,180]){
        const osc=ctx.createOscillator();osc.frequency.value=hz;osc.connect(machine);osc.start();
      }
      return true;
    },
    update(p,yaw,paused){
      if(!ctx)return;
      const inside=1-T.MathUtils.smoothstep(p.z,-3,1);
      level.gain.setTargetAtTime(paused?0:.072-.056*inside,ctx.currentTime,.17);
      filter.frequency.setTargetAtTime(3300-2770*inside,ctx.currentTime,.13);
      const dx=1.85-p.x,dz=-8.31-p.z,d=Math.hypot(dx,dz);
      machine.gain.setTargetAtTime(paused?0:.042/(1+d),ctx.currentTime,.16);
      pan.pan.setTargetAtTime((dx*Math.cos(yaw)-dz*Math.sin(yaw))/d,ctx.currentTime,.13);
    }
  };
}

export function createScene(canvas,onPick,prompt) {
  const renderer=new T.WebGLRenderer({canvas,powerPreference:"high-performance"});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(65,1,.08,125);
  const audio=soundscape(),keys=new Set(),ray=new T.Raycaster(),floor=new T.Plane(new V(0,1,0),0);
  const start=new V(-6,1.61,5.9),entry=new V(.17,1.61,-1.25);
  const shopView=new V(-.83,1.29,-5.36);
  const pos=start.clone(),pointer=new T.Vector2(),center=new T.Vector2();
  let dirty=true,handle=0,time=0,last=0,visible=false,paused=false;
  let flying=false,yaw=-.845,pitch=.045,drag,route=[],target,focus,hover=false,fov=65,bob=0;
  const set=street(scene,refresh),draw=atmosphere(renderer,scene,set);
  const {stations}=set;
  function refresh(shadows=false) {
    dirty=true;
    if(shadows)renderer.shadowMap.needsUpdate=true;
    schedule();
  }
  function schedule(){
    if(!handle&&visible&&!paused&&!document.hidden)handle=requestAnimationFrame(tick);
  }
  function aimAt(p,step=1) {
    const d=p.clone().sub(pos);
    const turn=Math.atan2(-d.x,-d.z)-yaw;
    yaw+=Math.atan2(Math.sin(turn),Math.cos(turn))*step;
    pitch+=(Math.atan2(d.y,Math.hypot(d.x,d.z))-pitch)*step;
  }
  function manipulate(s) {
    if(!s?.sample)return;
    s.open=!s.open;
    refresh();
  }
  function fly() {
    reset();flying=true;pos.set(-9.65,4.05,5.22);aimAt(new V(0,1.46,1.46));refresh();
  }
  function visit(spot) {
    if(flying){flying=false;pos.y=1.61;}
    keys.clear();hover=false;
    const end=spot?.eye||entry;
    route=path(pos,end);target=spot?.pos||shopView;
    if(reduced||!route.length){
      pos.copy(end);aimAt(target);route=[];target=null;
    }
    if(!route.length){
      camera.position.copy(pos);camera.rotation.set(pitch,yaw,0,"YXZ");camera.updateMatrixWorld();
    }
    fov=spot?53:65;refresh();
  }
  function reset() {
    route=[];target=null;keys.clear();hover=false;
    flying=false;pos.copy(start);yaw=-.845;pitch=.045;fov=65;refresh();
  }
  const bay={name:"Enter workshop"},drop={name:"Drop to street"};
  function hit(v){
    ray.setFromCamera(v,camera);
    if(flying)return drop;
    const origin=ray.ray.origin;
    let choice,dist=Infinity;
    if(origin.z>.4) {
      const t=-origin.z/ray.ray.direction.z;
      if(t>0){
        const point=ray.ray.at(t,new V());
        if(Math.abs(point.x)<1.58&&point.y<2.88&&point.y>-.26)return bay;
      }
      return null;
    }
    for(const s of stations) {
      if(!s.item)continue;
      const p=ray.ray.intersectBox(s.bounds,new V());
      if(!p)continue;
      const d=p.distanceTo(origin);
      if(d<dist){dist=d;choice=s;}
    }
    return choice;
  }
  function activate(s) {
    if(s===drop){
      flying=false;hover=false;
      const landing=new V(pos.x,1.61,pos.z);
      if(reduced)pos.copy(landing);else route=[landing];
      refresh();
    }else if(!s||s===bay)visit();
    else if(pos.distanceTo(s.pos)>2.84)visit(s);
    else onPick(s.item,s);
  }
  function tick(now) {
    handle=0;
    if(!visible||paused||document.hidden)return;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const dt=clamp((now-last)/1000,0,.08);last=now;
    if(!reduced)time+=dt;
    const ratio=Math.min(1.55,devicePixelRatio,Math.sqrt(2240000/(w*h)));
    if(renderer.domElement.width!==Math.floor(w*ratio)||renderer.domElement.height!==Math.floor(h*ratio)){
      renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);dirty=true;
    }
    const old=pos.clone(),oldYaw=yaw;
    const axis=(a,b)=>Number(keys.has(a))-Number(keys.has(b));
    const forward=clamp(axis("w","s")+axis("arrowup","arrowdown"),-1,1),right=axis("d","a");
    yaw+=dt*1.76*axis("arrowleft","arrowright");
    if(keys.size){
      route=[];target=null;hover=false;
      const speed=dt*(keys.has("shift")?4.2:2.38)/Math.max(1,Math.hypot(right,forward));
      const x=pos.x+speed*(right*Math.cos(yaw)-forward*Math.sin(yaw));
      const z=pos.z-speed*(right*Math.sin(yaw)+forward*Math.cos(yaw));
      if(flying) {
        pos.x=clamp(x,-20,20);pos.z=clamp(z,2.5,6.5);
      }else{
        pos.y=1.61;
        if(clear(x,pos.z))pos.x=x;
        if(clear(pos.x,z))pos.z=z;
      }
    }
    if(route.length) {
      const step=route[0],distance=pos.distanceTo(step);
      pos.lerp(step,Math.min(1,dt*3.7/Math.max(.001,distance)));
      if(pos.distanceTo(step)<.01)route.shift();
      const look=route.length>1||distance>1.68?step:target;
      if(look&&Math.hypot(pos.x-look.x,pos.z-look.z)>.08)aimAt(look,1-Math.exp(-dt*6));
    }else if(target){
      aimAt(target,1-Math.exp(-dt*8));
      if(Math.abs(oldYaw-yaw)<.0003){aimAt(target);target=null;}
      dirty=true;
    }
    const moved=pos.distanceTo(old);
    bob+=moved*7;
    camera.position.copy(pos);
    camera.position.y-=.106*T.MathUtils.smoothstep(pos.z,1.51,1.76)*(1-T.MathUtils.smoothstep(pos.z,7.22,7.5));
    if(moved&&!reduced)camera.position.y+=.018*Math.sin(bob);
    camera.rotation.set(pitch,yaw,0,"YXZ");camera.updateMatrixWorld();
    camera.aspect=w/h;camera.fov=fov+clamp(1.13-w/h,0,.7)*23;
    camera.updateProjectionMatrix();
    // Aim keeps the action strip steady as the pointer crosses the canvas
    // toward it. The cursor and direct taps always follow the actual ray.
    const aimed=route.length?null:hit(center);
    const pointed=hover&&!route.length?hit(pointer):aimed;
    const pick=aimed||pointed;
    canvas.style.cursor=pointed?"pointer":"grab";
    if(pick!==focus||moved) {
      focus=pick;
      const close=pick?.item&&pos.distanceTo(pick.pos)<=2.84;
      const text=pick===bay||pick===drop?pick.name:pick?.item?(close?pick.name+"   /   "+pick.item.title:"Walk to "+pick.name):"";
      prompt(text,pick?()=>activate(pick):null,close?pick:null);
    }
    let moving=false;
    for(const s of stations){
      if(!s.sample||s.phase===Number(s.open))continue;
      const amount=reduced?1:dt*1.45;
      s.phase=clamp(s.phase+(s.open?amount:-amount),0,1);
      s.move(T.MathUtils.smoothstep(s.phase,0,1));
      renderer.shadowMap.needsUpdate=true;moving=true;
    }
    set.timer(time);
    audio.update(pos,yaw,false);
    draw(camera,time,dirty||!!moved||yaw!==oldYaw);
    dirty=false;
    if(!reduced||keys.size||route.length||target||moving)schedule();
  }
  function point(e) {
    const r=canvas.getBoundingClientRect();
    pointer.set((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
  }
  canvas.onpointerdown=e=>{
    canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,yaw,pitch};route=[];target=null;
  };
  canvas.onpointermove=e=>{
    point(e);hover=!drag&&e.pointerType==="mouse";
    if(drag){
      yaw=drag.yaw-(e.clientX-drag.x)*.005;
      pitch=clamp(drag.pitch-(e.clientY-drag.y)*.005,-1.37,1.39);
      refresh();
    }else schedule();
  };
  canvas.onpointerleave=e=>{
    if(e.relatedTarget?.closest?.(".land-prompt"))return;
    hover=false;refresh();
  };
  canvas.onpointercancel=()=>{drag=null;};
  canvas.onpointerup=e=>{
    if(!drag)return;
    const click=Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6;drag=null;
    if(!click){if(!flying)pos.y=1.61;return;}
    point(e);
    const s=hit(pointer);
    if(s){activate(s);return;}
    const p=ray.ray.intersectPlane(floor,new V());
    if(!p)return;
    p.y=1.61;
    route=path(pos,p);
    if(reduced&&route.length){pos.copy(p);route=[];}
    hover=false;refresh();
  };
  canvas.onwheel=e=>{e.preventDefault();fov=clamp(fov+Math.sign(e.deltaY)*3,31,79);refresh();};
  canvas.onkeydown=e=>{
    const k=e.key.toLowerCase();
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    if(["w","a","s","d","shift","arrowup","arrowdown","arrowleft","arrowright","e","enter"].includes(k)){
      e.preventDefault();e.stopPropagation();
      if(k==="e"||k==="enter"){
        if(!e.repeat)activate(focus||hit(center));
      }else keys.add(k);
      refresh();
    }
  };
  canvas.onkeyup=e=>keys.delete(e.key.toLowerCase());
  canvas.onblur=()=>keys.clear();
  function active() {
    keys.clear();
    audio.update(pos,yaw,paused||!visible||document.hidden);
    refresh();
  }
  document.addEventListener("visibilitychange",active);
  new IntersectionObserver(([e])=>{
    visible=e.isIntersecting;
    if(visible&&document.activeElement===document.body&&/^#lands(?:\/|$)/i.test(location.hash))
      canvas.focus({preventScroll:true});
    active();
  }).observe(canvas);
  new ResizeObserver(()=>refresh()).observe(canvas);
  return {stations,reset,fly,visit,manipulate,sound:audio.toggle,
    pause(value){paused=value;active();},
    show(){focus=undefined;prompt("",null);refresh(true);}};
}

function dispose(root) {
  const resources = new Set();
  root.traverse(o => {
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry) resources.add(o.geometry);
    if (o.material) {
      resources.add(o.material);
      if (o.material.map && !o.material.map.userData.shared) resources.add(o.material.map);
    }
  });
  resources.forEach(r => r.dispose());
}
function lights(scene) {
  scene.add(new T.HemisphereLight(0xfff9ed,0x91c8ff,1.9));
  const sun = new T.DirectionalLight(0xffefd3,2.35);
  sun.position.set(-18,28,12);
  sun.castShadow=true;
  sun.shadow.mapSize.set(1536,1536);
  Object.assign(sun.shadow.camera,{left:-24,right:24,bottom:-24,top:24,far:82});
  sun.shadow.bias=-.00035;
  sun.shadow.normalBias=.025;
  scene.add(sun);
}

export function inspect(canvas,st,slider) {
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,1,.05,80);
  lights(scene);
  const grain=art(1024,512,ctx=>{
    ctx.fillStyle="#faf6eb";ctx.fillRect(0,0,1024,512);
    for(let i=0;i<4400;i++) {
      const y=Math.random()*540-14,x=Math.random()*1540-516;
      ctx.strokeStyle=i%3?"#52200a21":"#fffbe563";
      ctx.beginPath();ctx.lineWidth=.25+Math.random()*1.5;
      for(let j=x;j<x+480;j+=4) {
        const rings=9*Math.sin(.007*j+.03*y)+5*Math.sin(.024*j-.026*y);
        ctx.lineTo(j,y+rings+Math.random()*.6);
      }
      ctx.stroke();
    }
  });
  // Blend photographed wood into the neutral tint used by the exploded view.
  let disposed=false;
  const image=new Image();
  image.onload=()=>{
    if(disposed)return;
    const ctx=grain.image.getContext("2d");
    ctx.globalAlpha=.61;
    ctx.drawImage(image,0,0,grain.image.width,grain.image.height);
    grain.needsUpdate=true;paint();
  };
  image.src="/lands-art/rough_wood.webp";
  const {g,move}=model(st,parts(grain));scene.add(g);
  let yaw=.61,tilt=.42,drag;
  function paint() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(w,h,false);
    camera.aspect=w/h;camera.updateProjectionMatrix();
    move(slider.valueAsNumber/100);
    const length=Math.max(7.4,7.4/camera.aspect);
    camera.position.set(Math.sin(yaw)*Math.cos(tilt),Math.sin(tilt),Math.cos(yaw)*Math.cos(tilt)).multiplyScalar(length);
    camera.lookAt(0,0,0);renderer.render(scene,camera);
  }
  slider.oninput=paint;
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,yaw,tilt};};
  canvas.onpointermove=e=>{if(drag) {
    yaw=drag.yaw-(e.clientX-drag.x)*.012;tilt=clamp(drag.tilt+(e.clientY-drag.y)*.012,-1.5,1.5);paint();
  }};
  canvas.onpointercancel=canvas.onpointerup=()=>{drag=null;};
  const ro=new ResizeObserver(paint);ro.observe(canvas);paint();
  return ()=>{disposed=true;ro.disconnect();dispose(scene);renderer.dispose();renderer.forceContextLoss();};
}
