/* Skeletal supports for the desktop koi, in the same bind space as the skin.
 * Carp radiograph, fig. 3 https://edepot.wur.nl/207237#page=30
 * Axial and caudal anatomy https://doi.org/10.26842/binhm.7.2026.19.1.0139
 * Anatomical illustration. Landmarks are fitted to this rig, not CT data. */
import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,SkinnedMesh,
  CatmullRomCurve3,Vector3} from './vendor/three.webgpu.js';

function attach(source,geometry,name,material,own){
  const mesh=new SkinnedMesh(own(geometry),material);
  mesh.name=name;
  mesh.bind(source.skeleton,source.bindMatrix);
  mesh.frustumCulled=false;
  source.parent.add(mesh);
  return mesh;
}

// Swept bones share a draw call per tissue. A ring stores its source joint
// or the exact skin weights of a flexible ray's membrane vertex.
function tubes(sides=10){
  const cosine=[],sine=[];
  for(let i=0;i<sides;i++){
    cosine.push(Math.cos(i*2*Math.PI/sides));sine.push(Math.sin(i*2*Math.PI/sides));
  }
  const triangles=[],indices=[],weights=[],rings=[];
  function add(path){
    const start=rings.length;
    for(let i=0;i<path.length;i++){
      const ring=path[i];
      for(let j=0;j<sides;j++){
        indices.push(...ring.joints);weights.push(...ring.weights);
        if(!i)continue;
        const a=(start+i-1)*sides+j,b=(start+i-1)*sides+(j+1)%sides;
        triangles.push(a,b,a+sides,b,b+sides,a+sides);
      }
      if(i===0||i===path.length-1){
        const b=(start+i)*sides;
        for(let j=1;j<sides-1;j++){
          if(i===0)triangles.push(b,b+j+1,b+j);
          else triangles.push(b,b+j,b+j+1);
        }
      }
      ring.before=path[Math.max(0,i-1)].point;
      ring.after=path[Math.min(path.length-1,i+1)].point;
      rings.push(ring);
    }
  }
  function finish(){
    const g=new BufferGeometry(),count=rings.length*sides*3;
    const p=new Float32BufferAttribute(new Float32Array(count),3);
    const n=new Float32BufferAttribute(new Float32Array(count),3);
    g.setAttribute('position',p);g.setAttribute('normal',n);g.setIndex(triangles);
    g.setAttribute('skinIndex',new Uint16BufferAttribute(indices,4));
    g.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
    const axis=new Vector3(),u=new Vector3(),v=new Vector3();
    function update(){
      let vertex=0;
      for(const {point,before,after,radius} of rings){
        axis.subVectors(after,before).normalize();
        if(Math.abs(axis.z)<.95)u.set(-axis.y,axis.x,0);
        else u.set(0,-axis.z,axis.y);
        u.normalize();v.crossVectors(axis,u);
        for(let j=0;j<sides;j++){
          const c=cosine[j],s=sine[j];
          const x=u.x*c+v.x*s,y=u.y*c+v.y*s,z=u.z*c+v.z*s;
          p.setXYZ(vertex,point.x+radius*x,point.y+radius*y,point.z+radius*z);
          n.setXYZ(vertex++,x,y,z);
        }
      }
      p.needsUpdate=n.needsUpdate=true;
    }
    update();return {geometry:g,update};
  }
  return {add,finish};
}

// Shallow convex laminae between two sutures. The middle of each plate
// arches laterally. The entire plate follows its own facial joint.
function laminae(){
  const xyz=[],indices=[],weights=[],triangles=[];
  function plate(anchor,side,bow,upper,lower){
    const curve=points=>new CatmullRomCurve3(points.map(p=>new Vector3(...p)));
    const u=curve(upper),l=curve(lower),start=xyz.length/3;
    for(let i=0;i<=12;i++){
      const t=i/12,a=u.getPoint(t),b=l.getPoint(t);
      for(let j=0;j<=6;j++){
        const v=j/6,p=a.clone().lerp(b,v);
        xyz.push(p.x,p.y,(p.z+bow*Math.sin(Math.PI*t)*Math.sin(Math.PI*v))*side);
        indices.push(...anchor.joints);weights.push(...anchor.weights);
        if(!i||!j)continue;
        const k=start+i*7+j;
        triangles.push(k-8,k-7,k,k-8,k,k-1);
      }
    }
  }
  function finish(){
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(xyz,3));
    g.setAttribute('skinIndex',new Uint16BufferAttribute(indices,4));
    g.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
    g.setIndex(triangles);g.computeVertexNormals();
    return g;
  }
  return {plate,finish};
}

