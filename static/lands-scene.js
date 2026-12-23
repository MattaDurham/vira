import * as T from "./vendor/three.module.js";
import {build,release} from "./lands-design.js";
import {parts,model} from "./lands-models.js";
import {street,art,reduced} from "./lands-street.js";
import {atmosphere} from "./lands-light.js";

import {shelfPosition} from "./lands-archive.js";
import {terminalView} from "./lands-terminal.js";
import {life} from "./lands-life.js";
import {levels,levelNames,liftZ,elevation,upstairs,roadClear,stopAt,taxiPath,cockpit} from "./lands-transit.js";
const V=T.Vector3,clamp=T.MathUtils.clamp;
import {byId,places,nearestStreet,roomAt,clear,routeBetween,lookControls} from "./lands-map.js";

function path(from,to) {
  return routeBetween([from.x,from.z],[to.x,to.z]).map(([x,z])=>new V(x,1.61,z));
}

function soundscape() {
  let ctx,filter,level,machine,pan,voices,traffic,engine;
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
      traffic=ctx.createGain();traffic.gain.value=0;
      engine=ctx.createOscillator();engine.type="triangle";
      engine.connect(traffic).connect(ctx.destination);engine.start();
      voices=[];
      for(const hz of [59,119.4,180]){
        const osc=ctx.createOscillator();osc.frequency.value=hz;osc.connect(machine);osc.start();voices.push(osc);
      }
      return true;
    },
    update(p,yaw,paused,rain,moving){
      if(!ctx)return;
      const room=roomAt(p.x,p.z),inside=p.y<0?1:room?T.MathUtils.smoothstep(Math.abs(p.z-room.z),0,3):0;
      const now=ctx.currentTime;
      level.gain.setTargetAtTime(paused?0:(rain?.074:.013)*(1-.82*inside),now,.17);
      filter.frequency.setTargetAtTime(3300-2770*inside,now,.13);
      const [x,z]=(room||byId.workshop).point(1.85,-7.8),dx=x-p.x,dz=z-p.z,d=Math.max(.01,Math.hypot(dx,dz));
      const chord=[[59,119,180],[110,165,220],[64,96,144],[81,163,247],[46,69,93],[196,294,392],[74,112,148],[97,146,194],[131,165,196],[123,184,246]][room?.district||0];
      voices.forEach((v,i)=>v.frequency.setTargetAtTime(chord[i],now,.25));
      machine.gain.setTargetAtTime(paused?0:(room?.district===0?.067:.031)/(1+d),now,.16);
      pan.pan.setTargetAtTime(clamp((dx*Math.cos(yaw)-dz*Math.sin(yaw))/d,-1,1),now,.13);
      const dist=moving?p.distanceTo(moving):200;
      traffic.gain.setTargetAtTime(paused?0:.061*(1-.81*inside)/(1+dist*.53),now,.2);
      engine.frequency.setTargetAtTime(45+330/(4+dist),now,.18);
    }
  };
}

