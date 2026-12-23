/* Dockside. One continuous set in metres. The front wall is z=0, pavement
   runs along +X and the open bay looks into the shop towards -Z. */
import * as T from "./vendor/three.module.js";
import {districts} from "./lands-districts.js";
import {displays,contactSheet} from "./lands-displays.js";
import {archive} from "./lands-archive.js";
import {tileAt} from "./lands-exhibits.js";
import {buildingAt,roomAt} from "./lands-map.js";
import {GLTFLoader} from "./vendor/GLTFLoader.js";
import {mergeGeometries} from "./vendor/BufferGeometryUtils.js";
import {study,model,parts} from "./lands-models.js";

const pi=Math.PI, half=pi/2, V=T.Vector3;
export const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
export function art(w,h,paint) {
  const c=document.createElement("canvas");
  c.width=w;c.height=h;paint(c.getContext("2d"),w,h);
  const t=new T.CanvasTexture(c);
  t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;return t;
}
function haze() {
  return art(128,128,c=>{
    const g=c.createRadialGradient(64,64,0,64,64,64);
    for(const [k,a] of [[0,1],[.11,.56],[.32,.2],[.6,.06],[1,0]]) g.addColorStop(k,"rgba(255,255,255,"+a+")");
    c.fillStyle=g;c.fillRect(0,0,128,128);
  });
}