function radialRows(mesh){
  const {uv}=mesh.geometry.attributes;
  const rows=new Map();
  for(let i=0;i<uv.count;i++){
    const u=uv.getX(i);
    if(!rows.has(u))rows.set(u,[]);
    rows.get(u).push(i);
  }
  return [...rows].sort(([a],[b])=>a-b).map(([,row])=>row.sort((a,b)=>uv.getY(b)-uv.getY(a)));
}

function vertex(a,i){
  return {joints:Array.from(a.skinIndex.array.subarray(4*i,4*i+4)),
    weights:Array.from(a.skinWeight.array.subarray(4*i,4*i+4))};
}

// Branches emerge from the same point on each principal ray. Reuse the
// deforming surface as the material frame, even while the skin is hidden.
function finSkeleton(fins){
  const rays=tubes(6),samples=[];
  for(const fin of fins){
    const a=fin.geometry.attributes,rows=radialRows(fin);
    const median=/^(Anal|Dorsal)/.test(fin.name);
    const caudal=fin.name.startsWith('Caudal');
    for(let row=1;row<rows.length;row+=2){
      const shaft=rows[row],last=shaft.length-1,branch=Math.round(last*.625);
      const simple=median?row===1:row===1||(caudal&&row===rows.length-2);
      const width=simple?(median?.0033:.0026):.0017;
      function path(start,end,side){
        const rings=[];
        for(let j=start;j<=end;j++){
          const i=shaft[j],k=rows[row+side][j],point=new Vector3();
          const t=j/last,w=side?.50*(j-start)/(end-start):0;
          samples.push({point,p:a.position,i,k,w});
          const radius=width*(1-.54*t)*(side?.78:1)*(simple||j%3?.99:.82);
          rings.push({...vertex(a,i),point,radius});
        }
        rays.add(rings);
      }
      path(0,simple?last:branch,0);
      if(!simple){path(branch,last,-1);path(branch,last,1);}
    }
  }
  const offset=new Vector3();
  function locate(){
    for(const {point,p,i,k,w} of samples){
      point.fromBufferAttribute(p,i);
      if(w)point.lerp(offset.fromBufferAttribute(p,k),w);
    }
  }
  locate();
  const result=rays.finish();
  return {geometry:result.geometry,update(){locate();result.update();}};
}

