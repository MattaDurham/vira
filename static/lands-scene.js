/* The skyline follows the camera. Buildings, print racks and their reflections
   are actual scene geometry, so movement works all the way down to the street. */
import * as T from "./vendor/three.module.js";
import {parts, model} from "./lands-models.js";

const tau = 2*Math.PI, up = new T.Vector3(0,1,0);
const clamp = T.MathUtils.clamp;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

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

function art(w,h,paint) {
  const canvas=document.createElement("canvas");
  canvas.width=w;canvas.height=h;
  paint(canvas.getContext("2d"));
  const t=new T.CanvasTexture(canvas);
  t.anisotropy=4;t.colorSpace=T.SRGBColorSpace;
  return t;
}

function city(scene,request) {
  const load=name=>{
    const t=new T.TextureLoader().load(new URL("./lands-art/"+name+".webp",import.meta.url).href,request);
    t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=4;
    t.userData.shared=true;
    return t;
  };
  const ground=load("ground"),wall=load("facade"),sky=load("sky");
  sky.wrapT=T.ClampToEdgeWrapping;sky.repeat.x=2;sky.offset.x=.18;
  const horizon=new T.Mesh(new T.CylinderGeometry(142,142,156,96,1,true),
    new T.MeshBasicMaterial({map:sky,side:T.BackSide,fog:false}));
  scene.add(horizon);
  const halo=art(128,128,c=>{
    const grad=c.createRadialGradient(64,64,0,64,64,64);
    ["#ffffff","#ffffff74","#ffffff27","#ffffff09","#ffffff00"].forEach((v,i)=>grad.addColorStop([0,.08,.27,.62,1][i],v));
    c.fillStyle=grad;c.fillRect(0,0,128,128);
  });
  halo.userData.shared=true;
  function glow(parent,x,y,z,color,size) {
    const bulb=new T.Sprite(new T.SpriteMaterial({map:halo,color,blending:T.AdditiveBlending,depthWrite:false}));
    bulb.scale.setScalar(size);bulb.position.set(x,y,z);parent.add(bulb);
  }
  let seed=859;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const cube=new T.BoxGeometry(),pipe=new T.CylinderGeometry(1,1,1,16);
  const bins=new Map();
  function solid(map,color,x,y,z,w,h,d,geo=cube,angle=0) {
    const key=(map?.id||0)+"-"+geo.id;
    if(!bins.has(key)) bins.set(key,{map,geo,list:[]});
    const m=new T.Matrix4().makeRotationZ(angle).scale(new T.Vector3(w,h,d)).setPosition(x,y,z);
    bins.get(key).list.push([m,new T.Color(color)]);
  }
  const iron=0x283638, amber=0xff963d, mint=0x87e9fa;
  const towers=new T.Group();scene.add(towers);
  // Service towers with setbacks, exterior piping, lit stairwells and antennae.
  for(let i=-5;i<=5;i++) for(let j=-5;j<=5;j++) {
    if(Math.hypot(i,j)<2.6 || (j<0 && Math.abs(i)<=-j*.81)) continue;
    const x=i*16+rand()*2,z=j*16+rand()*2,w=7+rand()*5,d=7+rand()*4;
    const h=rand()**2*22+(j<0?0:5), tint=rand()>.5?0xadcac9:0xe9c997;
    const light=rand()<.55?amber:mint;
    for(let k=h;k>-23;k-=10) solid(wall,tint,x,k-5,z,w,10,d);
    solid(ground,0x9bacb3,x,h,z,w+.2,.26,d+.2);
    solid(wall,tint,x+1,h+.95,z,w*.46,2,d*.53);
    for(let v=0;v<4;v++) {
      const px=x-w/2+.4+v*.24;
      solid(null,iron,px,h-9,z+d/2,.1,19,.1,pipe);
    }
    solid(null,light,x,h-.28,z+d/2+.1,w*.54,.064,.07);
    solid(null,iron,x,h+3,z,.054,6,.054,pipe);
    solid(null,0xff3120,x,h+6,z,.09,.15,.09);
    if(Math.abs(i)+Math.abs(j)<6) {
      glow(towers,x,h+6,z,0xff4625,2.5);
      glow(towers,x,h-.22,z+d/2+.23,light,6);
    }
  }
  const street=new T.Group();scene.add(street);
  for(const side of [-1,1]) {
    for(let j=-4;j<=4;j++) {
      const x=side*13,z=j*4;
      solid(ground,0x72808f,x,.22,z,.48,.44,4);
      solid(null,iron,x,.68,z,.08,1.36,.08,pipe);
      solid(null,0xe9995d,x-side*.25,.26,z,.02,.076,2);
    }
    for(const y of [.76,1.23]) solid(null,iron,side*13,y,0,.08,.08,32);
    for(const z of [-10,0,10]) {
      const x=side*12,light=side<0?amber:mint;
      solid(null,iron,x,3,z,.09,6,.09,pipe);
      solid(null,iron,x-side,6,z,2.3,.094,.18);
      solid(null,light,x-side*1.56,5.91,z,1.18,.09,.32);
      glow(street,x-side*1.6,5.8,z,light,5.3);
    }
    // Suspended utility lines.
    for(let i=0;i<5;i++) {
      const y=8+i*.34, x=side*(8+i);
      const curve=new T.CatmullRomCurve3([-24,-12,0,12,24].map((z,j)=>
        new T.Vector3(x,y+(j%2?-2-rand():1),z)));
      street.add(new T.Mesh(new T.TubeGeometry(curve,48,.026,5),new T.MeshBasicMaterial({color:0x0c1719})));
    }
  }
  for(const {geo,map,list} of bins.values()) {
    const mesh=new T.InstancedMesh(geo,new T.MeshBasicMaterial({map}),list.length);
    list.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c);});
    towers.add(mesh);
  }
  const rainPoints=[];
  for(let i=0;i<2100;i++){
    const x=rand()*42-21,y=rand()*24,z=rand()*42-21;
    rainPoints.push(x,y,z,x+.029,y-.18-rand()*.2,z);
  }
  const drops=new T.BufferGeometry();
  drops.setAttribute("position",new T.Float32BufferAttribute(rainPoints,3));
  const rain=new T.LineSegments(drops,new T.LineBasicMaterial({color:0xb2d7e2,transparent:true,opacity:.145,depthWrite:false}));
  scene.add(rain);
  // Half-resolution planar reflection with waviness driven by surface detail.
  const mirror=new T.WebGLRenderTarget(640,400), reflected=new T.PerspectiveCamera();
  const floor=new T.Mesh(new T.PlaneGeometry(36,36),new T.ShaderMaterial({
    uniforms:{paving:{value:ground},reflection:{value:mirror.texture}},
    vertexShader:`varying vec4 clip; varying vec3 world;
      void main(){world=(modelMatrix*vec4(position,1.)).xyz;
        clip=projectionMatrix*viewMatrix*vec4(world,1.);gl_Position=clip;}`,
    fragmentShader:`varying vec4 clip; varying vec3 world; uniform sampler2D paving,reflection;
      void main(){
        vec2 p=world.xz/7.;
        vec3 stone=texture2D(paving,p).rgb;
        float grain=texture2D(paving,p*3.).r;
        vec2 uv=.5+vec2(.5,-.5)*clip.xy/clip.w;
        uv.y+=clamp((grain-.05)*.34,-.02,.04);
        uv.x+=.023*(stone.b-.05);
        float fresnel=pow(1.-normalize(cameraPosition-world).y,3.);
        vec3 r=texture2D(reflection,uv).rgb;
        vec3 color=stone*vec3(.27,.45,.54)+r*(.08+fresnel*.58)*smoothstep(.006,.068,stone.b);
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
  }));
  floor.rotation.x=-Math.PI/2;scene.add(floor);
  let previous="";
  return {wall,ground,glow,draw(renderer,camera,aim,clock,dirty) {
    rain.position.y=-((clock*10)%12);rain.position.x=-rain.position.y*.11;
    const pos=camera.position;
    const key=[...pos,...aim,camera.aspect].join();
    if(key!==previous || dirty) {
      previous=key;
      reflected.copy(camera);
      reflected.position.y=-pos.y;reflected.lookAt(aim.x,-aim.y,aim.z);
      horizon.position.copy(reflected.position);
      floor.visible=rain.visible=false;
      mirror.setSize(Math.min(900,Math.ceil(530*camera.aspect)),530);
      renderer.setRenderTarget(mirror);renderer.render(scene,reflected);renderer.setRenderTarget(null);
      floor.visible=rain.visible=true;
    }
    horizon.position.copy(pos);
    renderer.render(scene,camera);
  }};
}

function slab(g,map,color,x,y,z,w,h,d) {
  const m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshBasicMaterial({map,color}));
  m.position.set(x,y,z);g.add(m);return m;
}
function tower(g,env,i,entry) {
  const h=[5.6,6.2,5,3.6,3.25][i],c=[0xffa454,0xa0e5ec,0xf26140,0x83cbe7,0xfedeb3][i];
  const iron=0x273232;
  function stack(x,y,z,r,height,map,col) {
    const m=new T.Mesh(new T.CylinderGeometry(r,r,height,32),new T.MeshBasicMaterial({map,color:col}));
    m.position.set(x,y,z);g.add(m);
  }
  const sign=art(800,180,ctx=>{
    ctx.fillStyle="#0b181a";ctx.fillRect(0,0,800,180);
    ctx.fillStyle=ctx.shadowColor="#"+c.toString(16);ctx.shadowBlur=13;
    ctx.font="100px Impact, sans-serif";ctx.textAlign="center";
    ctx.fillText(entry.title.toUpperCase(),400,128,740);
    ctx.fillStyle="#15151466";
    for(let y=0;y<180;y+=5) ctx.fillRect(0,y,800,1);
  });
  const dir=i%2?1:-1;
  const tint=[0xd1b795,0x9ccfd5,0xf4b194,0xaabcce,0xd1b594][i];
  slab(g,env.wall,tint,-dir*.75,h/2,0,4.4,h,4.4);
  slab(g,env.ground,0x93b1b8,-dir*.75,h,0,4.6,.24,4.65);
  slab(g,env.wall,tint,-dir*1.4,h+.72,-.9,2.76,1.46,1.97);
  const height=h+[2,0,3,1.6,.55][i];
  stack(2*dir,height/2,-.74,1.5,height,env.wall,tint);
  for(let j=0;j<7;j++) stack(2*dir,height-j*.19,-.74,1.52,.065,null,j===1?c:iron);
  for(let j=0;j<=i+1;j++) {
    const x=dir*(1.17+j*.25);
    stack(x,height*.56,1.04,.11,height*1.12,env.ground,tint);
    stack(x,height*1.1,1.04,.14,.07,null,c);
  }
  for(let j=0;j<=i+1;j++) {
    const x=-dir*(.38+j*.41),rise=1.2+(j*3+i)%4;
    stack(x,h+rise*.5,0,.045,rise,null,iron);
    stack(x,h+rise,0,.067,.17,null,0xff5230);
    env.glow(g,x,h+rise,0,0xff5320,1.8);
  }
  slab(g,null,c,-dir*.75,h-.13,2.27,4.4,.055,.04);
  slab(g,null,c,-dir*2.99,h-.13,0,.04,.055,4.4);
  for(let n=0;n<4;n++) slab(g,null,iron,-dir*(2.73-n*.14),h*.5,2.27,.092,h,.12);
  slab(g,sign,0xffffff,-dir*.45,h-.85,2.44,4.12,.92,.09);
  env.glow(g,dir*2,height,-.74,c,4.6);
  env.glow(g,-dir*.45,h-1,2.6,c,4.7);
}

function poster(entry,i,request) {
  const paper=["#d2bf97","#88b2b3","#bd6044","#c8c9b9"][i%4];
  const texture=art(576,800,ctx=>{
    ctx.fillStyle=paper;ctx.fillRect(0,0,576,800);
    const ink="#161d1e";
    ctx.fillStyle=ink;
    ctx.fillRect(28,32,520,58);ctx.fillRect(28,713,520,5);
    ctx.fillStyle=paper;ctx.font="bold 29px monospace";
    ctx.fillText(String(i+1).padStart(2,"0")+" / "+entry.byline.toUpperCase(),40,71,480);
    ctx.fillStyle=ink;
    function lines(txt,y,font,dy,max) {
      ctx.font=font;
      let line="";
      for(const word of txt.split(/\s+/)) {
        if(line && ctx.measureText(line+" "+word).width>517) {
          ctx.fillText(line,28,y,518);y+=dy;line="";
          if(!--max) return y;
        }
        line+=(line?" ":"")+word;
      }
      ctx.fillText(line,28,y,518);return y+dy;
    }
    const end=lines(entry.title.toUpperCase(),175,"900 74px Impact, sans-serif",76,4);
    lines(entry.match||entry.blurb||entry.tags?.join(" / ")||"",end-17,"bold 28px Georgia",35,Math.max(1,Math.floor((730-end)/35)));
    ctx.font="bold 25px monospace";
    ctx.fillText((entry.images?.[0]?.matched?entry.images[0].at:"")||entry.origin||entry.byline,28,758,350);
    for(let n=0;n<28;n++) ctx.fillRect(401+n*5,730,n%3+1,37);
    // Ink abrasion and the shadow along a paper fold.
    ctx.fillStyle="rgba(20,14,12,.14)";
    for(let n=0;n<16000;n++) ctx.fillRect(Math.random()*576,Math.random()*800,Math.random()*3,1);
    ctx.fillRect(0,392,576,2);
  });
  if(entry.thumb) {
    const photo=new Image();
    photo.onload=()=>{
      const ctx=texture.image.getContext("2d");
      const scale=Math.min(520/photo.width,470/photo.height);
      const w=photo.width*scale,h=photo.height*scale;
      ctx.fillStyle=paper;ctx.fillRect(20,98,536,609);
      ctx.fillStyle="#161d1e";ctx.font="900 60px Impact, sans-serif";
      ctx.fillText(entry.title.toUpperCase().slice(0,34),28,185,520);
      ctx.fillStyle="#101719";ctx.fillRect(28,224,520,470);
      ctx.drawImage(photo,288-w/2,459-h/2,w,h);
      texture.needsUpdate=true;request();
    };
    photo.src=entry.thumb;
  }
  return texture;
}
function exhibit(g,entry,i,env,request) {
  for(const x of [-1.08,1.08]) {
    slab(g,null,0x233233,x,1.94,0,.077,3.88,.11);
    slab(g,env.ground,0x8a8d91,x,.13,0,.41,.26,.85);
  }
  slab(g,env.ground,0x869296,0,2.14,0,2.73,3.27,.14);
  const paper=poster(entry,i,request);
  for(const s of [-1,1]) {
    const face=new T.Mesh(new T.PlaneGeometry(2.12,2.95),new T.MeshBasicMaterial({map:paper}));
    face.position.set(.04,2.12,s*.081);face.rotation.set(0,s<0?Math.PI:0,.022*Math.sin(i+1));
    g.add(face);
    for(const x of [-.82,.82]) {
      slab(g,null,0xb89f72,x,3.57,s*.091,.36,.106,.01).rotation.z=x*.21;
    }
  }
  slab(g,null,0x1e2929,0,3.84,0,2.89,.13,.58);
  slab(g,null,0xffdaa0,0,3.76,.245,2.58,.053,.052);
  for(const x of [-1,1]) env.glow(g,x,3.73,.28,0xffc581,.88);
}
export function createScene(canvas, onPick, walkingChanged) {
  const renderer = new T.WebGLRenderer({canvas,antialias:true,alpha:false});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.08,240);
  scene.background=new T.Color(0x102224);
  scene.fog=new T.FogExp2(0x18383c,.014);
  const env=city(scene,request);
  const ray=new T.Raycaster(), pointer=new T.Vector2(), keys=new Set();
  let world=null, targets=[], home=true, walking=false, yaw=0, tilt=.77, zoom=1;
  let visible=false, paused=false, frame=0, last=0, anim=0, clock=0, drag=null;
  let mobile=false, width=1,height=1, travel=0;
  const position=new T.Vector3(),focus=new T.Vector3(), look=new T.Vector3();
  const eye=new T.Vector3(), aim=new T.Vector3(), player=new T.Vector3();
  const project=new T.Vector3();
  function show(entries,isHome) {
    if(world) {
      scene.remove(world);dispose(world);world.clear();
    }
    home=isHome;targets=[];
    world=new T.Group();scene.add(world);
    const cols=mobile?2:4;
    const spots=mobile?[[0,-9],[-4.65,0],[4.65,0],[-4,8],[4,8]]:
      [[0,0],[-9,-7],[9,-6],[-8,6],[8,7]];
    entries.forEach((entry,i) => {
      const g=new T.Group();world.add(g);
      if(home) {
        const [x,z]=spots[i];g.position.set(x,0,z);
        tower(g,env,i,entry);
      } else {
        const rows=Math.ceil(entries.length/cols), row=Math.floor(i/cols);
        const count=Math.min(cols,entries.length-row*cols);
        const x=(i%cols-(count-1)/2)*(mobile?5.4:4.9);
        g.position.set(x,0,((rows-1)/2-row)*(mobile?4.15:6));
        g.rotation.y=-x*.044;
        exhibit(g,entry,i,env,request);
      }
      targets.push({g,entry,label:entry.label});
    });
    anim=reduced?1:0;reset();
  }
  function reset(walk=false) {
    walking=walk&&!home;
    keys.clear();walkingChanged(walking);
    yaw=0;tilt=walking?-.06:home?(mobile?.49:.31):.62;zoom=1;
    player.set(0,1.71,home?0:mobile?15:11);
    travel=reduced?0:1;
    request();
  }
  let dirty=true, labelsMoving=false;
  function request(update=true) {
    if(update) dirty=true;
    if(!frame && visible && !paused) frame=requestAnimationFrame(tick);
  }
  function tick(now) {
    frame=0;
    if(!visible||paused) return;
    // Rain is the only continuous work at rest.
    if(!dirty && !keys.size && !travel && anim===1 && now-last<32) {
      request(false);return;
    }
    const dt=Math.min(.05,(now-last)*.001);last=now;clock+=dt;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h) return;
    if(width!==w||height!==h) {
      width=w;height=h;camera.aspect=w/h;camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
      renderer.setSize(w,h,false);
    }

    anim=Math.min(1,anim+dt*1.8);
    const start=1-(1-anim)**3;
    const speed=dt*(keys.has("shift")?10:5);
    yaw+=dt*1.6*(Number(keys.has("arrowleft"))-Number(keys.has("arrowright")));
    if(walking) {
      const ahead=Number(keys.has("w")||keys.has("arrowup"))-Number(keys.has("s")||keys.has("arrowdown"));
      const side=Number(keys.has("d"))-Number(keys.has("a"));
      const old=player.clone();
      player.x+=speed*(side*Math.cos(yaw)-ahead*Math.sin(yaw));
      player.z+=speed*(-side*Math.sin(yaw)-ahead*Math.cos(yaw));
      if(Math.abs(player.x)>11.7 || Math.abs(player.z)>16 || targets.some(({g}) =>
        Math.abs(player.x-g.position.x)<1.65 && Math.abs(player.z-g.position.z)<.95)) player.copy(old);
      eye.copy(player);
      aim.set(-Math.sin(yaw),-Math.tan(tilt),-Math.cos(yaw)).add(eye);
    } else {
      const reach=home?(mobile?8.6:15):(mobile?6:11);
      const distance=Math.max(home?28:24,reach*2.38/camera.aspect)*zoom;
      // Rise above the outer towers on long flights and narrow displays.
      const elevation=Math.max(tilt,Math.min(1.19,(distance-34)*.035));
      eye.set(Math.sin(yaw)*Math.cos(elevation),Math.sin(elevation),Math.cos(yaw)*Math.cos(elevation)).multiplyScalar(distance);
      aim.set(0,home?(mobile?2.5:4):2,mobile?1:0);eye.add(aim);
    }
    if(!position.lengthSq() || !travel) { position.copy(eye);focus.copy(aim); }
    else {
      travel=Math.max(0,travel-dt*1.1);
      position.lerp(eye,1-Math.exp(-dt*8));focus.lerp(aim,1-Math.exp(-dt*8));
    }
    camera.position.copy(position);camera.lookAt(focus);camera.updateMatrixWorld();
    const used=[];
    if(dirty || keys.size || travel || anim<1 || labelsMoving) {
      labelsMoving=!!(keys.size || travel || anim<1);
      for(const {g,label} of targets) {
        g.position.y=(start-1)*5;
        project.copy(g.position);project.y=walking?4.25:home?1.9:.25;project.z+=walking?0:home?3.6:.45;
        project.project(camera);
        const x=(project.x+1)*w/2,y=(1-project.y)*h/2;
        const max=home?190:Math.max(68,Math.min(166,(mobile?.29:.112)*w,h*.177));
        label.style.maxWidth=Math.floor(max)+"px";
        const half=label.offsetWidth/2 || max/2;
        const hide=walking||project.z>1||project.z< -1||x<half||x>w-half||y<46||y>h-48||
          used.some(p=>Math.abs(p.x-x)<p.half+half+3 && Math.abs(p.y-y)<39);
        if(!hide) used.push({x,y,half});
        label.style.visibility=hide?"hidden":"visible";
        label.style.transform="translate("+Math.round(x)+"px,"+Math.round(y)+"px) translate(-50%,-50%)";
      }
    }
    env.draw(renderer,camera,focus,reduced?0:clock,dirty||anim<1||start<1);
    dirty=false;
    if(!reduced || anim<1 || travel || keys.size) request(false);
  }
  const observer=new IntersectionObserver(([e])=>{
    visible=e.isIntersecting;
    if(!visible) keys.clear();
    request();
  });
  observer.observe(canvas);
  new ResizeObserver(()=>{
    const portrait=canvas.clientWidth>0 && canvas.clientWidth<canvas.clientHeight*.92;
    if (canvas.clientWidth && portrait!==mobile) {
      mobile=portrait;
      if(world) show(targets.map(t=>t.entry),home);
    }
    request();
  }).observe(canvas);
  function hit(e) {
    const r=canvas.getBoundingClientRect();
    pointer.set((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height);
    ray.setFromCamera(pointer,camera);
    const obj=ray.intersectObjects(targets.map(t=>t.g),true)[0]?.object;
    if(obj) return targets.find(t=>t.g.getObjectById(obj.id));
    if(home && ray.ray.intersectPlane(new T.Plane(up,0),look))
      return targets.find(t=>t.g.position.distanceTo(look)<4);
  }
  canvas.onpointerdown=e=>{
    canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,yaw,tilt,moved:false};
  };
  canvas.onpointermove=e=>{
    if(!drag) {canvas.style.cursor=hit(e)?"pointer":"grab";return;}
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.abs(dx)+Math.abs(dy)>4) drag.moved=true;
    if(drag.moved) {
      yaw=drag.yaw-dx*.007;
      tilt=clamp(drag.tilt+dy*.006,walking?-.85:.23,walking?1:1.42);
      request();
    }
  };
  canvas.onpointerup=e=>{ if(drag&&!drag.moved) {const pick=hit(e);if(pick) onPick(pick.entry);} drag=null; };
  canvas.onpointercancel=()=>{drag=null;};
  canvas.onwheel=e=>{e.preventDefault();if(!walking) zoom=clamp(zoom*Math.exp(e.deltaY*.001),.44,1.7);request();};
  canvas.onkeydown=e=>{
    const k=e.key.toLowerCase();
    if(!["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright","shift"].includes(k)) return;
    e.preventDefault();e.stopPropagation();keys.add(k);request();
  };
  canvas.onkeyup=e=>keys.delete(e.key.toLowerCase());
  canvas.onblur=()=>keys.clear();
  return {show,reset,key:(k,down)=>{down?keys.add(k):keys.delete(k);request();},
    zoom:f=>{zoom=clamp(zoom*f,.44,1.7);request();},
    pause:p=>{paused=p;keys.clear();request();}};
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
  return ()=>{ro.disconnect();dispose(scene);renderer.dispose();renderer.forceContextLoss();};
}