export function street(scene,refresh,operate) {
  let seed=345;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const tex=new T.TextureLoader(),maps=new Map(),materials=new Map();
  function texture(file,normal=false) {
    if(!maps.has(file)) {
      const t=tex.load("/lands-art/"+file+".webp",()=>refresh());
      if(!normal)t.colorSpace=T.SRGBColorSpace;
      t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=4;maps.set(file,t);
    }
    return maps.get(file);
  }
  function mat(color,file,scale=2,metalness=0,roughness=.78) {
    const m=new T.MeshStandardMaterial({color,metalness,roughness});
    if(file) {
      m.map=texture(file);m.normalMap=texture(file+"-n",true);m.normalScale.setScalar(.72);
    }
    m.userData.scale=scale;
    return m;
  }
  function lit(color,strength=1) {
    const id=color+"-"+strength;
    if(!materials.has(id))materials.set(id,new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(strength)}));
    return materials.get(id);
  }
  const rust=mat(0xf7d9c6,"rusty_painted_metal",1.8,.43,.52),
    steel=mat(0x516371,"concrete_wall_004",2,.57,.41),iron=mat(0x252c33,null,1,.51,.36),
    trim=mat(0x89979a,null,1,.62,.31),brass=mat(0xda914e,null,1,.51,.38),
    oak=mat(0xffedd2,"wood_floor_worn",1.54),pine=mat(0xffe2b0,"rough_wood",1.35),
    walnut=mat(0xffefde,"wood_table_worn",1.2),brick=mat(0x8e766a,"worn_brick_wall",2.4),
    cement=mat(0xabadaf,"concrete_wall_004",3.1),dark=mat(0x46525e,"concrete_wall_004",3.8),
    shutter=mat(0x9aafb5,"painted_metal_shutter",2.9,.31,.39),
    glass=new T.MeshStandardMaterial({color:0x68818e,transparent:true,opacity:.24,depthWrite:false,roughness:.16}),
    black=lit(0x07090b),warm=lit(0xffb85e,5),blue=lit(0x54dfff,4);
  const batches=new Map(),cube=new T.BoxGeometry(),pole=new T.CylinderGeometry(1,1,1,12);
  let owner=scene,collectShop=false;
  const shopSurfaces=[];
  function batch(next){
    for(const [m,sets] of batches)sets.forEach((geos,k)=>{
      if(!geos.length)return;
      const group=mesh(mergeGeometries(geos),m,0,0,0);
      if(!m.transparent){
        group.userData.solid=true;
        if(collectShop)shopSurfaces.push(group);
      }
      group.castShadow=group.receiveShadow=!!k&&m.isMeshStandardMaterial&&!m.transparent;
      geos.forEach(g=>g.dispose());
    });
    batches.clear();
    owner=next||scene;
  }
  // Bake non-repeating UV offsets into shared draw calls. Keep shop shadow
  // casters separate from the surrounding blocks and skyline.
  function solid(geo,m,x,y,z,w,h,d,ry=0,rx=0,rz=0) {
    const g=geo.clone();
    if(m.map && geo===cube) {
      const {uv,normal}=g.attributes, s=m.userData.scale,u=rand()*2,v=rand()*2;
      for(let i=0;i<uv.count;i++){
        const a=uv.getX(i)*(normal.getX(i)?d:w),b=uv.getY(i)*(normal.getY(i)?d:h);
        uv.setXY(i,u+a/s,v+b/s);
      }
    }
    g.scale(w,h,d);g.rotateZ(rz);g.rotateX(rx);g.rotateY(ry);g.translate(x,y,z);
    const inside=owner===scene&&Math.abs(x)<5.6&&y<4.3&&z<.7&&z>-9.2;
    if(!batches.has(m))batches.set(m,[[],[]]);
    batches.get(m)[+inside].push(g);
  }
  const box=(...args)=>solid(cube,...args);
  const cyl=(m,x,y,z,r,h,rx=0,rz=0)=>solid(pole,m,x,y,z,r,h,r,0,rx,rz);
  function mesh(geo,m,x,y,z,ry=0,rx=0,rz=0) {
    const o=new T.Mesh(geo,m);
    o.position.set(x,y,z);o.rotation.set(rx,ry,rz,"YXZ");owner.add(o);return o;
  }
  function card(m,x,y,z,w,h,...angles) {
    return mesh(new T.PlaneGeometry(w,h),m,x,y,z,...angles);
  }
  function wire(m,points,r=.019) {
    const curve=new T.CatmullRomCurve3(points.map(p=>new V(...p)));
    const g=new T.TubeGeometry(curve,points.length*5,r,6,false);
    solid(g,m,0,0,0,1,1,1);
  }
  const halo=haze();
  function glow(x,y,z,color,w,h=w,a=.4) {
    const s=new T.Sprite(new T.SpriteMaterial({map:halo,color,blending:T.AdditiveBlending,
      depthWrite:false,transparent:true,opacity:a,fog:false}));
    s.position.set(x,y,z);s.scale.set(w,h,1);owner.add(s);return s;
  }
  const shade=new T.MeshBasicMaterial({color:0,map:halo,transparent:true,opacity:.95,depthWrite:false});
  function shadow(x,y,z,w,d) { return card(shade,x,y+.004,z,w,d,0,-half); }
  const props=[],objects=[],libraryModels=new Map();
  let revision=0;
  function prop(name,x,y,z,ry=0,scale=1,rx=0,rz=0) {
    props.push({name,x,y,z,ry,scale,rx,rz,parent:owner});
  }
  for(const file of ["props","districts"])new GLTFLoader().load("/lands-art/"+file+".glb",({scene:library})=>{
    for(const child of library.children)libraryModels.set(child.name,child);
    revision++;
    for(const {name,x,y,z,ry,scale,rx,rz,parent} of props) {
      const source=library.children.find(c=>c.name===name);
      if(!source)continue;
      const o=source.clone();
      const b=new T.Box3();
      const holder=new T.Group();holder.add(o);holder.rotation.set(rx,ry,rz,"YXZ");
      holder.scale.setScalar(scale);b.setFromObject(holder,true);
      const center=b.getCenter(new V());
      holder.position.set(x-center.x,y-b.min.y,z-center.z);
      const inside=parent===scene&&z<0&&z>-9&&Math.abs(x)<5.3;
      holder.traverse(c=>{
        if(!c.isMesh)return;
        c.castShadow=inside;c.receiveShadow=inside;
      });
      parent.add(holder);
      const room=roomAt(x,z);
      if(room)objects.push({name,holder,room});
      const size=b.getSize(new V());
      if(y<1.1){
        const shade=shadow(x,y,z,size.x*2.2,size.z*2.4);
        parent.add(shade);
      }
    }
    refresh(true);
  },undefined,()=>console.warn("Workshop tools unavailable"));
  const signCache=new Map();
  function sign(text,x,y,z,w,h,color,ry=0,vertical=false,power=3) {
    const key=[text,color,power].join();
    if(!signCache.has(key)) {
      const map=art(vertical?192:1024,vertical?1024:192,(c,a,b)=>{
        c.textAlign="center";c.textBaseline="middle";
        c.font='bold 144px "Helvetica Neue", sans-serif';
        c.fillStyle="#fff";c.shadowColor="#fff";c.shadowBlur=7;
        if(vertical) [...text].forEach((letter,i)=>c.fillText(letter,a/2,b*(i+.5)/text.length,171));
        else c.fillText(text,a/2,b*.54,a*.94);
      });
      signCache.set(key,new T.MeshBasicMaterial({map,color:new T.Color(color).multiplyScalar(power),
        transparent:true,depthWrite:false}));
    }
    return card(signCache.get(key),x,y,z,w,h,ry);
  }
  function blade(text,x,y,z,w,h,color) {
    box(steel,x,y,z,.24,h+.14,w+.08);
    for(const side of [-1,1]){
      box(black,x+side*.13,y,z,.035,h,w);
      for(const edge of [-1,1]) box(lit(color,2),x+side*.16,y,z+edge*w*.48,.022,h,.022);
      sign(text,x+side*.16,y,z,w*.88,h*.94,color,side*half,true,4.1);
      glow(x+side*.26,y,z,color,w*4,h*1.7,.49);
    }
    for(const k of [-1,1]) cyl(iron,x,y+k*h*.39,z<4?z*.5:(z+9)*.5,.047,z<4?z:9-z,half);
  }

  const roadMaterial=mat(0x697786,"asphalt_02",3,0,.43);
  const road=card(roadMaterial,0,-.106,4.5,102,130,0,-half);
  const uv=road.geometry.attributes.uv;
  for(let i=0;i<4;i++)uv.setXY(i,uv.getX(i)*29,uv.getY(i)*2.6);
  road.receiveShadow=true;
  const wet=texture("wet",true);
  function roof(x,y,z){
    box(steel,x,y+.08,z,10.66,.14,10.4);
    for(const s of [-1,1]){
      box(iron,x+s*5.18,y+.28,z,.18,.47,10.46);
      box(iron,x,y+.28,z+s*5.11,10.46,.47,.18);
      box(dark,x+s*2.48,y+.691,z+.26,3.61,1.12,4.5);
      for(const a of [-.78,1.32]){
        cyl(steel,x+s*2.48,y+1.329,z+a,.95,.186);
        cyl(iron,x+s*2.48,y+1.44,z+a,.834,.061);
        cyl(trim,x+s*2.48,y+1.492,z+a,.16,.114);
        for(let i=0;i<4;i++)box(steel,x+s*2.48,y+1.51,z+a,1.54,.025,.049,i*.785);
      }
      box(lit(s>0?0x448bba:0xac533a),x+s*2.54,y+.55,z+5,4.82,.05,.062);
      for(const k of [0,1,2])cyl(iron,x,y+.34,z+s*(3.19+k*.32),.115,9.33,0,half);
    }
  }
  // The crossing is bounded by two masonry piers. Upper blocks continue
  // into the mist, with roofs and multiple independent window depths.
  const panes=[0x163040,0x121f2a,0x152431,0x091520,0x2c4b59,0x80b5be,0xffbd7c,0x97cacc,0x2e3e47];
  for(const side of [1,-1]) {
    const front=side>0?0:9;
    const Z=n=>front+n*side;
    for(let i=-18;i<=18;i++){
      const x=i*1.45;
      box(cement,x,-.13,Z(.74),1.442,.25,1.54);
      box(dark,x,-.081,Z(1.58),1.43,.17,.18);
      if(i%3===1) {
        box(iron,x,-.103,Z(1.86),.72,.01,.33);
        for(let k=-6;k<=6;k++)box(trim,x+k*.052,-.094,Z(1.86),.014,.01,.3);
      }
    }
    for(let i=-2;i<=2;i++) {
      const x=i*10.8,shop=!!buildingAt(i,0,side),height=22+rand()*25;
      const wall=i%3===0?brick:i%3===1?dark:cement;
      box(wall,x,4.45+height/2,Z(-5.35),10.79,height,10.5);
      roof(x,4.45+height,Z(-5.35));
      if(!shop) {
        box(wall,x,2.22,Z(-5.4),10.8,4.54,10.36);
        for(const dx of [-2.57,2.57]) {
          const face=Z(-.08);
          box(shutter,x+dx,1.59,face,4.54,3.19,.14);
          for(const s of [-1,1])box(iron,x+dx+s*2.31,1.58,Z(.04),.15,3.19,.36);
          box(steel,x+dx,3.26,Z(.16),4.94,.28,.66);
          const color=dx>0?0x46caff:0xff7033;
          box(lit(color,2.3),x+dx,3.1,Z(.39),2.8,.042,.05);
          glow(x+dx,3.02,Z(.47),color,6,1.6);
        }
        box(dark,x,3.89,Z(.05),10.6,1.02,.46);
        sign(i%2?"運 輸   •   C A R G O":"埠 頭   /   T R A N S I T",x,3.81,Z(.293),5,.61,0x77a8be,side<0?pi:0,false,.82);
      }
      for(let level=0;level<Math.min(10,(height-2)/3);level++){
        const y=6.07+level*3.06;
        box(steel,x,y-1.42,Z(.12),10.81,.22,.59);
        for(let k=-2;k<=2;k++) {
          const a=x+k*2.04;
          box(iron,a,y,Z(.012),1.79,2.21,.31);
          const col=panes[Math.floor(rand()*panes.length)];
          box(lit(col),a,y,Z(.182),1.57,1.96,.018);
          box(iron,a,y,Z(.205),.058,1.99,.06);
          box(iron,a,y+.5,Z(.205),1.61,.058,.06);
          if(level<3&&Math.abs(i)<2) {
            for(let j=0;j<Math.floor(9*rand());j++)box(steel,a,y+.91-j*.11,Z(.23),1.59,.08,.08);
          }
        }
        if(level%3===1||level===0&&i!==0){
          box(dark,x,y-1.24,Z(.64),9.8,.19,1.47);
          for(let j=0;j<3;j++)box(iron,x,y-.24-j*.31,Z(1.3),9.8,.046,.047);
          for(let j=-9;j<=9;j++)box(iron,x+j*.54,y-.7,Z(1.3),.037,1.1,.047);
        }
      }
      for(const dx of [-5.2,5.14]) {
        cyl(steel,x+dx,10,Z(.37),.117,20);
        for(let j=0;j<10;j++)cyl(iron,x+dx,.4+1.92*j,Z(.37),.146,.1);
      }
      if(Math.abs(i)<2) {
        prop("exterior_aircon_unit",x-2,4.77,Z(.52),side===1?0:pi,.84);
        prop("exterior_aircon_unit",x+3.4,7.86,Z(.59),side===1?0:pi,.93);
        roof(x,4.45+height,Z(-5.35));
      if(!shop) {
          prop("utility_box_02",x+.1,.53,Z(.38),side===1?0:pi,.78);
          prop("metal_trash_can",x-2.35,0,Z(.58),side===1?0:pi);
          prop("trashbag",x-1.17,0,Z(.76),i,1.27);
        }
      }
    }
  }
  for(const s of [-1,1]) {
    for(let j=0;j<22;j++) {
      const height=15+rand()*41,z=rand()*45-18,x=s*(42+rand()*29);
      box(dark,x,height/2,z,6,height,8);
      for(let k=0;k<height/1.6;k++)if(rand()<.52)
        box(lit(panes[5+k%3],1.3),x-3*s,k*1.6,z,.06,.28,4);
    }
    for(const a of [13,28]) {
      const x=a*s;
      box(steel,x,8.23,4.5,3,3.1,10);
      box(lit(0x698796),x-1.52*s,8.3,4.5,.07,1.54,9);
      for(let j=0;j<=9;j++)box(iron,x-1.58*s,8.3,j,.15,1.7,.1);
      for(const y of [6,6.42])cyl(rust,x,y,4.5,.19,9,half);
      box(blue,x,6.64,4.5,.14,.065,6);
      glow(x,5.3,4.5,0x359ee6,10,7,.41);
    }
  }
  for(let i=-4;i<=5;i++){
    const x=i*5.61,y=5.2+rand()*4;
    for(let j=0;j<4;j++)wire(iron,[[x,y+j*.18,0],[x+1,y-1+rand()*.82,4],[x+1.9,y+j*.22,9]],j?.013:.048);
  }
  for(const y of [4.5,4.63,4.77,4.98])wire(iron,[[-17,y,1.4],[-6,y-.58,.91],[4.9,y+.34,.79],[11,y-.9,1.2],[21,y,1.6]],.027);
  for(const [x,z,text,col,y] of [[-4.42,1.09,"木工製作所",0xff6025,4.32],[6,1.2,"機械修理",0x38dfff,6.4],
    [11,7.86,"深夜食堂",0xff305e,4.23],[-10,7.7,"市場通り",0x21e0ed,5],[20,1.3,"ホテル",0xf94154,5.3],
    [-16,1.35,"質屋",0xf7403f,5.58],[24,7.68,"電気商会",0x78ecff,6]]) blade(text,x,y,z,.87,4.13,col);
  prop("fire_hydrant",-6.9,0,1.21,.5);
  for(const x of [-4.42,4.42,8.6,-12]) {
    cyl(steel,x,.37,1.3,.092,.75);cyl(iron,x,.09,1.3,.158,.19);
    cyl(brass,x,.68,1.3,.102,.11);shadow(x,0,1.3,.94,.87);
  }


  // A loading dock and a late counter opposite the workshop. Keep the
  // walkable path continuous, with curbs and barriers at the far ends.
  for(const s of [-1,1]){
    for(let j=0;j<5;j++)prop("concrete_road_barrier",s*30.41+j*1.49-3,-.099,s>0?45:-36,.04*Math.sin(j));
    prop("industrial_storage_cart",s*15.13,0,.72,s*.08);
    prop("barrel_03",s*13.74,0,.81,s*.34);
    prop("barrel_03",s*14.19,0,1.06,-s*.08,.77);
    prop("wooden_crate_02",s*12.4,0,.72,.28);
  }
  prop("garden_hose_wall_mounted_01",6.11,.69,.36,0,1.4);
  prop("potted_plant_01",4.04,0,.51,.31,1.19);
  prop("potted_plant_01",-4.08,0,.43,-.61,.85);
  prop("barrel_03",6.88,0,.61);
  prop("barrel_03",7.38,0,.97,.81,.82);
  prop("industrial_storage_cart",3.32,0,8.27,-.09);
  const noodle=mat(0x771620,"rough_wood",1.2);
  box(walnut,8.13,.53,8.47,4.7,1.16,.78);
  box(oak,8.13,1.12,8.47,4.98,.11,1.12);
  box(black,8.13,2.15,8.68,4.62,1.92,.08);
  for(let k=0;k<17;k++)box(walnut,5.99+k*.267,2.18,8.59,.081,1.92,.09);
  for(let k=0;k<6;k++){
    const x=6.13+k*.81;
    box(noodle,x,2.89,7.98,.79,.84,.039,0,0,.012*Math.sin(k));
    sign("深夜食堂十七"[k],x,2.88,7.95,.59,.51,0xffd9ac,pi,false,1.7);
  }
  for(let k=0;k<4;k++){
    const x=6.14+k*1.35;
    cyl(iron,x,2.56,8.18,.021,1.12);
    solid(new T.SphereGeometry(1,18,16),lit(0xff5423,2.7),x,2.03,8.11,.21,.34,.21);
    for(let j=0;j<8;j++)cyl(noodle,x,1.79+j*.066,8.11,.216*Math.sqrt(1-((j-3.5)*.2)**2),.012);
    glow(x,2,7.85,0xff5222,1.68,2,.6);
    prop("metal_stool_01",x,0,7.68,.4*k,.74);
  }
  box(steel,8.13,3.31,8.24,5.37,.14,1.72,0,-.11);
  box(lit(0xff6631,3.7),8.13,3.14,7.39,5.24,.037,.07);
  for(const x of [-11,-7.96,-5.33,5.33,9.5,14.28]){
    const y=x>0?3.76:4.12;
    for(let j=0;j<3;j++){
      wire(iron,[[x,y+.26,.51],[x-.34,y-j*.21-.13,.73],[x-.11,y-.6-j*.23,.72],
        [x+.29,y-.37-j*.16,.51],[x+.32,y+.18,.42]],.019);
    }
    sign(String(12+Math.round(x)),x,2.34,.28,.47,.3,0xbddaf4,0,false,.69);
  }
  for(let j=0;j<4;j++){
    const x=-8.13+j*4.38;
    box(steel,x,4.11,8.41,.07,.08,1.35);
    cyl(iron,x,3.68,7.88,.027,.86);
    box(blue,x,3.19,7.88,.68,.067,.19);
    glow(x,3.12,7.74,0x5bcaff,2.26,1.31,.62);
  }

  batch(null);collectShop=true;
  // Recessed shopfront, rolled door and transom. Sight lines from outside
  // run through the windows to the bench, tool wall and rear counter.
  box(oak,0,-.098,-4.48,10.8,.2,9);
  box(brick,0,2.2,-9.12,10.8,4.5,.28);
  for(const s of [-1,1]) {
    box(brick,5.32*s,2.2,-4.5,.26,4.5,9);
    box(brick,4.91*s,2.14,-.08,.96,4.42,.64);
    box(walnut,3.1*s,.4,-.03,2.83,.83,.32);
    box(oak,3.1*s,.86,.07,2.96,.12,.52);
    box(glass,3.08*s,1.95,.02,2.64,2,.02);
    for(let i=0;i<=4;i++){
      const x=(1.72+i*.67)*s;
      box(iron,x,1.97,.06,.047,2.22,.12);
      if(i===0||i===4)box(steel,x,1.59,.02,.18,3.2,.31);
    }
    for(const y of [1,2.58,2.99]) box(iron,3.08*s,y,.07,2.8,.061,.12);
    for(let j=0;j<7;j++)box(steel,3.08*s,2.97-j*.065,.15,2.62,.042,.13,0,.27);
    cyl(steel,s*1.59,1.57,.23,.032,3.14);
    prop("industrial_wall_lamp",s*4.85,2.1,.39);
    glow(s*4.85,2.36,.52,0xff9932,2,2,.73);
    box(warm,s*4.85,2.35,.511,.109,.19,.08);
    for(const x of [1.91,4.26])wire(iron,[[x*s,4.47,.1],[x*s,3.22,1.54]],.032);
    for(let i=0;i<3;i++)prop("wooden_crate_02",s*(3.76-i*.51),0,-.88,.03*i,.83);
  }
  box(steel,0,3.74,-.035,9.09,1.49,.48);
  for(let i=0;i<8;i++)box(walnut,0,3.19+i*.15,.241,8.91,.146,.088);
  sign("W O O D W O R K S",0,3.77,.301,5.36,.87,0xffbb61,0,false,4.6);
  sign("Nº  17",-3.58,3.76,.302,1.08,.35,0xffd18a);
  sign("木  工  所",3.53,3.76,.302,1.22,.36,0xffd18a);
  box(steel,0,4.41,.32,9.5,.16,.91);
  for(const x of [-2.52,2.52]){
    box(warm,x,4.31,.68,3.45,.046,.062);
    glow(x,4.18,.65,0xff8728,5,1.8,.36);
  }
  box(rust,0,3.18,.82,9.24,.092,1.51,0,.13);
  box(iron,0,3.07,1.56,9.32,.16,.11);
  for(let i=-16;i<=16;i++)box(steel,i*.28,3.22,.82,.036,.059,1.53,0,.13);
  box(shutter,0,2.95,-.05,3.28,.38,.25);
  box(warm,0,2.82,.32,2.84,.052,.07);
  glow(0,2.75,.46,0xffac59,5,1,.55);
  prop("utility_box_02",4.95,.7,.43,0,.64);
  for(const x of [4.62,4.7,4.78])cyl(iron,x,1.46,.29,.022,2.9);

  box(walnut,0,4.29,-4.5,10.6,.22,9);
  for(let j=0;j<7;j++){
    const z=-.38-j*1.38;
    box(walnut,0,3.96,z,10.64,.41,.23);
    for(const s of [-1,1])box(oak,s*4.67,3.36,z,.19,1.44,.19,0,0,-.78*s);
  }
  for(const x of [-3.4,-3.11,4.51])cyl(steel,x,3.6,-4.46,.108,8.9,half);
  function pendant(x,y,z) {
    cyl(iron,x,(4+y)/2,z,.016,4-y);
    cyl(brass,x,y+.21,z,.118,.14);
    solid(new T.CylinderGeometry(.125,.397,.23,32),iron,x,y+.04,z,1,1,1);
    cyl(brass,x,y-.078,z,.401,.033);
    cyl(warm,x,y-.105,z,.368,.03);
    glow(x,y-.17,z,0xffac53,2.43,1.96,.59);
  }
  pendant(-1.51,2.56,-3.52);pendant(2.73,2.61,-3.38);pendant(.39,2.96,-7.16);
  function table(x,z,w,d) {
    for(const a of [-1,1]){
      const t=x+a*(w*.5-.17);
      for(const b of [-1,1]){
        const p=z+b*(d*.5-.13);
        box(walnut,t,.42,p,.134,.84,.14);
        box(iron,t,.062,p,.151,.124,.156);
        shadow(t,.003,p,.66,.66);
      }
      box(oak,t,.24,z,.123,.14,d-.17);
      box(walnut,x,.75,z+a*(d*.5-.09),w-.14,.17,.075);
    }
    box(oak,x,.243,z,w-.31,.083,d-.22);
    box(walnut,x,.841,z,w,.089,d);
    for(let k=0;k<6;k++)box(pine,x,.895,z+(k-2.5)*d/6,w+.012,.05,d/6-.001);
    shadow(x,.003,z,w*1.91,d*2.12);
  }
  table(-1.59,-3.54,2.79,1.26);table(2.82,-3.51,2.31,1.32);
  table(-3.65,-6.82,2.34,1.03);table(.18,-8.29,4.96,1.09);
  prop("metal_toolbox",-1.95,.294,-3.43,.09);
  prop("bench_vice_01",-2.71,.831,-3.015,-.05);
  prop("hand_plane_no4",-2.3,.921,-3.55,.28,1.23);
  prop("wooden_hammer_01",-1.94,.922,-3.18,-1.12,1.2,half);
  prop("measuring_tape_01",-.53,.926,-3.2,.6);
  prop("small_oil_can_01",-2.76,.921,-3.87);
  prop("metal_stool_01",-2.59,0,-2.32,1,.86);
  prop("metal_stool_01",3.64,0,-2.51,.7,.86);
  prop("desk_lamp_arm_01",3.49,.92,-3.93,-half);
  prop("metal_tool_chest",-.34,.922,-8.45);
  prop("drill_press_01",1.85,.923,-8.31,-.35,1.25);
  prop("drawer_cabinet",4.44,0,-8.42,-.15,1.16);
  prop("industrial_caged_sconce",4.13,2.46,-8.83,0,.57);
  prop("wooden_ladder",-4.76,0,-2.66,1.52,1.13);
  prop("wooden_broom",-4.64,0,-1.68,.31,1.06,0,-.19);
  prop("cardboard_box_01",-.17,.29,-8.22,.23);
  prop("cardboard_box_01",4.23,2.19,-8.39,-.18);
  for(let j=0;j<14;j++){
    box(j%2?oak:pine,-4.81+(j%3)*.139,1.44,-3.75-j*.127,.119,2.72+rand()*.49,.106,0,.05,.16);
    box(j%3?pine:oak,4.75,.32+j*.181,-3.41,.52,.139,2.51+rand()*.82,.04*rand());
  }
  for(const z of [-2.46,-4.27]){
    box(iron,4.94,1.62,z,.11,3.24,.11);
    for(let k=0;k<4;k++)box(steel,4.76,.22+k*.72,z,.83,.063,.093);
  }
  for(let i=0;i<35;i++) {
    const x=rand()*1.26-2,z=-3.43+rand()*.39;
    box(pine,x,.921,z,.007,.002,.029+rand()*.09,rand()*pi);
  }
  // Peg rail, fitted cabinets and spare stock.
  box(walnut,.1,2.16,-8.93,5.33,2.36,.085);
  for(let j=0;j<24;j++)box(j%3?pine:oak,-2.46+j*.22,2.12,-8.84,.213,2.14,.089);
  for(const y of [1.44,2.31,3.16])box(walnut,.09,y,-8.73,5.29,.089,.09);
  for(let j=0;j<12;j++){
    const x=-.95+j*.128;
    cyl(j%3?walnut:rust,x,2.45,-8.623,.041,.28);
    cyl(brass,x,2.33,-8.623,.043,.051);
    box(trim,x,2.12,-8.62,.052,.4,.019);
    cyl(iron,x,2.293,-8.61,.059,.04);
  }
  for(let j=0;j<4;j++){
    prop("handsaw_wood",-1.74,1.52+j*.34,-8.606,half,1.42);
    prop(j%2?"cross_pein_hammer":"wooden_hammer_01",.91+j*.26,2.08,-8.572,0,1.58);
  }
  for(const j of [-1,1]){
    const x=3.49+j*.39;
    box(walnut,x,1.34,-6.76,.773,2.68,.71);
    box(oak,x,1.34,-6.389,.744,2.56,.069);
    for(const s of [-1,1])box(pine,x+s*.311,1.35,-6.341,.096,2.53,.042);
    for(const y of [.159,1.35,2.536])box(pine,x,y,-6.341,.535,.108,.042);
    cyl(brass,x+j*.23,1.16,-6.247,.019,.27);
    for(const y of [1.05,1.27])cyl(brass,x+j*.23,y,-6.29,.018,.1,half);
  }
  for(const x of [3.384,3.596])cyl(iron,x,1.316,-6.264,.033,.116,half);
  // Tube monitor. The screen is filled only with locally retrieved evidence.
  box(iron,-1.49,1.47,-8.31,1.29,1.04,.72);
  box(steel,-1.49,1.51,-7.93,1.24,.91,.057);
  box(black,-1.55,1.5,-7.88,1.038,.813,.082);
  for(let i=0;i<14;i++)box(iron,-.955,1.35+i*.03,-7.89,.098,.013,.023);
  cyl(brass,-.95,1.23,-7.87,.045,.07,half);
  box(lit(0xff4112,3),-.956,1.15,-7.873,.048,.018,.025);
  const monitor=card(new T.MeshBasicMaterial({color:0x17242c}),-1.55,1.5,-7.83,.981,.747);
  glow(-1.54,1.52,-7.76,0x88dfff,2.2,1.93,.18);
  for(let j=0;j<7;j++){
    box(j%2?oak:pine,-3.83,.931+j*.047,-6.95,1.63,.045,.33,.14*rand());
    box(pine,2.61,.926+j*.006,-3.29,.67,.005,.51,.11*rand());
  }
  for(const x of [2.1,3.18,3.24])cyl(brass,x,.939,-3.43,.011,.28,half,.23);
  for(let j=0;j<4;j++){
    cyl(pine,2.29+j*.13,.986,-3.84,.058,.58,half,.12);
    cyl(iron,2.29+j*.13,.986,-3.84,.06,.023,half,.12);
  }

  prop("wall_clock",-3.47,2.67,-8.88,0,1.71);
  prop("tool_cart",-3.69,0,-8.34,.18);
  prop("garden_gloves_01",-2.88,.923,-7.11,-.12);
  prop("spray_paint_bottles",.46,.923,-8.48,.57,1.35);
  prop("spray_paint_bottles",3.18,2.688,-6.59,-.14);
  prop("spray_paint_bottles",3.42,2.688,-6.64,.18,1.2);
  prop("garden_hose_wall_mounted_01",-5.01,1.49,-6.82,half,1.37);
  prop("metal_toolbox",-4.14,.29,-6.72,.11);
  prop("cardboard_box_01",2.2,.29,-3.46,.19);
  prop("cardboard_box_01",2.93,.29,-3.63,-.26,1.17);
  for(let j=0;j<3;j++){
    const a=-2.02+j*.188;
    wire(iron,[[a,3.79,-8.17],[a-.03,3.41,-8.64],[a+.11,3.2,-8.66],[-3.17,2.16,-8.76],
      [-4.92,2.29,-8.77],[-4.89,3.61,-8.32]],.019);
  }
  for(let j=0;j<12;j++){
    const x=.94+j*.086;
    cyl(j%2?brass:steel,x,2.92,-8.65,.021,.33+.28*Math.sin(j*3));
  }
  for(let j=0;j<5;j++) {
    const x=-4.79+j*.23,h=1.03+.15*j;
    box(iron,x,1+h*.5,-8.81,.03,h,.062);
    for(const y of [1.22,1+h]) {
      box(rust,x,y,-8.71,.072,.068,.32);
      cyl(brass,x,y-.07,-8.59,.023,.19);
    }
  }
  for(const y of [1.09,2.16,2.88]) {
    box(walnut,-5.03,y,-4.26,.34,.084,2.78);
    box(steel,-4.85,y,-4.26,.044,.093,2.82);
  }
  for(const x of [-2.65,-.53]){
    for(let j=0;j<6;j++)cyl(iron,x,.922,-3.97+j*.179,.014,.004);
  }
  // Small curls under the plane, scored cut lines and dust under the trestle.
  for(let j=0;j<27;j++){
    const x=-2.11+rand()*.41,z=-3.72+rand()*.31;
    solid(new T.TorusGeometry(.014+rand()*.009,.003,4,10,4.77),pine,x,.94,z,1,1,1,rand()*pi,rand(),rand()*pi);
  }
  for(let j=0;j<104;j++){
    const x=-3.09+rand()*1.81,z=-4.6+rand()*2.26;
    box(j%2?pine:walnut,x,.005,z,.005+rand()*.017,.003,.015+rand()*.068,rand()*pi);
  }
  shadow(3.48,.003,-6.57,3.55,2.6);
  shadow(4.73,.003,-3.53,2.43,5.21);
  shadow(-4.83,.003,-4.14,2.65,6.63);
  for(const z of [-.4,-8.83])for(const x of [-4.19,4.19])shadow(x,.003,z,5.6,3.68);
  for(let j=0;j<4;j++){
    const x=-2.23+j*.102;
    box(j%2?pine:oak,x,1.112,-1.04,.079,2.19,.069,0,.083,.02);
  }

  // Edge-lit window casing sample behind the west storefront.
  for(let j=0;j<4;j++) {
    const w=1.56+j*.094;
    for(const s of [-1,1])box(j%2?pine:oak,-3.14+s*w*.5,1.34,-1.26,.061,2.68,.105+j*.043);
    box(j%2?pine:oak,-3.14,2.68+j*.047,-1.26,w+.19,.061,.106+j*.047);
  }
  batch(null);
  collectShop=false;
  const city=districts({scene,roof,box,cyl,prop,glow,sign,shadow,lit,mat,rand,card,batch,
    cement,brick,dark,rust,glass,iron,steel,brass,trim,oak,pine,walnut,shutter,warm,black,blue});
  batch(null);
  const stations=[
    ["bench","Joinery bench", -1.3,1.06,-3.45, -.95,-1.98,1.63,1.12],
    ["bend","Bending jig",-3.46,1.34,-6.78, -3.01,-5.33,1.97,1],
    ["trim","Casing sample",-3.13,1.59,-1.29, -3.59,-2.88,2.13,2.56],
    ["tools","Tool wall",.92,1.98,-8.32, .64,-6.6,2.74,2.37],
    ["screen","Workshop TV",-1.5,1.54,-7.86, -1.14,-6.19,1.46,1.18],
    ["cabinet","Fitted cabinet",3.46,1.43,-5.99, 2.83,-4.65,1.76,2.47],
    ["desk","Order book",2.57,.986,-3.27, 2.37,-2.23,.92,.51],
    ["plans","Drafting table",3.54,1.02,-3.53, 3.04,-2.12,.85,.75],
    ["rack","Timber rack",4.55,1.66,-3.5, 4.11,-1.62,.64,2.87],
  ].map(([id,name,x,y,z,a,b,w,h])=>{
    const pos=new V(x,y,z),eye=new V(a,1.59,b);
    return {id,name,pos,eye,place:"workshop",bounds:new T.Box3().setFromCenterAndSize(pos,new V(w,h,id==="rack"?2.88:.68))};
  });
  stations.push(...city.stations);
  const kit=parts(texture("rough_wood"));
  for(const s of stations){
    s.sheet=s.id==="screen"||s.id===s.place+"-2";
    if(s.id==="screen")s.screen=true;
  }
  const timer=installWork(scene,stations,monitor,refresh,kit);
  const walls=displays(scene,art,kit,libraryModels,{iron,brass,walnut,warm},refresh);
  const surfaces=new Map([["workshop",shopSurfaces]]);
  for(const {p,detailed} of city.groups){
    const meshes=[];
    detailed.traverse(o=>{if(o.userData.solid)meshes.push(o);});
    surfaces.set(p.id,meshes);
  }
  const cases=archive(scene,art,operate,reduced);
  let active,inventory,loaded=-1,targets,fixtures,jobs=[];
  const byRoom=new Map(stations.map(s=>[s.place,stations.filter(t=>t.place===s.place)]));
  function furnish(room){
    const previous=active;
    const board=room&&stations.find(s=>s.place===room.id&&s.sheet);
    const items=board?.queue;
    jobs=byRoom.get(room?.id)||[];
    cases.update(room,board,jobs);
    if(active===room&&inventory===items&&loaded===revision){
      if(board?.tiles&&!board.full)board.resolution(true);
      return;
    }
    active=room;inventory=items;loaded=revision;
    const groups=walls.update(room,items,revision);
    targets=new Map(walls.targets);
    fixtures=[];
    for(const s of stations){
      if(s.sheet&&s.item&&s.queue.length>1&&s.place===previous?.id&&previous!==room)s.resolution(false);
    }
    if(!room)return;
    if(board?.item&&items.length>1)board.resolution(true);

    fixtures.push(...surfaces.get(room.id)||[]);
    if(walls.root)fixtures.push(walls.root);
    for(const object of objects){
      if(object.room!==room)continue;
      fixtures.push(object.holder);
      const group=groups?.forProp(object.name);
      // Even an unmatched foreground object blocks clicks through it.
      targets.set(object.holder,group?{...group,object}:null);
    }
    refresh();
  }
  function pick(ray){
    if(!active)return;
    const visible=fixtures.slice();
    if(cases.root)visible.push(cases.root);
    for(const s of jobs){
      if(s.face.visible)visible.push(s.face);
      if(s.sample)visible.push(s.sample);
    }
    const hit=ray.intersectObjects(visible,true)[0];
    if(!hit)return;
    for(let o=hit.object;o;o=o.parent){
      if(cases.targets.has(o))return cases.targets.get(o);
      if(targets.has(o))return targets.get(o);
      for(const s of jobs){
        if(o===s.sample)return s;
        if(o!==s.face)continue;
        if(!s.item)return null;
        return s.tiles&&!s.stopVideo?tileAt(s.tiles,hit.uv)||s:s;
      }
    }
    if(hit.point.y<.05)return;
    if(!hit.object.userData.solid)return null;
    // The counter fronts, tool rails and drawer handles are baked into
    // shared geometry. Only a visible triangle can select a station.
    const candidates=jobs.filter(s=>s.item&&s.bounds.containsPoint(hit.point));
    return candidates.sort((a,b)=>a.pos.distanceToSquared(hit.point)-b.pos.distanceToSquared(hit.point))[0]||null;
  }
  return {stations,road,wet,timer,glow,city,pick,furnish,animate:cases.animate};
}

