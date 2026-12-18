/* Body sections and fin insertions for the swimming desktop koi. */

const mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x){
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

// Shape-preserving cubic through samples in metres. Independent tangents
// for the back, belly and flanks prevent a shoulder at the narrow wrist.
export function sections(rows){
  const slope=(i,k)=>(rows[i+1][k]-rows[i][k])/(rows[i+1][0]-rows[i][0]);
  const derivatives=rows.map((row,i)=>row.map((_,k)=>{
    if(!i)return slope(0,k);
    if(i===rows.length-1)return slope(i-1,k);
    const a=slope(i-1,k),b=slope(i,k);
    return a*b<=0?0:2*a*b/(a+b);
  }));
  return x=>{
    let lo=0,hi=rows.length-1;
    while(hi-lo>1){const mid=(hi+lo)>>1;if(rows[mid][0]>x)hi=mid;else lo=mid;}
    const dx=rows[hi][0]-rows[lo][0],t=Math.min(1,Math.max(0,(x-rows[lo][0])/dx));
    return rows[lo].slice(1).map((a,i)=>{
      const k=i+1,b=rows[hi][k];
      return mix(a,b,t*t*(3-2*t))+dx*t*(1-t)*((1-t)*derivatives[lo][k]-t*derivatives[hi][k]);
    });
  };
}

const trunk=sections([
  // station, dorsal edge, ventral edge, half breadth
  [.02,.182,-.144,.111],[.10,.169,-.133,.097],[.19,.144,-.116,.078],
  [.285,.111,-.093,.060],[.38,.078,-.067,.043],[.45,.062,-.055,.034],
  [.484,.060,-.054,.031],[.515,.063,-.058,.026],[.538,.067,-.063,.018],
  [.56,.051,-.047,.009],[.58,.012,-.008,.0008],
]);

function originalSections(skin){
  const rings=new Map(),p=skin.geometry.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i);
    if(x<-.42)continue;
    if(!rings.has(x))rings.set(x,[x,-Infinity,Infinity,0]);
    const r=rings.get(x);
    r[1]=Math.max(r[1],p.getY(i));r[2]=Math.min(r[2],p.getY(i));r[3]=Math.max(r[3],Math.abs(p.getZ(i)));
  }
  return sections([...rings.values()].sort((a,b)=>a[0]-b[0]));
}

// A separate insertion for every principal ray. Both paired fins begin
// just inside the flank. The outermost leading ray sits higher on the girdle.
function pairedBase(pectoral,u,side,profile){
  const x=pectoral?-.364+.048*u:.04+.042*u;
  const [top,bottom,width]=profile(x);
  const angle=pectoral?.696-.142*u:1.05-.094*u;
  return [x,(top+bottom)/2-(top-bottom)*.5*Math.sin(angle),side*(width-.0015)*Math.cos(angle)];
}

const pectoralEdge=sections([[0,-.249,-.161,.258],[.17,-.208,-.19,.275],[.38,-.158,-.187,.252],
  [.62,-.135,-.153,.201],[.82,-.159,-.119,.163],[1,-.197,-.098,.142]]);
const pelvicEdge=sections([[0,.114,-.185,.151],[.28,.157,-.202,.155],[.53,.19,-.185,.135],
  [.82,.173,-.153,.094],[1,.142,-.13,.078]]);
const tailEdge=sections([[0,.757,.185],[.08,.803,.191],[.16,.811,.169],[.29,.768,.108],
  [.42,.711,.040],[.50,.699,.004],[.58,.714,-.036],[.71,.773,-.116],
  [.84,.818,-.174],[.92,.803,-.192],[1,.745,-.187]]);
const dorsalEdge=sections([[0,-.067,.23],[.09,-.017,.282],[.21,.034,.266],
  [.38,.118,.225],[.69,.273,.167],[.92,.394,.116],[1,.432,.078]]);