// Pharyngeal apparatus, following Sibbing's description of C. carpio.
// https://pubmed.ncbi.nlm.nih.gov/30096970/ . Tooth positions and wear
// are estimated in the bind frame. The keratin pad is soft tissue and
// omitted from this view, leaving its basioccipital support exposed.
function dentition(head,shelves,throat,plates,rod){
  const xyz=[],indices=[],weights=[],triangles=[];
  const segments=24;
  function tooth(x,z,rx,rz,h,side,dome){
    const start=xyz.length/3;
    const ring=(radius,t,cut)=>{
      const first=xyz.length/3;
      for(let j=0;j<segments;j++){
        const angle=2*Math.PI*j/segments;
        const contour=v=>Math.sign(v)*Math.abs(v)**(dome?1:.73);
        const u=radius*contour(Math.cos(angle)),v=radius*contour(Math.sin(angle));
        // Oblique furrows cross the worn table of the molariform crowns.
        const groove=Math.cos((10.7+Math.sin(x*131))*(v+u*.56)+.48*Math.sin(5*u+z*82));
        const relief=dome?.0034*(1-radius**1.45):-.00135*cut*(.5+.5*groove)**3;
        xyz.push(x+rx*u+.0035*t,-.062+t*h+relief+.0007*v,side*(z+rz*v-.003*t));
        indices.push(...head.joints);weights.push(...head.weights);
        if(first===start)continue;
        const k=first+j,l=first+(j+1)%segments;
        if(side>0)triangles.push(k-segments,k,l,l,l-segments,k-segments);
        else triangles.push(k-segments,l,k,l,k-segments,l-segments);
      }
    };
    ring(.61,0,0);ring(.68,.31,0);ring(.88,.56,0);ring(1,.75,0);ring(.95,.92,0);
    for(let j=12;j>=0;j--)ring(.86*j/12,1,1);
  }
  for(const s of [-1,1]){
    const path=(r,points)=>rod(head,r,points.map(([x,y,z])=>[x,y,z*s]),throat);
    // The fifth ceratobranchial has a ventral symphysis and a recurved
    // posterior limb. The medial face carries the tooth-bearing shelf.
    path(.006,[[-.452,-.091,.002],[-.415,-.08,.022],[-.379,-.062,.049],
      [-.37,-.029,.057],[-.383,.012,.043]]);
    shelves.plate(head,s,.006,
      [[-.444,-.062,.009],[-.418,-.054,.034],[-.39,-.051,.047],[-.369,-.017,.056]],
      [[-.452,-.092,.003],[-.415,-.083,.023],[-.378,-.069,.049],[-.367,-.047,.054]]);
    for(const z of [.012,.027,.041]){
      path(.006,[[-.438,-.07,.009],[-.42,-.062,z],[-.4,-.061,z],[-.383,-.06,.046]]);
    }
    tooth(-.433,.012,.006,.006,.017,s,true);
    tooth(-.416,.013,.009,.008,.027,s,false);
    tooth(-.396,.014,.01,.009,.028,s,false);
    tooth(-.411,.03,.009,.008,.026,s,false);
    tooth(-.404,.046,.008,.007,.024,s,false);
    // Basioccipital bridge from the back of the skull to the pad bed.
    rod(head,.007,[[-.446,.036,.024*s],[-.414,.019,.026*s],[-.399,-.014,.025*s],[-.374,-.017,.016*s]]);
    plates.plate(head,s,.002,
      [[-.436,-.018,0],[-.402,-.012,0],[-.371,-.017,0]],
      [[-.434,-.02,.026],[-.409,-.02,.049],[-.377,-.017,.029]]);
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(xyz,3));
  geometry.setAttribute('skinIndex',new Uint16BufferAttribute(indices,4));
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
  geometry.setIndex(triangles);geometry.computeVertexNormals();
  return geometry;
}

