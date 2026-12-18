/* Static shadow atlas, planar wet street, rain and a small HDR finishing pass. */
import {nearestStreet,roomAt} from "./lands-map.js";
import * as T from "./vendor/three.module.js";

export function atmosphere(renderer,scene,set) {
  scene.background=new T.Color(0x274256);
  scene.fog=new T.FogExp2(0x345668,.044);
  const fill=new T.HemisphereLight(0x779bc9,0x987158,.77);
  scene.add(fill);
  const sky=new T.DirectionalLight(0x7abcdc,.72);
  sky.position.set(-6,14,2);scene.add(sky);
  const emitters=set.city.lights;
  function point(color,x,y,z,i,d) {
    emitters.push([x,y,z,color,i,d]);
  }
  point(0xff7d35,0,2.66,.87,26,7.3);
  point(0xff541c,-4.5,2.99,1.61,18,6);
  point(0x31cfff,6.81,3.74,2,53,10);
  point(0x1da5db,1.5,3.44,7.55,33,8);
  point(0xff5729,8.4,2.37,7.46,17,6);
  point(0xffc179,2.73,2.46,-3.4,10,5.9);
  point(0xffbe7c,.36,2.7,-7.07,21,6.9);
  point(0xffad56,-3.64,2.41,-6.28,15,5.7);
  // Keep a constant number of uniforms. Closer lights replace distant
  // lights only where their radius has already attenuated them.
  const local=Array.from({length:9},()=>{
    const light=new T.PointLight(0,0,1,2);scene.add(light);return light;
  });
  const sources=emitters.map(([x,y,z,c,i,d])=>({pos:new T.Vector3(x,y,z),c,i,d}));
  function illuminate(pos){
    for(const l of sources)l.distance=l.pos.distanceTo(pos)/l.d;
    sources.sort((a,b)=>a.distance-b.distance);
    local.forEach((light,k)=>{
      const item=sources[k];
      light.color.setHex(item.c);light.intensity=item.i;light.distance=item.d;
      light.position.copy(item.pos);
    });
  }
  const lamp=new T.SpotLight(0xffcb86,22,7.8,1.27,.72);
  lamp.position.set(-1.51,2.42,-3.53);lamp.target.position.set(-1.52,0,-3.48);
  lamp.castShadow=true;lamp.shadow.mapSize.set(1536,1536);
  lamp.shadow.bias=-.00024;lamp.shadow.normalBias=.006;lamp.shadow.radius=2;
  lamp.shadow.camera.near=.12;
  scene.add(lamp,lamp.target);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
  // Dark metal needs broad specular sources even outside a lamp's cone.
  const studio=new T.Scene(),panel=new T.PlaneGeometry(4,1);
  for(const [x,y,z,c] of [[-3,2,1,0xffac74],[1,2,-4,0x73b6e5],[.1,4,.1,0xffe2bb],[2,.3,2,0x7dcae1]]){
    const o=new T.Mesh(panel,new T.MeshBasicMaterial({color:new T.Color(c).multiplyScalar(3)}));
    o.position.set(x,y,z);o.lookAt(0,0,0);studio.add(o);
  }
  const generator=new T.PMREMGenerator(renderer);
  scene.environment=generator.fromScene(studio,.029).texture;
  scene.environmentIntensity=.46;generator.dispose();panel.dispose();
  studio.children.forEach(o=>o.material.dispose());

  const {road,wet}=set;
  const mirror=new T.WebGLRenderTarget(620,380,{type:T.HalfFloatType});
  const reflected=new T.PerspectiveCamera(),aim=new T.Vector3();
  const old=road.material;
  const clock={value:0},water={value:1},sun={value:0};
  road.material=new T.ShaderMaterial({
    uniforms:{asphalt:{value:old.map},grain:{value:old.normalMap},wet:{value:wet},reflection:{value:mirror.texture},time:clock,water,sun},
    vertexShader:`varying vec4 clip; varying vec3 world;
      void main(){
        world=(modelMatrix*vec4(position,1.)).xyz;
        clip=projectionMatrix*viewMatrix*vec4(world,1.);
        gl_Position=clip;
      }`,
    fragmentShader:`varying vec4 clip;varying vec3 world;
      uniform sampler2D asphalt,grain,wet,reflection;
      uniform float time,water,sun;
      void main(){
        vec2 q=world.xz*.28,uv=.5+vec2(.5,-.5)*clip.xy/clip.w;
        float grit=texture2D(wet,q).r;
        vec2 n=texture2D(grain,q).rg-.5;
        float pool=smoothstep(.38,.81,texture2D(wet,q*.32).r+.27*grit);
        vec3 base=texture2D(asphalt,q).rgb;
        float a=length(cameraPosition-world);
        float f=pow(1.-normalize(cameraPosition-world).y,2.);
        uv.y+=(n.y+.44*(grit-.58))*(.2-.13*pool);
        uv.x+=n.x*.039;
        vec2 tile=world.xz*1.55;
        vec2 cell=fract(tile)-.5;
        float phase=fract(time*1.93+fract(sin(dot(floor(tile),vec2(12.93,41.64)))*4812.71));
        float ring=(length(cell)-phase*.48);
        uv+=water*(.002*sin(q.y*270.+time*4.)+normalize(cell+.0001)*.013*exp(-ring*ring*1610.)*(1.-phase)*pool);
        vec3 r=vec3(0.);
        for(int i=-3;i<=3;i++)r+=texture2D(reflection,uv+vec2(0.,float(i)*(.009-.006*pool))).rgb/7.;
        vec3 light=base*(vec3(.18,.28,.4)+vec3(.57,.53,.45)*sun)+min(r,vec3(3.))*(.13+.54*f)*(.29+.68*pool)*(.08+.92*water);
        gl_FragColor=vec4(mix(light,vec3(.037,.093,.14),smoothstep(9.,43.,a)),1.);
      }`
  });
  old.dispose();
  const drops=[],dust=[];
  for(let i=0;i<5200;i++){
    const x=Math.random()*46-23,y=Math.random()*11,z=Math.random()*7.3+.92;
    drops.push(x,y,z,x+.023,y-.21,z);
    if(i<388)dust.push(Math.random()*9-4.5,Math.random()*3.8,-Math.random()*8.5);
  }
  const spray=new T.BufferGeometry(),motes=new T.BufferGeometry();
  spray.setAttribute("position",new T.Float32BufferAttribute(drops,3));
  motes.setAttribute("position",new T.Float32BufferAttribute(dust,3));
  const rain=new T.LineSegments(spray,new T.LineBasicMaterial({color:0x8fb6c8,transparent:true,opacity:.117,depthWrite:false}));
  const flecks=new T.Points(motes,new T.PointsMaterial({color:0xffbc66,size:.009,transparent:true,opacity:.48,depthWrite:false}));
  scene.add(rain,flecks);
  const steam=Array.from({length:17},()=>set.glow(7,1,2,0x9ec6dc,2,2,.11));
  const hdr=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:matchMedia("(pointer: fine)").matches?2:0,depthTexture:new T.DepthTexture(1,1)});
  const small=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const blur=small.clone(),pixel=new T.Vector2();
  const screen=new T.Mesh(new T.PlaneGeometry(2,2)),flat=new T.Camera();
  screen.frustumCulled=false;
  function pass(fragmentShader,uniforms) {
    return new T.ShaderMaterial({depthTest:false,depthWrite:false,
      uniforms:Object.fromEntries(Object.entries(uniforms).map(([k,value])=>[k,{value}])),
      vertexShader:`varying vec2 v;
        void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,fragmentShader});
  }
  const soft=pass(`varying vec2 v; uniform sampler2D raw;uniform vec2 stepUV;uniform float cutoff;
    void main(){
      vec3 sum=vec3(0.);
      for(int i=-6;i<=6;i++){
        float f=float(i);
        vec3 rgb=texture2D(raw,v+stepUV*f).rgb;
        sum+=max(vec3(0.),min(vec3(5.),rgb)-cutoff)*exp(-.066*f*f)*.148;
      }
      gl_FragColor=vec4(sum,1.);
    }`,{raw:hdr.texture,stepUV:new T.Vector2(),cutoff:0});
  const finish=pass(`varying vec2 v; uniform sampler2D raw,bloom,depth;uniform vec2 px;
    float eye(vec2 p){ return 10./(125.-texture2D(depth,p).r*124.92); }
    void main(){
      vec3 c=texture2D(raw,v).rgb;
      float z=eye(v),ao=0.;
      for(int i=0;i<8;i++){
        float a=float(i)*2.399,rad=(float(i)+1.)*min(3.,6./z);
        vec2 off=vec2(cos(a),sin(a))*px*rad;
        float x=z-eye(v+off),y=z-eye(v-off);
        float fade=1.-smoothstep(.12,.59,max(abs(x),abs(y)));
        ao+=fade*smoothstep(.006,.13,max(x+y,0.));
      }
      c*=1.-.076*ao;
      c+=texture2D(bloom,v).rgb*.52;
      vec2 p=v-.5;c*=1.17-.97*dot(p,p);
      c=max(vec3(0.),c-.003);
      c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
      c+=vec3(.002,.005,.009);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      gl_FragColor.rgb+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.545)-.5)*.014;
    }`,{raw:hdr.texture,bloom:blur.texture,depth:hdr.depthTexture,px:pixel});
  const day=new T.Color(0xb3cbdb),night=new T.Color(0x274256),fog=new T.Color(0x345668);
  const runoff=[];
  for(let i=0;i<460;i++){
    const a=Math.random()*50-25,b=Math.random()*4,c=i%2?1.051:7.95;
    runoff.push(a,b,c,a,b-.068,c);
  }
  const edges=new T.BufferGeometry();
  edges.setAttribute("position",new T.Float32BufferAttribute(runoff,3));
  const drips=new T.LineSegments(edges,rain.material);scene.add(drips);
  let lastMirror=0;
  return (camera,t,changed,options={rain:true,hour:23})=>{
    const daylight=T.MathUtils.smoothstep(-Math.cos(options.hour*Math.PI/12),-.32,.78);
    sun.value=daylight;water.value=Number(options.rain);
    scene.background.copy(night).lerp(day,daylight);
    scene.fog.color.copy(fog).lerp(day,daylight);
    sky.intensity=.72+daylight*1.85;sky.position.x=12*Math.sin(options.hour*Math.PI/12);
    fill.intensity=.77+daylight*1.42;
    const {width:w,height:h}=renderer.domElement;
    const a=Math.ceil(w/4),b=Math.ceil(h/4);
    hdr.setSize(w,h);small.setSize(a,b);blur.setSize(a,b);pixel.set(1/w,1/h);
    clock.value=t;rain.position.y=-(t*8.1%4);flecks.position.y=.22*Math.sin(.32*t);
    for(const [i,s] of steam.entries()){
      const age=(t*.21+i*.061)%1;
      s.position.set((i%2?7.2:-7.3)+age*.74+.24*Math.sin(i*17+age*4),age*3,1.89+Math.sin(i)*.3);
      s.material.opacity=.17*Math.sin(Math.PI*age);s.scale.setScalar(.56+age*3.8);
    }
    const pos=camera.position;
    const active=pos.y>0&&pos.y<4&&roomAt(pos.x,pos.z),lane=nearestStreet(pos.z);
    const high=pos.y>47,below=pos.y<0;
    rain.visible=options.rain&&!below&&!high;drips.visible=rain.visible&&pos.y<8;
    drips.position.set(0,-(t*4.2%1),lane);
    drips.material.opacity=.115;
    rain.position.y+=pos.y>9?14:0;
    for(const plume of steam)plume.visible=!below&&!high;
    rain.position.z=lane;rain.position.x=pos.x;
    set.city.update(pos,t);
    illuminate(pos);
    scene.fog.density=high?.009:active?.024:options.rain?.046:.029;
    if(!below&&!high&&(changed||t-lastMirror>.14)&&(!active||camera.getWorldDirection(aim).z*active.side>-.78)) {
      lastMirror=t;
      reflected.copy(camera);camera.getWorldDirection(aim).add(pos);
      reflected.position.y=-pos.y-.212;reflected.lookAt(aim.x,-aim.y-.212,aim.z);
      road.visible=rain.visible=false;
      mirror.setSize(Math.min(a*2,840),Math.min(b*2,520));
      renderer.setRenderTarget(mirror);renderer.render(scene,reflected);
      road.visible=true;rain.visible=options.rain;
    }
    renderer.setRenderTarget(hdr);renderer.render(scene,camera);
    screen.material=soft;
    soft.uniforms.raw.value=hdr.texture;soft.uniforms.cutoff.value=.64;
    soft.uniforms.stepUV.value.set(1/a,0);
    renderer.setRenderTarget(small);renderer.render(screen,flat);
    soft.uniforms.raw.value=small.texture;soft.uniforms.cutoff.value=0;
    soft.uniforms.stepUV.value.set(0,1/b);
    renderer.setRenderTarget(blur);renderer.render(screen,flat);
    screen.material=finish;
    renderer.setRenderTarget(null);renderer.render(screen,flat);
  };
}