// Render a real local still or a printed excerpt at each occupied station.
// Detached loads must never paint over the next search.
function installWork(scene,stations,tv,refresh,kit) {
  const cache=new Map(),paper=new T.PlaneGeometry(1,1);
  const amber=new T.MeshBasicMaterial({color:new T.Color(3,1.24,.22)});
  for(const s of stations) {
    const {id,pos}=s;
    const print=new T.Mesh(paper,new T.MeshStandardMaterial({roughness:.9,side:T.DoubleSide}));
    print.scale.set(.48,.36,1);print.position.copy(pos);
    switch(id){
      case "desk": print.position.y=.970;print.rotation.set(-half,0,.084);break;
      case "plans": print.position.set(3.41,.937,-3.39);print.rotation.set(-half,0,-.18);break;
      case "tools":print.position.set(1.94,2.59,-8.602);break;
      case "rack":print.position.set(4.352,1.56,-2.49);print.rotation.y=-half;break;
      case "trim":print.position.set(-2.41,1.58,-1.401);print.rotation.y=Math.PI;break;
      case "cabinet":print.position.set(3.82,2.12,-6.287);break;
      case "bench":print.position.set(-.69,.926,-3.77);print.rotation.set(-half,0,-.16);break;
      case "bend":print.position.set(-2.915,.927,-6.62);print.rotation.set(-half,0,.17);break;
    }
    if(s.print){
      const [x,y,z,ry,rx,w,h]=s.print;
      print.position.set(x,y,z);print.rotation.set(rx,ry,0,"YXZ");print.scale.set(w,h,1);
      if(s.screen){
        print.material.dispose();
        print.material=new T.MeshBasicMaterial();
      }
    }
    print.receiveShadow=true;print.visible=false;scene.add(print);
    const dot=new T.Mesh(new T.SphereGeometry(.018,10,8),amber);
    dot.position.copy(id==="screen"?new V(-.957,1.14,-7.85):print.position);
    if(id!=="screen")dot.position.add(new V(-print.scale.x*.45,print.scale.y*.41,.008).applyQuaternion(print.quaternion));
    dot.visible=false;scene.add(dot);

    if(s.drawer)s.move=t=>{
      const delta=s.drawer.direction*.52*t;
      s.drawer.part.position.z=delta;

    };
    s.face=id==="screen"?tv:print;
    s.resolution=full=>{
      if(s.stopVideo||s.full===full)return;
      s.full=full;
      const map=contactSheet(art,s,refresh,full);
      const face=s.face;
      face.material.map?.dispose();face.material.map=map;
      if(!s.screen){face.material.emissive.set(0xffffff);face.material.emissiveIntensity=.25;face.material.emissiveMap=map;}
      face.material.needsUpdate=true;
    };
    s.show=(item)=>{
      if(s.drawer)s.move(0);
      s.stopVideo?.();
      const face=id==="screen"?tv:print;
      dot.visible=!!item;print.visible=!!item&&id!=="screen";
      if(s.sample)scene.remove(s.sample);
      s.sample=null;s.item=item;s.frame=0;s.phase=0;s.open=false;
      face.material.map?.dispose();
      s.tiles=null;s.full=null;
      face.material.map=null;face.material.needsUpdate=true;
      if(face.material.isMeshStandardMaterial){
        face.material.emissiveMap=null;face.material.emissive.set(0);
      }
      if(!item) {if(face===tv)face.material.color.set(0x17242c);return;}
      if(s.sheet&&s.queue.length>1){
        face.material.color.setScalar(s.screen ? .79 : .63);
        s.resolution(false);
        return;
      }
      const st=study(item);
      const folding=id==="cabinet"&&st?.[1]==="Folding shelves";
      if(st&&(folding||["bench","bend"].includes(id))){
        const key=id+st[1];
        if(!cache.has(key))cache.set(key,model(st,kit));
        const sample=cache.get(key);
        s.move=folding?t=>sample.move(1-t):sample.move;
        s.move(0);
        const g=s.sample=sample.g;
        g.scale.setScalar(folding?.354:.247);g.rotation.y=folding?0:-.27;
        g.position.set(0,0,0);
        const b=new T.Box3().setFromObject(g,true);
        if(folding)g.position.set(3.49,1.316,-5.914);
        else g.position.set(pos.x,(id==="bend"?1.24:.926)-b.min.y,pos.z);
        scene.add(g);
      }
      const map=art(768,576,(c,w,h)=>{
        c.fillStyle="#ede2c5";c.fillRect(0,0,w,h);
        c.fillStyle="#a74d23";c.font="bold 25px monospace";
        c.fillText(s.name.toUpperCase()+"    /    "+item.byline,40,55);
        c.fillRect(40,78,688,4);
        c.fillStyle="#291f1b";
        let y=136;
        for(const [txt,font,dy] of [[item.title,"bold 35px serif",41],[item.match||item.blurb||"","26px serif",32]]) {
          c.font=font;let line="";
          for(const word of txt.split(/\s+/)){
            if(c.measureText(line+word).width>679){c.fillText(line,40,y);line="";y+=dy;}
            line+=word+" ";
            if(y>534)break;
          }
          if(y<=534)c.fillText(line,40,y);
          y+=dy+17;
        }
      });
      face.material.color.setScalar(face===tv||s.screen?1.1:.65);
      face.material.map=map;
      const frames=item.stills||[];
      s.next=i=>{
        if(!frames.length)return;
        const img=new Image(),index=i%frames.length;
        img.onload=()=>{
          if(face.material.map!==map)return;
          const c=map.image.getContext("2d"),k=Math.min(752/img.width,556/img.height);
          const w=k*img.width,h=k*img.height;
          c.fillStyle=face===tv||s.screen?"#06101a":"#e7dec5";c.fillRect(0,0,768,576);
          c.drawImage(img,(768-w)/2,(576-h)/2,w,h);
          if(face===tv) {
            c.fillStyle="rgba(0,0,0,.23)";
            for(let j=0;j<576;j+=4)c.fillRect(0,j,768,1);
          }
          map.needsUpdate=true;s.frame=index;refresh();
        };
        img.src=frames[index].src;
      };
      s.next(0);
    };
  }
  let last=0;
  const screens=stations.filter(s=>s.id==="screen"||s.screen);
  return (t,pos)=>{
    if(t-last>5&&!reduced) {
      last=t;
      for(const screen of screens)if(!screen.tiles&&!screen.stopVideo&&screen.item?.stills.length>1&&screen.pos.distanceTo(pos)<13)
        screen.next(screen.frame+1);
    }
  };
}