export function createScene(canvas,onPick,prompt,arrived=()=>{},liftMenu=()=>{},operate=()=>{}) {
  const renderer=new T.WebGLRenderer({canvas,powerPreference:"high-performance"});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(65,1,.08,125);
  const audio=soundscape(),keys=new Set(),ray=new T.Raycaster(),floor=new T.Plane(new V(0,1,0),0);
  const start=new V(-6,1.61,5.9),entry=new V(.17,1.61,-1.25);
  const shopView=new V(-.83,1.29,-5.36);
  const pos=start.clone(),pointer=new T.Vector2(),center=new T.Vector2();
  let dirty=true,handle=0,time=0,last=0,visible=false,paused=false;
  let flying=false,yaw=-.845,pitch=.045,drag,route=[],target,focus,hover=false,fov=65,bob=0;
  const terminal=terminalView(scene,camera,reduced);
  const set=street(scene,refresh,operate),draw=atmosphere(renderer,scene,set);
  const {stations}=set;
  const crowd=life(scene),cab=cockpit(scene);
  let level=1,lifting=null,driving=false,rideTo=null;
  const look=lookControls();
  const settings={rain:true,hour:23};
  try{Object.assign(settings,JSON.parse(localStorage.getItem("vira-city-climate")||"{}"));}catch{}
  function weather(rain,hour){
    settings.rain=rain;settings.hour=hour;
    try{localStorage.setItem("vira-city-climate",JSON.stringify(settings));}catch{}
    refresh();
  }
  function lift(to){
    const x=pos.x<0?-31.92:31.92;
    route=[];target=null;flying=driving=false;rideTo=null;keys.clear();hover=false;
    pos.set(x,1.61+levels[level],liftZ);
    yaw=Math.sign(x)*Math.PI/2;pitch=0;fov=68;
    if(reduced||to===level){level=to;pos.y=1.61+levels[level];lifting=null;}
    else lifting={from:pos.y,to,t:0};
    refresh();
  }
  function streetLevel(){
    if(level!==1||lifting)lift(1);
    level=1;lifting=null;flying=driving=false;rideTo=null;pos.y=1.61;
    if(!clear(pos.x,pos.z)){
      const [x,z]=stopAt(pos);pos.set(x,1.61,z);
    }
  }
  function drive(id){
    streetLevel();
    const points=id?taxiPath(pos,byId[id]):[stopAt(pos)];
    const [x,z]=points.shift();
    keys.clear();pos.set(x,1.28,z);yaw=x>0?Math.PI/2:-Math.PI/2;pitch=.013;fov=71;
    driving=true;target=null;hover=false;
    route=points.map(([a,b])=>new V(a,1.28,b)).filter((v,i)=>i>0||pos.distanceTo(v)>.02);
    if(route.length)aimAt(route[0]);
    if(id){
      rideTo=id;
      if(reduced||!route.length)travel(id,true);
    }
    refresh();
  }
  // The left thumb steers independently of a look gesture on the canvas.
  const pad=document.createElement("div"),stick=document.createElement("span");
  pad.className="land-steer";pad.append(stick);pad.setAttribute("aria-label","Move");
  canvas.after(pad);
  let touch=null;
  function steer(e){
    if(touch!==e.pointerId)return;
    const box=pad.getBoundingClientRect();
    const x=e.clientX-box.left-box.width*.5,y=e.clientY-box.top-box.height*.5;
    const gain=Math.min(1,31/Math.max(.1,Math.hypot(x,y)));
    stick.style.transform="translate("+x*gain+"px,"+y*gain+"px)";
    for(const [k,v] of [["a",-x],["d",x],["w",-y],["s",y]]){
      if(v*gain>10)keys.add(k);else keys.delete(k);
    }
    refresh();
  }
  pad.onpointerdown=e=>{
    canvas.focus({preventScroll:true});pad.setPointerCapture(e.pointerId);touch=e.pointerId;steer(e);
  };
  pad.onpointermove=steer;
  pad.onpointercancel=pad.onpointerup=pad.onlostpointercapture=e=>{
    if(touch!==e.pointerId)return;
    touch=null;keys.clear();stick.style.transform="";
  };
  const flight=document.createElement("div");flight.className="land-flight";
  const labels=places.map(p=>{
    const b=document.createElement("button");b.type="button";b.textContent=p.name;
    b.onclick=()=>{travel(p.id,true);canvas.focus({preventScroll:true});};
    b.style.setProperty("--district","#"+p.color.toString(16).padStart(6,"0"));flight.append(b);
    return b;
  });
  flight.hidden=true;canvas.after(flight);
  function aerial(){
    flight.hidden=!flying;
    if(!flying)return;
    for(const [i,p] of places.entries()){
      const pt=new V(p.x,0,p.z-p.side*4).project(camera),b=labels[i];
      b.hidden=pt.z>1||pt.z< -1||Math.abs(pt.x)>.96||Math.abs(pt.y)>.94;
      const separation=Math.max(45,4.93*canvas.clientHeight/(Math.tan(camera.fov*Math.PI/360)*pos.y));
      b.style.width=(separation-3)+"px";b.title=p.name;
      b.style.left=((pt.x+1)*50)+"%";b.style.top=((1-pt.y)*50)+"%";
    }
  }
  const landing=places.map(p=>({name:"Drop in · "+p.name,fromSky:true,place:p.id}));
  function destination(){
    const ground=ray.ray.intersectPlane(floor,new V())||pos;
    let index=0,best=Infinity;
    for(const [i,p] of places.entries()){
      const distance=Math.hypot(ground.x-p.x,ground.z-p.z);
      if(distance<best){best=distance;index=i;}
    }
    return landing[index];
  }
  const markers=new Map();
  const strip=new T.BoxGeometry(3.08,.032,.14);
  const lit=new T.MeshBasicMaterial({color:new T.Color(0xffac4c).multiplyScalar(4)});
  for(const p of places){
    const light=new T.Mesh(strip,lit);
    light.position.set(p.x,.024,p.z+p.side*.57);light.visible=false;
    scene.add(light);markers.set(p.id,light);
  }
  let maquette;
  function displayProject(project,items,open){
    release(maquette);
    if(project?.members.length){
      maquette=build(project.members);
      maquette.scale.multiplyScalar(1.24);
      const bounds=new T.Box3().setFromObject(maquette);
      maquette.position.set(2.83,.99-bounds.min.y,12.87);
      maquette.rotation.y=Math.PI;
      scene.add(maquette);
    }
    const jobs=stations.filter(s=>s.place==="studio");
    const label={title:project?.name||"Start a project",match:project?.description||"Open the studio",byline:"Studio",stills:[],studio:open};
    for(const [i,s] of jobs.entries()){
      s.queue=i===0?[label]:i===1?items.filter(i=>i.thumb):items.slice();
      s.show(s.queue[0]||label);
    }
    focus=null;refresh(true);
  }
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
    if(!s?.sample&&!s?.drawer)return;
    s.open=!s.open;
    refresh();
  }
  function fly() {
    reset();flying=true;pos.set(0,79,13);yaw=0;pitch=-1.47;fov=70;refresh();
  }
  function travel(id,instant=false) {
    const p=byId[id];
    if(!p)return;
    const eye=new V(p.x,1.61,p.z-p.side*(id==="workshop"?1.53:.81));
    const side=id==="workshop"||id==="cinema"||id==="gallery"?0:(p.lot%2?1:-1)*1.06;
    const look=new V(p.x+side*p.side,1.36,p.z-p.side*5.46);
    if(instant){reset();pos.copy(eye);aimAt(look);if(id==="gallery")fov=81;refresh();}
    else visit({eye,pos:look,door:true});
  }
  function shelves(id){
    const room=byId[id];
    const [x,z]=shelfPosition(id);
    const [eyeX,eyeZ]=room.point(x,id==="workshop"?-1.58:-.98);
    const [lookX,lookZ]=room.point(x,z+.17);
    reset();
    pos.set(eyeX,1.61,eyeZ);
    aimAt(new V(lookX,2,lookZ));
    const needed=Math.max(2.55/camera.aspect,2.68);
    fov=clamp(360/Math.PI*Math.atan(needed/(2*Math.abs(eyeZ-lookZ)))/effectiveFov(1),50,82);
    refresh();
  }
  function visit(spot) {
    streetLevel();
    keys.clear();hover=false;
    const end=(spot?.eye||entry).clone();
    // Stand far enough back to include both edges of the physical screen.
    fov=spot&&!spot.door?53:65;
    const display=spot?.sheet&&spot.print;
    if(display){
      const room=byId[spot.place];
      const needed=Math.max(display[5]/Math.max(.25,camera.aspect),display[6]+.83);
      const distance=Math.max(2.53,needed*.73);
      end.z=display[2]+room.side*Math.min(6.94,distance);
      fov=clamp(360/Math.PI*Math.atan(.58*needed/Math.abs(end.z-display[2]))/effectiveFov(1),42,82);
    }
    route=path(pos,end);target=spot?.pos||shopView;
    if(display)target=target.clone().add(new V(0,-.23,0));
    if(reduced||!route.length){
      pos.copy(end);aimAt(target);route=[];target=null;
    }
    if(!route.length){
      camera.position.copy(pos);camera.rotation.set(pitch,yaw,0,"YXZ");camera.updateMatrixWorld();
    }
    refresh();
  }
  let playing;
  async function playHere(s,url){
    const prev=playing;
    prev?.stopVideo?.();
    if(prev===s)return;
    const video=document.createElement("video");
    video.playsInline=true;video.src=url;
    const original=s.face.material.map;
    const playback=art(1280,960,()=>{});
    s.face.material.map=playback;
    if(s.face.material.emissiveMap)s.face.material.emissiveMap=playback;
    s.stopVideo=()=>{
      if(playing!==s)return;
      playing=null;video.pause();video.removeAttribute("src");video.load();
      s.face.material.map=original;
      if(s.face.material.emissiveMap)s.face.material.emissiveMap=original;
      playback.dispose();s.stopVideo=null;focus=null;refresh();
    };
    playing=s;
    video.onended=video.onerror=s.stopVideo;
    const frame=()=>{
      if(playing!==s||video.paused)return;
      const ctx=playback.image.getContext("2d");
      const scale=Math.min(1280/video.videoWidth,960/video.videoHeight);
      const w=video.videoWidth*scale,h=video.videoHeight*scale;
      ctx.fillStyle="#071115";ctx.fillRect(0,0,1280,960);
      ctx.drawImage(video,(1280-w)/2,(960-h)/2,w,h);playback.needsUpdate=true;
      refresh();
      if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(frame);else requestAnimationFrame(frame);
    };
    try{
      await video.play();
      if(playing===s){frame();focus=null;refresh();}
    }catch{if(playing===s){s.stopVideo();onPick(s.item,s);}}
  }
  function reset() {
    route=[];target=null;keys.clear();hover=false;
    level=1;lifting=null;flying=driving=false;rideTo=null;pos.copy(start);yaw=-.845;pitch=.045;fov=65;refresh();
  }
  const doors=places.map(p=>({door:true,place:p.id,name:"Enter "+(p.id==="workshop"?"workshop":p.name),
    box:new T.Box3().setFromCenterAndSize(new V(p.x,1.61,p.z),new V(3.14,3.22,.28))}));
  const exitCab={name:"Step out"},elevator={name:"Call lift"};
  const floors=levelNames.map(name=>({name:name+"  /  Lift"}));
  let current=null;
  function hit(v){
    ray.setFromCamera(v,camera);
    if(lifting)return null;
    if(driving)return exitCab;
    if(flying)return destination();
    if(Math.abs(pos.x)>29.6&&Math.abs(pos.z-liftZ)<1.54)return elevator;
    if(level!==1)return floors[level];
    const origin=ray.ray.origin;
    let choice,dist=Infinity;
    const active=roomAt(pos.x,pos.z);
    if(!active){
      for(const door of doors) {
        const dest=byId[door.place];
        if((pos.z-dest.z)*dest.side<0||Math.abs(pos.z-dest.z)>9)continue;
        const p=ray.ray.intersectBox(door.box,new V());
        if(!p)continue;
        const d=p.distanceTo(origin);
        if(d<dist){dist=d;choice=door;}
      }
      return choice;
    }
    return set.pick(ray);
  }
  function activate(s) {
    if(s===exitCab){streetLevel();fov=65;refresh();}
    else if(s===elevator||floors.includes(s))liftMenu();
    else if(s?.fromSky)travel(s.place,true);
    else if(s?.door)travel(s.place);
    else if(!s)return;
    else if(s.activate)s.activate();
    else if(s.item.studio)s.item.studio();
    else onPick(s.item,s);
  }
  function tick(now) {
    handle=0;
    if(!visible||paused||document.hidden||contextLost)return;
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
    if(lifting){
      lifting.t=Math.min(1,lifting.t+dt*.45);
      const u=T.MathUtils.smoothstep(lifting.t,0,1);
      pos.y=T.MathUtils.lerp(lifting.from,1.61+levels[lifting.to],u);
      if(u>=1){level=lifting.to;lifting=null;}
    }else if(keys.size){
      rideTo=null;
      route=[];target=null;hover=false;
      const speed=dt*(flying?21:driving?9.75:keys.has("shift")?4.2:2.38)/Math.max(1,Math.hypot(right,forward));
      const x=pos.x+speed*(right*Math.cos(yaw)-forward*Math.sin(yaw));
      const z=pos.z-speed*(right*Math.sin(yaw)+forward*Math.cos(yaw));
      if(flying) {
        pos.x=clamp(x,-38,38);pos.z=clamp(z,-39,62);
      }else if(driving){
        if(roadClear(x,pos.z))pos.x=x;
        if(roadClear(pos.x,z))pos.z=z;
      }else if(level!==1){
        if(upstairs(x,pos.z,level))pos.x=x;
        if(upstairs(pos.x,z,level))pos.z=z;
        pos.y=1.61+elevation(pos.x,level);
      }else{
        pos.y=1.61;
        if(clear(x,pos.z))pos.x=x;
        if(clear(pos.x,z))pos.z=z;
      }
    }
    if(route.length) {
      const step=route[0],distance=pos.distanceTo(step);
      pos.lerp(step,Math.min(1,dt*(driving?9.7:3.7)/Math.max(.001,distance)));
      if(pos.distanceTo(step)<.01)route.shift();
      const look=route.length>1||distance>1.68?step:target;
      if(look&&Math.hypot(pos.x-look.x,pos.z-look.z)>.08)aimAt(look,1-Math.exp(-dt*6));
      if(!route.length&&rideTo)travel(rideTo);
    }else if(target){
      aimAt(target,1-Math.exp(-dt*8));
      if(Math.abs(oldYaw-yaw)<.0003){aimAt(target);target=null;}
      dirty=true;
    }
    const moved=pos.distanceTo(old);
    bob+=moved*7;
    camera.position.copy(pos);
    const rz=pos.z-nearestStreet(pos.z);
    if(level===1&&!flying&&!lifting)camera.position.y-=.106*(Math.abs(pos.x)>27?1:T.MathUtils.smoothstep(rz,1.51,1.76)*(1-T.MathUtils.smoothstep(rz,7.22,7.5)));
    const inside=level===1&&!flying&&!driving&&!lifting?roomAt(pos.x,pos.z):null;
    if(inside!==current){
      current=inside;arrived(current?.id||null);
    }
    if(moved&&!reduced&&!flying&&!driving&&!lifting)camera.position.y+=.018*Math.sin(bob);
    camera.rotation.set(pitch,yaw,0,"YXZ");camera.updateMatrixWorld();
    set.furnish(inside);
    set.animate(dt);
    camera.aspect=w/h;camera.fov=effectiveFov(fov);
    const raising=terminal.update(dt,w,h);
    camera.updateProjectionMatrix();aerial();
    // The prompt and the click must select exactly the same object.
    const pick=route.length||terminal.active?null:hit(hover?pointer:center);
    canvas.style.cursor=pick?"pointer":"grab";
    if(pick!==focus||moved) {
      focus=pick;
      const text=!pick?.item?pick?.name||"":pick.queue.length>1?
        pick.name+"   /   "+pick.queue.length+" posts":pick.name===pick.item.title?
        pick.name:pick.name+"   /   "+pick.item.title;
      prompt(text,pick?()=>activate(pick):null,pick?.item?pick:null);
    }
    let moving=false;
    for(const s of stations){
      if(!s.item||(!s.sample&&!s.drawer)||s.phase===Number(s.open))continue;
      const amount=reduced?1:dt*1.45;
      s.phase=clamp(s.phase+(s.open?amount:-amount),0,1);
      s.move(T.MathUtils.smoothstep(s.phase,0,1));
      renderer.shadowMap.needsUpdate=true;moving=true;
    }
    if(playing&&playing.pos.distanceTo(pos)>10)playing.stopVideo();
    set.timer(time,pos);
    crowd.update(time,pos,settings.rain);
    cab.visible=driving;cab.position.copy(camera.position);cab.rotation.copy(camera.rotation);
    audio.update(pos,yaw,false,settings.rain,crowd.source);
    draw(camera,time,dirty||!!moved||yaw!==oldYaw,settings);
    dirty=false;
    if(raising||!reduced||keys.size||route.length||target||moving||lifting)schedule();
  }
  function point(e) {
    const r=canvas.getBoundingClientRect();
    pointer.set((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
  }
  const fingers=new Map();
  let pinch;
  function effectiveFov(value){
    return value*(1+clamp(1.13-camera.aspect,0,.7)*.35);
  }
  function zoom(value,at=center){
    const next=clamp(value,10,82);
    const angle=f=>Math.tan(effectiveFov(f)*Math.PI/360);
    const offset=n=>Math.atan(n*angle(fov))-Math.atan(n*angle(next));
    if(!flying){
      yaw-=offset(at.x*camera.aspect);
      pitch=clamp(pitch+offset(at.y),-1.37,1.39);
    }
    fov=next;refresh();
  }
  const span=()=>{const [a,b]=fingers.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));};
  canvas.onpointerdown=e=>{
    if(e.button!==0)return;
    canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(fingers.size>=2){
      drag=null;hover=false;pinch=span();return;
    }
    drag={x:e.clientX,y:e.clientY,yaw,pitch};route=[];target=null;rideTo=null;
  };
  canvas.onpointermove=e=>{
    if(fingers.has(e.pointerId))fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(fingers.size>1){
      const [a,b]=fingers.values(),distance=span();
      point({clientX:(a.x+b.x)/2,clientY:(a.y+b.y)/2});
      zoom(fov*pinch/distance,pointer);pinch=distance;return;
    }
    point(e);hover=!drag&&e.pointerType==="mouse";
    if(drag){
      const gain=.005*Math.min(1,fov/55);
      if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return;
      drag.moved=true;
      yaw=drag.yaw+look.yaw(e.clientX-drag.x)*gain;
      pitch=clamp(drag.pitch+look.pitch(e.clientY-drag.y)*gain,flying?-1.56:-1.37,flying?-.49:1.39);
      refresh();
    }else schedule();
  };
  canvas.onpointerleave=e=>{
    if(e.relatedTarget?.closest?.(".land-prompt"))return;
    hover=false;refresh();
  };
  canvas.onpointercancel=e=>{fingers.delete(e.pointerId);drag=null;};
  canvas.onpointerup=e=>{
    if(!fingers.delete(e.pointerId)||!drag)return;
    const click=!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6;drag=null;
    if(!click)return;
    point(e);
    const s=hit(pointer);
    if(level!==1&&!lifting&&s!==elevator){
      const plane=new T.Plane(new V(0,1,0),-elevation(pos.x,level));
      const to=ray.ray.intersectPlane(plane,new V());
      if(to&&upstairs(to.x,to.z,level)){
        to.y=1.61+elevation(to.x,level);
        route=[to];if(reduced){pos.copy(to);route=[];}
      }
      refresh();return;
    }
    if(s){activate(s);return;}
    if(s===null)return;
    const p=ray.ray.intersectPlane(floor,new V());
    if(!p)return;
    p.y=1.61;
    route=path(pos,p);
    if(reduced&&route.length){pos.copy(p);route=[];}
    hover=false;refresh();
  };
  canvas.oncontextmenu=e=>{
    point(e);
    const spot=hit(pointer);
    if(!spot?.item||spot.item.studio||spot.item.destination)return;
    e.preventDefault();drag=null;
    operate("request",spot);
  };
  canvas.onwheel=e=>{
    e.preventDefault();point(e);hover=true;
    const delta=e.deltaY*(e.deltaMode?18:e.ctrlKey?6:1);
    zoom(fov*Math.exp(clamp(delta*.002,-.32,.32)),pointer);
  };
  canvas.onkeydown=e=>{
    const k=e.key.toLowerCase();
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    if(["+","=","-","0"].includes(k)){
      e.preventDefault();e.stopPropagation();zoom(k==="0"?65:fov*(k==="-"?1.25:.8));return;
    }
    if(["w","a","s","d","shift","arrowup","arrowdown","arrowleft","arrowright","e","enter"].includes(k)){
      e.preventDefault();e.stopPropagation();
      if(k==="e"||k==="enter"){
        if(!e.repeat&&!lifting&&focus)activate(focus);
      }else keys.add(k);
      refresh();
    }
  };
  canvas.onkeyup=e=>keys.delete(e.key.toLowerCase());
  canvas.onblur=()=>keys.clear();
  function active() {
    keys.clear();
    if(paused||!visible||document.hidden)playing?.stopVideo();
    audio.update(pos,yaw,paused||!visible||document.hidden);
    refresh();
  }
  let contextLost=false;
  canvas.addEventListener("webglcontextlost",e=>{
    e.preventDefault();contextLost=true;active();
  });
  canvas.addEventListener("webglcontextrestored",()=>{
    contextLost=false;last=0;refresh(true);
  });
  document.addEventListener("visibilitychange",active);
  new IntersectionObserver(([e])=>{
    visible=e.isIntersecting;
    if(visible&&document.activeElement===document.body&&/^#lands(?:\/|$)/i.test(location.hash))
      canvas.focus({preventScroll:true});
    active();
  }).observe(canvas);
  new ResizeObserver(()=>refresh()).observe(canvas);
  return {stations,reset,playHere,fly,visit,shelves,drive,lift,weather,settings,look,travel,manipulate,sound:audio.toggle,displayProject,
    highlight(ids){
      for(const [id,m] of markers)m.visible=ids.includes(id);
      labels.forEach((b,i)=>b.classList.toggle("found",ids.includes(places[i].id)));
      refresh();
    },
    storefronts(){
      places.forEach((p,i)=>{
        if(p.collection){
          p.relabel?.(p.name);labels[i].textContent=p.name;doors[i].name="Enter "+p.name;
        }
      });refresh();
    },
    room(){return current?.id;},
    pose(){return lifting||flying||driving?null:{x:pos.x,z:pos.z,yaw,pitch,level};},
    restore(saved){
      if(![saved.x,saved.z,saved.yaw,saved.pitch].every(Number.isFinite)||
          ![0,1,2].includes(saved.level))return;
      if(saved.level===1?!clear(saved.x,saved.z):!upstairs(saved.x,saved.z,saved.level))return;
      reset();level=saved.level;
      pos.set(saved.x,1.61+elevation(saved.x,level),saved.z);
      yaw=saved.yaw;pitch=clamp(saved.pitch,-1.4,1.4);refresh();
      return level===1?roomAt(saved.x,saved.z)?.id:null;
    },
    terminal(form,id){
      if(!form){terminal.end();refresh();return;}
      keys.clear();route=[];target=null;hover=false;rideTo=null;drag=null;
      const angle=terminal.begin(form,byId[id],pos);
      if(angle!==undefined){yaw=angle;pitch=0;fov=65;}
      refresh();
    },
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

export function examine(canvas,object){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(36,1,.01,80);
  lights(scene);
  const piece=object.holder.clone(),group=new T.Group();
  const bounds=new T.Box3().setFromObject(piece),size=bounds.getSize(new V()).length();
  piece.position.sub(bounds.getCenter(new V()));
  group.add(piece);group.scale.setScalar(1/Math.max(.001,size));scene.add(group);
  let yaw=.46,tilt=.33,drag;
  function paint(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;camera.updateProjectionMatrix();
    const length=Math.max(1.67,1.67/camera.aspect);
    camera.position.set(Math.sin(yaw)*Math.cos(tilt),Math.sin(tilt),Math.cos(yaw)*Math.cos(tilt)).multiplyScalar(length);
    camera.lookAt(0,0,0);renderer.render(scene,camera);
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,yaw,tilt};};
  canvas.onpointermove=e=>{if(drag){
    yaw=drag.yaw-(e.clientX-drag.x)*.012;tilt=clamp(drag.tilt+(e.clientY-drag.y)*.012,-1.5,1.5);paint();
  }};
  canvas.onpointerup=canvas.onpointercancel=()=>drag=null;
  const ro=new ResizeObserver(paint);ro.observe(canvas);paint();
  // The clone shares the main scene's geometry and textures.
  return ()=>{ro.disconnect();renderer.dispose();renderer.forceContextLoss();};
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