const analEdge=sections([[0,.305,-.162],[.20,.349,-.181],[.46,.39,-.149],
  [.78,.409,-.108],[1,.406,-.071]]);

function finPoint(kind,u,t,side,profile){
  let root,edge;
  const paired=kind==='Pectoral'||kind==='Pelvic';
  const fork=kind==='Caudal';
  if(paired){
    const front=kind==='Pectoral';
    root=pairedBase(front,u,side,profile);
    edge=(front?pectoralEdge:pelvicEdge)(u);edge[2]*=side;
  }else if(fork){
    root=[.534,.065-.126*u,0];edge=[...tailEdge(u),0];
  }else{
    const dorsal=kind==='Dorsal',x=dorsal?-.088+.484*u:.246+.102*u;
    root=[x,dorsal?profile(x)[0]-.003:profile(x)[1]+.003,0];
    edge=[...(dorsal?dorsalEdge:analEdge)(u),0];
  }
  const bow=Math.sin(Math.PI*t),scallop=Math.sin(Math.PI*u*({Pectoral:16,Pelvic:8,Caudal:19,Dorsal:21,Anal:7}[kind]));
  const reach=t-.019*(1-scallop*scallop)*t**5;
  const p=root.map((a,k)=>mix(a,edge[k],reach));
  if(paired){
    p[1]-=.008*bow*(1-u);p[2]+=side*bow*(.019-.008*u);
  }else if(fork){
    p[1]+=.016*bow*Math.sin((u-.5)*Math.PI);
  }else p[0]-=.008*bow;
  p[2]+=side*.0016*scallop*t*t;
  return p;
}

// Match the same two skin weights used at this station on the trunk.
// The caudal rays progressively hand off to the tail handle beyond the scales.
function axialWeights(skin){
  const {position:p,skinIndex,skinWeight}=skin.geometry.attributes,rows=new Map();
  for(let i=0;i<p.count;i++){
    const x=p.getX(i);
    if(x<-.42||rows.has(x))continue;
    rows.set(x,[skinIndex.getX(i),skinIndex.getY(i),skinWeight.getX(i),skinWeight.getY(i)]);
  }
  const keys=[...rows.keys()].sort((a,b)=>a-b);
  return (a,i,x)=>{
    let lo=0,hi=keys.length-1;
    while(hi-lo>1){const mid=(hi+lo)>>1;if(keys[mid]>x)hi=mid;else lo=mid;}
    const [j,k,f,g]=rows.get(x-keys[lo]<keys[hi]-x?keys[lo]:keys[hi]);
    a.skinIndex.setXYZW(i,j,k,0,0);a.skinWeight.setXYZW(i,f,g,0,0);
  };
}

// The export contains one centrum followed by separate swept tubes with
// nine vertices per ring, including a repeated seam. Preserve each centrum
// and its arches. Reshape only the projections, in the joint's rigid frame.
function shapeVertebra(mesh,profile){
  const number=Number(mesh.name.slice(-2)),ribs=number>=5&&number<=17;
  const {position:p,uv}=mesh.geometry.attributes;
  if(p.count!==(ribs?900:number<5?594:828))throw new Error('Unexpected koi vertebra topology');
  function ring(i){
    const center=[0,0,0];
    for(let j=0;j<8;j++)for(let k=0;k<3;k++)center[k]+=p.getComponent(i+j,k)/8;
    return center;
  }
  function sweep(start,count,shape){
    const base=ring(start);
    for(let i=start;i<start+count;i+=9){
      const center=ring(i),[x,y,z,gain]=shape(uv.getX(i),base,center);
      for(let j=i;j<i+9;j++)p.setXYZ(j,x+(p.getX(j)-center[0])*gain,
        y+(p.getY(j)-center[1])*gain,z+(p.getZ(j)-center[2])*gain);
    }
  }
  function spine(start,sign){
    sweep(start,81,(t,[x,y])=>{
      const length=Math.min(.535-x,.019+.046*smooth(2,20,number));
      const end=x+length,height=profile(end)[sign>0?0:1];
      const reach=Math.max(.005,sign*(height-y)-.023);
      return [x+length*t*(.62+.38*t),y+sign*reach*t,0,2.5-1.23*t];
    });
  }
  // Shallow waist between the two expanded articular ends of a centrum.
  const mid=(p.getX(0)+p.getX(160))*.5,span=Math.abs(p.getX(160)-mid),axis=p.getY(0);
  for(let i=0;i<180;i++){
    const f=Math.abs(p.getX(i)-mid)/span;
    const gain=.88+.12*f*f;
    p.setY(i,axis+(p.getY(i)-axis)*gain);p.setZ(i,p.getZ(i)*gain);
  }
  spine(513,1);
  if(ribs){
    for(const start of [594,747]){
      sweep(start,153,(t,[x,y,z],center)=>{
        const taper=smooth(12,18,number);
        const slide=(.075-.013*taper)*t+.009*Math.sin(Math.PI*t);
        const endY=profile(x+slide)[1]+.022+.04*taper;
        return [x+slide,mix(y,endY,t),center[2]*(1-.14*taper-.044*t),2.22-1.37*t];
      });
    }
  }else if(number>=18)spine(747,-1);
}

