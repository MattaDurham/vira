/* Pearl scales, translucent fins and a luminous view of the articulated koi. */
import {addOsteology} from './aquarium-osteology.js';
import {MeshBasicNodeMaterial,DoubleSide,Matrix4,Vector3} from './vendor/three.webgpu.js';
import {attribute,positionGeometry,positionWorld,normalView,uv,abs,max,mix,vec2,vec3,vec4,
  uniform,floor,smoothstep,texture,fract,fwidth,mx_noise_float} from './vendor/three.tsl.js';

// One pixel in projected space, fading out before adjacent lines alias.
function strand(coord,width=1){
  const pitch=max(fwidth(coord),.0001);
  const distance=abs(fract(coord.add(.5)).sub(.5)).div(pitch);
  return smoothstep(0,width,distance).oneMinus().mul(smoothstep(.23,.65,pitch).oneMinus());
}
function fan(count){
  const r=uv().x.mul(count).sub(.5),split=smoothstep(.625,1,uv().y.oneMinus()).mul(.25);
  return max(strand(r.add(split)),strand(r.sub(split)));
}

// Staggered cycloid scales. The exposed rim of each scale points aft.
// Filter against screen derivatives before the row spacing becomes subpixel.
function scales(axis,side,noise){
  const row=side.mul(30).add(noise.mul(.14));
  const col=axis.mul(36).add(noise.mul(.09));
  const v=fract(row).sub(.5);
  const x=col.add(floor(row).mul(.5)).add(v.mul(v).mul(1.82));
  const d=fract(x.add(.5)).sub(.5);
  const pitch=max(fwidth(row),fwidth(col));
  const fade=smoothstep(.28,.34,axis).mul(smoothstep(.42,.49,side).oneMinus())
    .mul(smoothstep(.175,.42,pitch).oneMinus());
  const width=max(.059,pitch.mul(.71));
  const crease=smoothstep(0,width.add(.063),abs(d.sub(width.mul(.56)))).oneMinus();
  const lip=smoothstep(0,width.add(.077),abs(d.add(width.mul(.85)))).oneMinus();
  const reflection=normalView.y.mul(.32).add(.48).add(noise.mul(.3));
  return fade.mul(lip.mul(reflection).mul(.32).sub(crease.mul(.15)));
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
  const x=positionGeometry.x,y=positionGeometry.y;
  const gill=x.add(.383).add(y.add(.006).abs().pow(2).mul(5.8));
  const cover=smoothstep(.019,.09,y.abs()).oneMinus();
  const seam=smoothstep(.001,.008,gill.abs()).oneMinus().mul(cover);
  const cheek=smoothstep(.002,.018,gill.add(.012).abs()).oneMinus().mul(cover);
  const shoulder=vec2(x.add(.337),y.add(.078).sub(x.add(.337).mul(.49)).mul(2.65)).length();
  const hip=vec2(x.sub(.07),y.add(.12).sub(x.sub(.07).mul(.35)).mul(2.84)).length();
  const shade=smoothstep(.009,.071,shoulder).oneMinus().add(smoothstep(.005,.055,hip).oneMinus());
  const socket=vec2(x.add(.534),y.sub(.004)).length();
  const orbit=smoothstep(.017,.032,socket).oneMinus().mul(.57);
  const nose=smoothstep(.6,.654,x.negate()).mul(smoothstep(.003,.032,y.add(.038).abs()).oneMinus());
  const lipLine=y.add(.042).sub(x.add(.654).mul(.25)).add(grain.mul(.0017));
  const mouth=smoothstep(.001,.005,lipLine.abs()).oneMinus().mul(smoothstep(-.638,-.602,x).oneMinus());
  const relief=scales(axis,side,islands).add(1).add(cheek.mul(.22)).sub(nose.mul(.34))
    .sub(seam.mul(.34)).sub(shade.mul(.36)).sub(orbit).sub(mouth.mul(.31)).max(.09);
  const pearl=mix(head,pattern,mask).mul(mix(vec3(1),vec3(1,.59,.47),nose));
  if(kind==='showa'){
    const ink=mx_noise_float(positionGeometry.mul(9).add(4)).add(grain.mul(.21));
    return mix(pearl,vec3(.009,.014,.023),smoothstep(.12,.29,ink.add(axis.mul(.22)))).mul(relief);
  }
  if(kind==='ogon'){
    const gold=mix(vec3(1,.44,.036),vec3(1,.83,.38),smoothstep(.16,.43,side.add(islands.mul(.19))));
    return gold.mul(mix(white.r,scale.r.mul(1.33),mask)).mul(relief);
  }
  const tail=smoothstep(.47,.562,x.add(grain.mul(.009)));
  return mix(pearl,white.mul(.96),tail.mul(.83)).mul(relief);
}

