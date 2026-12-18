/* Pearl scales, translucent fins and a luminous view of the articulated koi. */
import {Mesh,PlaneGeometry,Vector3,MeshBasicNodeMaterial,DoubleSide,AdditiveBlending} from './vendor/three.webgpu.js';
import {positionGeometry,normalView,modelViewMatrix,uv,abs,max,mix,vec2,vec3,vec4,uniform,
  smoothstep,texture,sin,fract,fwidth,mx_noise_float} from './vendor/three.tsl.js';

// One pixel in projected space, fading out before adjacent lines alias.
function strand(coord,width=1){
  const pitch=max(fwidth(coord),.0001);
  const distance=abs(fract(coord.add(.5)).sub(.5)).div(pitch);
  return smoothstep(0,width,distance).oneMinus().mul(smoothstep(.23,.65,pitch).oneMinus());
}
function fan(count){
  const r=uv().x.mul(count-1),split=smoothstep(.18,.74,uv().y.oneMinus()).mul(.25);
  return max(strand(r.add(split)),strand(r.sub(split)));
}

export function pearlSkin(map,kind){
  const axis=uv().x,side=abs(uv().y.sub(.5));
  const grain=mx_noise_float(positionGeometry.mul(74));
  const islands=mx_noise_float(positionGeometry.mul(8)).add(grain.mul(.24));
  // The swatch wraps continuously over the back, fading into the smooth
  // scaleless cheek. Keep the belly light even on the redder flank.
  const coord=vec2(axis.sub(.18).mul(1.16),side.mul(1.64).add(.31).add(islands.mul(.018)));
  const scale=texture(map,coord).rgb;
  const white=vec3(1,.92,.77).mul(grain.mul(.08).add(.85));
  const red=vec3(.94,.049,.008).mul(grain.mul(.16).add(.89));
  const mask=smoothstep(.23,.28,axis.add(grain.mul(.02)));
  const cap=positionGeometry.sub(vec3(-.496,.142,.014)).length().add(islands.mul(.037));
  const head=mix(red,white,smoothstep(.137,.148,cap));
  const hi=smoothstep(.17,.4,scale.g.add(islands.mul(.12)));
  const pattern=mix(scale.mul(vec3(1.1,.76,.64)),white.mul(scale.r.mul(1.37)),hi);
  const gill=positionGeometry.x.add(.377).add(positionGeometry.y.add(.015).abs().pow(2).mul(6.5));
  const cover=smoothstep(.009,.086,positionGeometry.y.add(.018).abs()).oneMinus();
  const seam=smoothstep(.001,.009,gill.abs()).oneMinus().mul(cover);
  const pearl=mix(head,pattern,mask).mul(seam.mul(.38).oneMinus());
  if(kind==='showa'){
    const ink=mx_noise_float(positionGeometry.mul(9).add(4)).add(grain.mul(.21));
    return mix(pearl,vec3(.009,.014,.023),smoothstep(.12,.29,ink.add(axis.mul(.22))));
  }
  if(kind==='ogon'){
    const gold=mix(vec3(1,.44,.036),vec3(1,.83,.38),smoothstep(.16,.43,side.add(islands.mul(.19))));
    return gold.mul(mix(white.r,scale.r.mul(1.33),mask));
  }
  return pearl;
}

export function finSilk(material,name,kind){
  const ray=fan(parseInt(name.split(' ')[3],10));
  const base=kind==='ogon'?vec3(1,.75,.3):vec3(.93,.86,.69);
  material.colorNode=base.mul(ray.mul(.17).add(.75));
  material.opacityNode=uv().y.mul(.38).add(.21).add(ray.mul(.13));
}

const palettes={
  kohaku:[[.018,.52,1],[.13,1,.87],[1,.36,.075]],
  showa:[[.29,.13,1],[.98,.36,.93],[.18,.91,1]],
  ogon:[[1,.135,.03],[1,.75,.16],[1,.93,.64]],
};

// Two short wakes sample the actual tips of the deformed caudal lobes.
// Age is measured in simulation seconds so pause and redraws add no length.
function tailWake(scene,asset,fish,color,own,ownGeometry){
  const tail=asset.getObjectByName('Caudal_membrane');
  const points=tail.geometry.attributes.position;
  const lobes=[0,0];
  for(let i=1;i<points.count;i++){
    if(points.getY(i)>points.getY(lobes[0]))lobes[0]=i;
    if(points.getY(i)<points.getY(lobes[1]))lobes[1]=i;
  }
  const duration=1.35,rows=48,history=[];
  const material=own(new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide,blending:AdditiveBlending}));
  material.forceSinglePass=true;
  const streak=strand(uv().x.mul(4).add(.5),1.15);
  // MSAA can extrapolate the centre of a partly covered pixel beyond
  // a thin triangle. Negative bases in fractional powers poison glow mips.
  const vignette=sin(uv().x.clamp(0,1).mul(Math.PI));
  material.fragmentNode=vec4(color,streak.mul(.49).add(.08).mul(vignette).mul(uv().y.clamp(0,1).pow(1.65)));
  const ribbons=lobes.map(()=>{
    const ribbon=new Mesh(ownGeometry(new PlaneGeometry(1,1,1,rows)),material);
    ribbon.frustumCulled=false;scene.add(ribbon);
    return ribbon;
  });
  const point=new Vector3();
  return {
    set(active){history.length=0;for(const ribbon of ribbons)ribbon.visible=active;},
    update(){
      if(history[0]?.time===fish.age)return;
      history.unshift({time:fish.age,tips:lobes.map(i=>tail.getVertexPosition(i,new Vector3()).applyMatrix4(tail.matrixWorld))});
      while(history.length>2&&history.at(-2).time<fish.age-duration)history.pop();
      ribbons.forEach((ribbon,index)=>{
        const buffer=ribbon.geometry.attributes.position;
        let j=0;
        for(let i=0;i<=rows;i++){
          const age=i*Math.min(duration,fish.age-history.at(-1).time)/rows,time=fish.age-age;
          while(j+1<history.length&&history[j+1].time>time)j++;
          const a=history[j],b=history[j+1]??a;
          point.lerpVectors(a.tips[index],b.tips[index],Math.min(1,(a.time-time)/Math.max(.00001,a.time-b.time)));
          const width=(.011+.036*age)*fish.bodyScale;
          buffer.setXYZ(i*2,point.x,point.y-width,point.z);
          buffer.setXYZ(i*2+1,point.x,point.y+width,point.z);
        }
        buffer.needsUpdate=true;
      });
    },
  };
}