export function addOsteology(asset,materials,own){
  const skin=asset.getObjectByName('Koi_skin'),bones=tubes(),cartilage=tubes(),fins=[];
  asset.traverse(mesh=>{if(mesh.isSkinnedMesh&&mesh.name.includes('_membrane'))fins.push(mesh);});
  const index=new Map(skin.skeleton.bones.map((bone,i)=>[bone.name,i]));
  const rigid=name=>{
    if(!index.has(name))throw new Error('Unknown koi joint '+name);
    return {joints:[index.get(name),0,0,0],weights:[1,0,0,0]};
  };
  const plates=laminae();
  const head=rigid('spine_00'),jaw=rigid('jaw_lower'),snout=rigid('jaw_upper');
  function rod(anchor,r,points,group=bones){
    const curve=new CatmullRomCurve3(points.map(p=>new Vector3(...p)));
    const path=curve.getPoints((points.length-1)*(r>.003?7:4));
    group.add(path.map((point,i)=>{
      const t=i/(path.length-1);
      const shaft=.52+.34*Math.sin(Math.PI*t)+.52*Math.exp(-80*(t-.14)**2)+.51*Math.exp(-80*(t-.86)**2);
      const radius=r*shaft*(i===0||i===path.length-1?.33:1);
      return {point,radius,...anchor};
    }));
  }

  // Forked intermuscular bones lie obliquely along the myosepta, on
  // either side of the midline. Anchor each to its own rigid segment.
  for(let i=5;i<=29;i++){
    const name=String(i).padStart(2,'0'),mount=rigid('spine_'+name);
    const a=asset.getObjectByName('Anatomy_vertebra_'+name).geometry.attributes;
    const x=(a.position.getX(0)+a.position.getX(160))*.5,y=a.position.getY(0);
    const size=1-.67*((i-5)/24)**2;
    for(const side of [-1,1]){
      for(const sign of i<18?[1]:[1,-1]){
        const pt=(dx,dy,z)=>[x+dx*size,y+sign*dy*size,side*z*size];
        const fork=pt(.044,.026,.037);
        rod(mount,.0014,[pt(0,.014,.008),pt(.018,.019,.024),fork,pt(.088,.048,.054)]);
        rod(mount,.001,[fork,pt(.079,.024,.057)]);
      }
    }
  }

  const throat=tubes(),shelves=laminae();
  const teeth=dentition(head,shelves,throat,plates,rod);
  rod(jaw,.005,[[-.637,-.048,-.025],[-.642,-.051,0],[-.637,-.048,.025]]);
  // The opercular plates and mandible have their own breathing bones.
  // Bridge the orbital roof to the premaxilla, leaving the orbit open.
  for(const s of [-1,1]){
    const cheek=rigid(s>0?'operculum_R':'operculum_L');
    const line=(anchor,r,points,group)=>rod(anchor,r,points.map(([x,y,z])=>[x,y,z*s]),group);
    // Roof and paired walls of the braincase meet at the midline.
    // Leave a lateral window between the orbit and branchial skeleton.
    plates.plate(head,s,.005,
      [[-.593,.028,0],[-.534,.075,0],[-.476,.107,0],[-.442,.12,0]],
      [[-.592,.018,.038],[-.522,.067,.048],[-.481,.091,.043],[-.444,.107,.042]]);
    plates.plate(head,s,.009,
      [[-.442,.12,0],[-.411,.131,0],[-.382,.108,0]],
      [[-.444,.107,.042],[-.414,.111,.056],[-.382,.088,.05]]);
    plates.plate(head,s,.01,
      [[-.47,.086,.047],[-.421,.101,.051],[-.383,.085,.05]],
      [[-.46,.024,.024],[-.426,.018,.045],[-.386,.036,.016]]);
    plates.plate(head,s,.005,
      [[-.539,.035,.036],[-.492,.047,.054],[-.415,.048,.028]],
      [[-.532,.025,.023],[-.476,.006,.018],[-.41,.022,.018]]);
    // Paired frontal, lacrimal and suspensorial plates leave a round
    // opening over the orbit. The dentary rides with the lower jaw.
    plates.plate(head,s,.012,
      [[-.592,.018,.038],[-.522,.067,.048],[-.444,.107,.042],[-.391,.111,.03]],
      [[-.592,.014,.055],[-.54,.035,.083],[-.48,.046,.094],[-.399,.06,.086]]);
    plates.plate(head,s,.007,
      [[-.637,-.016,.026],[-.605,.013,.034],[-.569,.021,.077],[-.563,-.001,.081]],
      [[-.633,-.021,.029],[-.605,-.021,.053],[-.568,-.026,.079],[-.542,-.027,.087]]);
    plates.plate(head,s,.011,
      [[-.506,.016,.09],[-.483,.051,.09],[-.439,.048,.078]],
      [[-.524,-.054,.078],[-.494,-.06,.082],[-.451,.016,.096]]);
    plates.plate(jaw,s,.009,
      [[-.639,-.049,.024],[-.574,-.057,.054],[-.515,-.05,.079],[-.493,-.068,.071]],
      [[-.638,-.057,.026],[-.579,-.07,.043],[-.532,-.076,.068],[-.497,-.073,.066]]);
    plates.plate(cheek,s,.009,
      [[-.485,.021,.097],[-.453,.055,.113],[-.402,.066,.113],[-.383,.04,.126]],
      [[-.49,-.051,.084],[-.452,-.086,.075],[-.414,-.065,.099],[-.388,-.017,.122]]);
    plates.plate(head,s,.006,
      [[-.409,-.095,.063],[-.373,-.051,.098],[-.35,-.026,.107]],
      [[-.412,-.107,.052],[-.374,-.104,.073],[-.34,-.086,.089]]);
    // Subopercular and preopercular flanges and the angular portion
    // of the mandible join the gill fan to the jaw suspension.
    plates.plate(cheek,s,.006,
      [[-.476,-.03,.093],[-.448,-.049,.109],[-.403,-.028,.115]],
      [[-.465,-.084,.062],[-.432,-.093,.066],[-.396,-.05,.091]]);
    plates.plate(cheek,s,.004,
      [[-.492,.032,.095],[-.473,.064,.097],[-.426,.056,.095]],
      [[-.493,-.041,.083],[-.479,-.079,.071],[-.467,-.068,.091]]);
    plates.plate(jaw,s,.004,
      [[-.562,-.064,.053],[-.521,-.041,.076],[-.498,-.06,.071]],
      [[-.564,-.072,.049],[-.522,-.074,.063],[-.495,-.072,.063]]);
    plates.plate(head,s,.006,
      [[-.517,-.032,.085],[-.487,.004,.093],[-.469,.046,.087]],
      [[-.51,-.055,.078],[-.496,-.066,.071],[-.468,-.01,.093]]);
    line(head,.0038,[[-.51,-.042,.083],[-.496,-.057,.074],[-.497,-.066,.068]]);
    // Infraorbitals form a scalloped bony rim following the eye socket.
    for(let j=0;j<5;j++){
      const arc=radius=>Array.from({length:5},(_,i)=>{
        const angle=(j+.244*i)*Math.PI*.4;
        return [-.534+radius*Math.cos(angle),.004+radius*Math.sin(angle),.088+.008*Math.cos(angle)];
      });
      plates.plate(head,s,.002,arc(.027),arc([.035,.033,.034,.037,.039][j]));
    }
    plates.plate(snout,s,.005,
      [[-.642,-.015,.024],[-.616,-.017,.046],[-.578,-.038,.062]],
      [[-.637,-.023,.029],[-.606,-.035,.054],[-.577,-.05,.059]]);
    const orbital=[];
    for(let i=0;i<=14;i++){
      const angle=i*Math.PI/7;
      orbital.push([-.534+.030*Math.cos(angle),.004+.029*Math.sin(angle),.087+.009*Math.cos(angle)]);
    }
    line(head,.0029,orbital);
    line(head,.0035,[[-.494,.056,.039],[-.458,.051,.025],[-.423,.037,.015],[-.391,.044,.006]]);
    line(head,.004,[[-.632,-.016,.019],[-.594,.018,.038],[-.536,.058,.051],[-.448,.101,.04],[-.39,.11,.03]]);
    line(head,.004,[[-.625,-.016,.025],[-.563,-.025,.081],[-.516,-.029,.095],[-.491,.015,.095],[-.434,.054,.068],[-.394,.05,.019]]);
    line(head,.004,[[-.584,.008,.038],[-.533,.037,.078],[-.476,.051,.09],[-.435,.04,.057],[-.407,.048,0]]);
    line(head,.004,[[-.522,-.062,.069],[-.495,-.011,.095],[-.47,.039,.085],[-.451,.083,.054]]);
    line(snout,.0035,[[-.642,-.015,.028],[-.614,-.028,.048],[-.573,-.051,.067]]);
    line(jaw,.004,[[-.64,-.047,.025],[-.581,-.063,.05],[-.516,-.058,.067],[-.495,-.071,.062]]);
    line(jaw,.006,[[-.501,-.068,.065],[-.496,-.058,.07]],cartilage);
    line(cheek,.004,[[-.495,.032,.09],[-.437,.036,.115],[-.397,.005,.125],[-.407,-.06,.103],[-.458,-.086,.062]]);
    // Hyoid and branchial arches under the gill cover.
    for(let i=0;i<4;i++){
      const x=-.486+i*.019;
      line(head,.002,[[x,.032,.039],[x+.008,.002,.077],[x+.018,-.049,.088],[x-.004,-.084,.053],[x-.034,-.097,.011]]);
    }
    line(head,.003,[[-.542,-.082,.03],[-.51,-.084,.051],[-.459,-.084,.072]]);
    line(head,.003,[[-.535,-.086,.024],[-.504,-.092,.042],[-.461,-.096,.049]]);
    line(head,.005,[[-.557,-.087,.016],[-.513,-.087,.043],[-.465,-.064,.069],[-.449,.022,.069]]);
    // Cleithrum wraps down behind the gill cover to the coracoid.
    line(head,.0055,[[-.419,.098,.054],[-.379,.071,.086],[-.356,-.006,.111],[-.371,-.071,.1],[-.405,-.107,.056],[-.459,-.11,.004]]);
    line(head,.006,[[-.416,-.106,.042],[-.358,-.1,.063],[-.339,-.076,.089],[-.356,-.01,.111]]);
    // The first four vertebrae form a short, specialised Weberian region.
    line(head,.004,[[-.393,.056,.008],[-.366,.077,.018],[-.348,.084,.017],[-.327,.078,.009]]);
    line(head,.004,[[-.341,.051,.013],[-.336,.026,.045],[-.353,.001,.063]]);
  }

  for(const fin of fins){
    const a=fin.geometry.attributes,rows=radialRows(fin),kind=fin.name.split('_')[0];
    const front=kind==='Pectoral',paired=front||kind==='Pelvic';
    const count=front?4:paired?3:(rows.length-1)/2;
    if(paired){
      // The small distal radials fan out from the shoulder/hip. Join
      // adjacent sockets, with each endpoint bound like its own ray.
      cartilage.add(rows.filter((_,j)=>j%2).map(row=>({
        ...vertex(a,row[0]),point:new Vector3().fromBufferAttribute(a.position,row[0]),radius:.0026,
      })));
    }
    for(let i=0;i<count;i++){
      const root=rows[Math.floor((i+.5)*(rows.length-1)/count)][0],mount=vertex(a,root);
      const point=new Vector3().fromBufferAttribute(a.position,root),tip=point.toArray();
      const {x,y,z}=point,s=Math.sign(z);
      let base,seat;
      if(paired){
        base=front?[-.37+i*.01,-.074+i*.004,s*.098]:[.04,-.116,s*(.043-i*.007)];
        seat=[x-.006,y+.005,z-s*.011];
        if(!front&&i===0){
          // The pelvic girdle lies in the belly wall, free of the spine.
          rod(mount,.006,[[-.091,-.125,s*.012],[-.025,-.126,s*.031],base,[.057,-.122,s*.025]]);
          rod(mount,.003,[[-.091,-.125,s*.012],[-.015,-.117,s*.01],[.057,-.122,s*.025]]);
        }
      }else if(kind==='Anal'){
        base=[x-.035,-.043,0];seat=[x,y+.008,0];
      }else if(kind==='Dorsal'){
        const station=Math.max(0,i-1);
        const radial=asset.getObjectByName('Anatomy_dorsal_radial_joint'+(station?String(station).padStart(3,'0'):''));
        const box=radial.geometry.boundingBox;
        base=[(box.min.x+box.max.x)/2,box.max.y-.002,0];seat=[x,y-.003,0];
      }else{
        // Hypural plates support the principal rays at the fin base.
        seat=[x-.006,y*.86,0];
      }
      if(base)rod(mount,paired?.0038:.0018,[base,seat]);
      rod(mount,paired?.0049:.0025,[seat,tip],cartilage);
    }
  }
  const rays=finSkeleton(fins);
  const meshes=[attach(skin,bones.finish().geometry,'Anatomy_girdles_and_archways',materials.bone,own),
    attach(skin,throat.finish().geometry,'Anatomy_pharyngeal_arch',materials.bone,own),
    attach(skin,shelves.finish(),'Anatomy_pharyngeal_plates',materials.lamina,own),
    attach(skin,teeth,'Anatomy_pharyngeal_teeth',materials.enamel,own),
    attach(skin,plates.finish(),'Anatomy_facial_plates',materials.lamina,own),
    attach(skin,cartilage.finish().geometry,'Anatomy_articular_cartilage',materials.cartilage,own),
    attach(skin,rays.geometry,'Anatomy_principal_fin_rays',materials.ray,own)];
  return {meshes,update:rays.update};
}