export function finSilk(material,name,kind){
  const count=parseInt(name.split(' ')[3],10),ray=fan(count);
  const base=kind==='ogon'?vec3(1,.75,.3):vec3(.97,.93,.84);
  const root=uv().y,noise=mx_noise_float(positionGeometry.mul(96));
  const thick=smoothstep(.57,1,root);
  const leading=smoothstep(.005,.097,uv().x).oneMinus();
  const paired=count===16||count===8;
  const density=thick.mul(.39).add(ray.mul(.16)).add(leading.mul(.18)).add(noise.mul(.066));
  const tint=count===19?smoothstep(.42,.69,uv().x).oneMinus().mul(thick).mul(.43):thick.mul(.13);
  const warm=kind==='ogon'?vec3(1,.47,.09):vec3(.96,.18,.04);
  const tissue=mix(base,warm,tint).mul(ray.mul(.2).add(.88)).mul(noise.mul(.098).add(1));
  // The proximal fan is shaded by the flank and thickened at each
  // insertion. Fade through a soft fold rather than a hard colour seam.
  const join=smoothstep(.61,1,root.add(noise.mul(.05)));
  material.colorNode=paired?tissue.mul(join.mul(.73).oneMinus()):tissue;
  const veil=density.add(root.mul(.14)).add(.245);
  material.opacityNode=(paired?veil.mul(smoothstep(.008,.21,root.oneMinus()).mul(.64).add(.31)):veil).clamp(0,.96);
  material.castShadowNode=vec4(.56,.58,.47,material.opacityNode.mul(.27));
}