export function createWireLook(scene,asset,fish,kind,own,ownGeometry){
  const phase=uniform(fish.phase),[base,tip,core]=palettes[kind].map(c=>vec3(...c));
  const wake=tailWake(scene,asset,fish,tip,own,ownGeometry);
  const length=positionGeometry.x.add(.66);
  const pulse=sin(phase.sub(length.mul(4.8))).mul(.5).add(.5).clamp(0,1).pow(5);
  const rim=abs(normalView.z).oneMinus().abs().pow(2);
  const tint=mix(base,tip,smoothstep(-.13,.23,positionGeometry.y.add(pulse.mul(.12))));
  const glow=tint.mul(pulse.mul(.39).add(.77));
  function luminous(rgb,alpha,additive=true){
    const mat=own(new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide}));
    mat.forceSinglePass=true;
    if(additive)mat.blending=AdditiveBlending;
    mat.fragmentNode=vec4(rgb,alpha);
    return mat;
  }

  // Surface coordinates follow the skinned mesh through a turn. A sparse
  // network of meridians shows curvature without showing tessellation seams.
  const rings=strand(uv().x.mul(42)),longitudes=strand(uv().y.mul(32));
  const knots=rings.mul(longitudes);
  const density=rings.mul(.28).add(longitudes.mul(.42)).add(knots.mul(.49)).add(rim.mul(.42)).add(.022);
  const shell=luminous(glow,density);
  const centreline=positionGeometry.x.add(.18).mul(4.87).cos().mul(.033).add(.04);
  const nearCore=smoothstep(.009,.024,positionGeometry.y.sub(centreline).abs()).oneMinus();
  const ivory=mix(glow,vec3(.84,.98,1),.51).mul(rim.mul(.61).add(.52));
  const bone=luminous(mix(ivory,core.mul(pulse.add(.93)),nearCore),.77,false);
  const spine=luminous(core.mul(pulse.mul(1.45).add(.9)),.94,false);
  const skull=luminous(glow,rim.mul(.48).add(.065));
  // Fade the far eye in profile. Looking down the length of the fish
  // reveals both eyes, with the same smooth falloff through a turn.
  const facing=modelViewMatrix.mul(vec4(0,0,positionGeometry.z.sign(),0)).z;
  const visible=smoothstep(-.39,-.08,facing);
  const eye=luminous(core.mul(2),visible);
  const pupil=luminous(vec3(.002,.005,.009),visible,false);
  const fine=luminous(tip,.76);
  const fins=new Map(),entries=[];
  function select(mesh){
    const name=mesh.name;
    if(name==='Koi_skin'||name.startsWith('Opercular_plate'))return shell;
    if(name.includes('_membrane')){
      const count=parseInt(mesh.material.name.split(' ')[3],10);
      if(!fins.has(count)){
        const edge=smoothstep(0,.045,uv().y).oneMinus();
        const threads=fan(count).mul(.83).add(strand(uv().y.mul(11)).mul(.18));
        fins.set(count,luminous(mix(glow,tip,edge),threads.add(edge.mul(.7)).add(.065)));
      }
      return fins.get(count);
    }
    if(name.startsWith('Anatomy')){
      if(/notochord|radial_joint/.test(name))return spine;
      if(/cranial|opercular|hypural/.test(name))return skull;
      return bone;
    }
    if(name.startsWith('Iris'))return eye;
    if(name.startsWith('Recessed_pupil'))return pupil;
    if(/sensory_barbel|labial_fold/.test(name))return fine;
    return null;
  }
  asset.traverse(mesh=>{
    if(mesh.isMesh)entries.push({mesh,original:mesh.material,visible:mesh.visible,wire:select(mesh)});
  });
  return {
    update(){phase.value=fish.phase;wake.update();},
    set(active){
      wake.set(active);
      for(const {mesh,original,visible,wire} of entries){
        mesh.material=active&&wire?wire:original;
        mesh.visible=active?!!wire:visible;
      }
    },
  };
}