export function prepareKoi(asset,massProfile){
  const skin=asset.getObjectByName('Koi_skin'),before=originalSections(skin),bind=axialWeights(skin);
  const profile=x=>{
    const old=before(x);
    if(x<=.02)return old;
    const fixed=trunk(x);
    return old.map((a,k)=>mix(a,fixed[k],smooth(.02,.145,x)));
  };
  // Reweight the placement proxy by local cross-sectional area. The
  // offline mechanics study keeps its immutable exported mass profile.
  if(massProfile)for(const region of massProfile.bodies29){
    const [x,y,z]=region.com;
    if(x<=.02)continue;
    const [high,low,width]=before(x),[top,bottom,breadth]=profile(x);
    const scale=(top-bottom)/(high-low);
    region.mass*=scale*breadth/width;
    region.com=[x,bottom+(y-low)*scale,z*breadth/width];
  }
  const joint=n=>skin.skeleton.bones.findIndex(b=>b.name==='spine_'+n);
  const caudal=joint(32),handle=joint(33);
  function tailWeights(a,i,x){
    const w=smooth(.545,.636,x);
    a.skinIndex.setXYZW(i,caudal,handle,0,0);a.skinWeight.setXYZW(i,1-w,w,0,0);
  }
  const obsolete=[];
  asset.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const {name,geometry}=mesh,a=geometry.attributes,p=a.position;
    if(name.includes('branched_rays')||/^Anatomy_(cranial_complex|mandibular_ramus|premaxillary_arch|opercular_plate)/.test(name)){obsolete.push(mesh);return;}
    // A broad, blunt rostrum. Move all matching surfaces together,
    // including oral linings, the jaw bones and the barbel insertions.
    const snout=geometry.boundingBox.min.x<-.565;
    if(snout)for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
      const f=smooth(.565,.673,-x),lip=smooth(.648,.673,-x);
      const round=Math.exp(-(((x+.66)/.009)**2))*smooth(-.03,-.007,y);
      p.setXYZ(i,x+.013*f,y+f*(.004+.008*Math.tanh((y+.039)*72))-.0032*round,
        z*(1+.25*f+.16*lip));
    }
    if(name.includes('sensory_barbel')){
      // Recess each root into the lip. Bend the free end back into the flow.
      const small=name.startsWith('Rostral'),side=Math.sign(p.getZ(0));
      for(let i=0;i<p.count;i++){
        const t=Math.floor(i/16)/(p.count/16-1);
        const dx=(small?.052:.075)*t*t,dy=(small?.026:.033)*t;
        const dz=(small?.013:.007)*(1-t)**2+.015*t*t;
        p.setXYZ(i,p.getX(i)+dx,p.getY(i)-dy,p.getZ(i)-side*dz);
      }
    }else if(name.includes('_membrane')){
      const kind=name.split('_')[0],side=Math.sign(p.getZ(0))||1;
      const tail=kind==='Caudal',paired=kind==='Pectoral'||kind==='Pelvic';
      for(let i=0;i<p.count;i++){
        const u=a.uv.getX(i),t=1-a.uv.getY(i);
        const point=finPoint(kind,u,t,side,profile);
        p.setXYZ(i,...point);
        const x=paired?pairedBase(kind==='Pectoral',u,side,profile)[0]:point[0];
        if(tail)tailWeights(a,i,x);else bind(a,i,x);
      }
    }else if(name==='Koi_skin'||name==='Overlapping_scales'){
      for(let i=0;i<p.count;i++){
        const x=p.getX(i);
        if(x<-.411)continue;
        const [high,low,width]=before(x),[top,bottom,breadth]=profile(x);
        const v=(p.getY(i)-low)/(high-low);
        const y=mix(bottom,top,v),z=p.getZ(i)*breadth/width;
        // Muscle at each insertion rises from the flank, then blends into
        // the leading edge. Limit the relief to the ventrolateral surface.
        const front=x<0,dx=x-(front?-.341:.063),dy=y+(front?.079:.119);
        const lip=.008*Math.exp(-(((dy-dx*.49)/.023)**2+(dx/.042)**2));
        p.setXYZ(i,x,y-lip*.4,z+Math.sign(z)*lip*smooth(.01,.057,Math.abs(z)));
        if(x>.50){
          const w=smooth(.50,.531,x);
          if(w===1)tailWeights(a,i,x);
          else{
            const f=a.skinWeight.getX(i)*(1-w),g=a.skinWeight.getY(i)*(1-w);
            a.skinIndex.setZ(i,caudal);a.skinWeight.setXYZ(i,f,g,w);
          }
        }
      }
    }else if(name.startsWith('Anatomy_vertebra_')){
      shapeVertebra(mesh,profile);
    }else if(name==='Anatomy_hypural_complex'){
      for(let i=0;i<p.count;i++){
        const x=p.getX(i);
        p.setX(i,x<.52?.503:.532+(x-.58)*.32);
        p.setY(i,p.getY(i)*.93);
      }
    }else if(name.startsWith('Anatomy_dorsal_')){
      const end=-.08+.49*Number(name.match(/\d+$/)?.[0]||0)/19;
      const dy=profile(end)[0]-before(end)[0];

      for(let i=0;i<p.count;i++){
        const weight=name.includes('radial')?1:smooth(0,1,a.uv.getX(i));
        p.setY(i,p.getY(i)+dy*weight);
      }
    }else if(!snout)return;
    geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
    p.needsUpdate=true;
  });
  // The X-ray builds a segmented skull and pharyngeal jaws in place
  // of the old shell with spherical teeth. Ray paths come from the fins.
  for(const mesh of obsolete){mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();}
}

// Recover each basal point after the generic paddle rotation. The load
// transfers to the flexible blade over the proximal third of the ray.
export function bindInsertion(geometry){
  const {position:p,uv}=geometry.attributes,roots=new Map();
  for(let i=0;i<p.count;i++)if(uv.getY(i)>.999)roots.set(uv.getX(i),i);
  const base=p.array.slice(),indices=new Uint16Array(p.count),weights=new Float32Array(p.count);
  for(let i=0;i<p.count;i++){
    indices[i]=roots.get(uv.getX(i));weights[i]=smooth(.62,1,uv.getY(i));
  }
  const shift=new Float32Array(base.length);
  return ()=>{
    for(const i of roots.values())for(let k=3*i;k<3*i+3;k++)shift[k]=base[k]-p.array[k];
    for(let i=0;i<p.count;i++)if(weights[i]){
      for(let k=0;k<3;k++)p.array[3*i+k]+=weights[i]*shift[3*indices[i]+k];
    }
  };
}