// Density colours are consistent across all koi. Mineralised bone is
// ice-white, radial cartilage is amber, the notochord is blue-green.
export function createXRay(asset,own,ownGeometry){
  const n=normalView,rim=n.z.abs().oneMinus().abs().pow(2);
  const light=max(0,n.dot(vec3(-.39,.82,.41)).mul(.69).add(.31));
  // Attenuate the opposite rib cage and far fin through a turn. Measure
  // the two lateral axes on the posed rig, independent of its root scale.
  const skin=asset.getObjectByName('Koi_skin'),facing=uniform(new Vector3());
  const matrix=new Matrix4(),lateral=new Vector3();
  const stations=['spine_00','spine_17','spine_28'].map(name=>skin.skeleton.bones.findIndex(b=>b.name===name));
  const x=positionGeometry.x;
  const side=mix(mix(facing.x,facing.y,smoothstep(-.35,.075,x)),facing.z,smoothstep(.075,.43,x));
  const foreground=smoothstep(-.121,.042,positionGeometry.z.mul(side));
  const depth=smoothstep(-1,.52,positionWorld.z).mul(.58).add(.48)
    .mul(mix(vec3(.095,.23,.39),vec3(1.09,1.16,1.12),foreground));
  // Scattered ivory in the overhead light, cool bounced light on the
  // underside. Sparse mineral pores break up the smooth specular lobe.
  const cold=vec3(.035,.104,.156),ice=vec3(1.12,.995,.705);
  const grain=mx_noise_float(positionGeometry.mul(612));
  const mineral=mx_noise_float(positionGeometry.mul(89));
  const ref=n.dot(vec3(-.23,.85,.47)).mul(.49).add(.51);
  const bounce=vec3(.029,.121,.155).mul(n.y.negate().max(0));
  const highlight=vec3(.29,.32,.29).mul(ref.max(0).pow(16));
  const boneColor=mix(cold,ice,ref.pow(2.24)).add(vec3(.036,.21,.31).mul(rim))
    .add(bounce).add(highlight).mul(grain.mul(.094).add(mineral.mul(.1)).add(.96));
  function tissue(color,alpha=1){
    const mat=own(new MeshBasicNodeMaterial({side:DoubleSide,transparent:alpha!==1,depthWrite:alpha===1}));
    mat.forceSinglePass=true;
    mat.fragmentNode=vec4(color.mul(depth),alpha);
    return mat;
  }
  const bone=tissue(boneColor);
  const relief=attribute('mineral','vec2');
  const pores=smoothstep(.27,.54,grain.add(mineral.mul(.28)));
  const grainColor=vec3(1,.96,.85).mul(grain.mul(.099).add(mineral.mul(.17)).add(1));
  const aged=mix(vec3(1),vec3(.74,.53,.31),pores.mul(.38).add(relief.y.mul(.2)));
  const ivory=mix(vec3(.088,.098,.086),vec3(.91,.817,.615),ref.pow(2.44))
    .add(bounce.mul(.46)).add(highlight.mul(.34)).add(vec3(.048,.154,.19).mul(rim));
  const weathering=mx_noise_float(positionGeometry.mul(42).add(grain.mul(.25)));
  const skull=tissue(ivory.mul(grainColor).mul(aged).mul(relief.x.max(0).pow(1.48))
    .mul(weathering.mul(.19).add(.87)));
  const internal=tissue(boneColor.mul(vec3(.36,.43,.51)));
  const ray=tissue(boneColor.mul(.83).add(vec3(.034,.15,.223)));
  const enamel=tissue(mix(vec3(.065,.021,.005),vec3(1.65,1.16,.46),light.pow(2.1).mul(.92).add(.05))
    .add(rim.mul(vec3(.22,.14,.056))));
  const lamina=tissue(mix(vec3(.009,.08,.151),boneColor,light.mul(.76)).add(rim.mul(.21)),.61);
  const cartilage=tissue(vec3(1.16,.72,.27).mul(light.mul(.95).add(.54)));
  const chord=tissue(vec3(.04,1.26,.91));
  const plate=tissue(boneColor.mul(.81),rim.mul(.36).add(.22));
  const entries=[];
  asset.traverse(mesh=>{
    if(!mesh.isMesh)return;
    let xray=null;
    if(mesh.name.startsWith('Anatomy_')){
      if(mesh.name.includes('radial_joint'))xray=cartilage;
      else if(mesh.name.includes('notochord'))xray=chord;
      else if(/opercular|hypural/.test(mesh.name))xray=plate;
      else xray=bone;
    }
    entries.push({mesh,original:mesh.material,visible:mesh.visible,xray});
  });
  const supports=addOsteology(asset,{bone,ray,cartilage,lamina,enamel,skull,internal},ownGeometry);
  return {
    update(){
      for(let j=0;j<stations.length;j++){
        const i=stations[j];
        matrix.multiplyMatrices(skin.skeleton.bones[i].matrixWorld,skin.skeleton.boneInverses[i]);
        facing.value.setComponent(j,lateral.set(0,0,1).transformDirection(matrix).z);
      }
      supports.update();
    },
    set(active){
      for(const {mesh,original,visible,xray} of entries){
        mesh.visible=active?!!xray:visible;
        mesh.material=active&&xray?xray:original;
      }
      for(const mesh of supports.meshes)mesh.visible=active;
    },
  };
}
