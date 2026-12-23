/* A contact sheet, physical prints and miniature studies. Only the occupied
   room needs the high resolution print textures and additional objects. */
import * as T from "./vendor/three.module.js";
import {collections,connection,sheetItems,sheetLayout,wallGroups} from "./lands-exhibits.js";
import {model} from "./lands-models.js";

const V=T.Vector3;
function wrap(c,text,x,y,width,step,limit) {
  let line="";
  for(const word of (text||"").trim().split(/\s+/)){
    if(line&&c.measureText(line+" "+word).width>width){
      c.fillText(line+(limit===1?"…":""),x,y,width);
      if(--limit===0)return;
      line="";y+=step;
    }
    line+=(line?" ":"")+word;
  }
  c.fillText(line,x,y,width);
}

// Orthographic linework from the same study the reader can pull apart.
// No fabricated dimensions or purported measurements from the source.
function plan(c,w,h,method,kit) {
  const g=kit(method).clone();
  g.rotation.set(.47,-.62,0);g.updateMatrixWorld(true);
  c.fillStyle="#10385a";c.fillRect(0,0,w,h);
  c.strokeStyle="#376180";c.lineWidth=1;
  for(let i=0;i<w;i+=24){c.beginPath();c.moveTo(i,0);c.lineTo(i,h);c.stroke();}
  for(let j=0;j<h;j+=24){c.beginPath();c.moveTo(0,j);c.lineTo(w,j);c.stroke();}
  const bounds=new T.Box3().setFromObject(g,true),size=bounds.getSize(new V()),center=bounds.getCenter(new V());
  const scale=Math.min(.84*w/size.x,.78*h/size.y);
  const lines=[];
  g.traverse(o=>{
    if(!o.isMesh)return;
    const edges=new T.EdgesGeometry(o.geometry,18),p=edges.attributes.position;
    const at=i=>new V().fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld).sub(center);
    for(let i=0;i<p.count;i+=2)lines.push([at(i),at(i+1)]);
    edges.dispose();
  });
  c.save();c.translate(w*.5,h*.5);c.scale(scale,-scale);
  for(const [a,b] of lines){
    c.lineWidth=(a.z+b.z<0?1.5:3)/scale;
    c.strokeStyle=a.z+b.z<0?"#81bbce":"#f5faff";
    c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();
  }
  c.restore();
}
function paint(c,group,w,h,kit,screen,alive,update) {
  const {item,method,name,queue}=group;
  const margin=w*.045,footer=h*.22;
  const paper=method?"#133858":screen?"#0b1b22":"#eee2c8";
  const ink=method||screen?"#f9f0dc":"#261f18";
  const accent=method?"#99def4":screen?"#f2b16a":"#983f21";
  c.fillStyle=paper;c.fillRect(0,0,w,h);
  c.fillStyle=accent;c.font="bold "+Math.round(w*.034)+"px monospace";
  const label=(method?"STUDY":item.byline||"NOTE")+(queue.length>1?"   /   "+queue.length+" POSTS":"");
  c.fillText(label.toUpperCase(),margin,h*.071,w-2*margin);
  c.fillRect(margin,h*.096,w-2*margin,2);
  c.fillStyle=ink;c.font="bold "+Math.round(w*.052)+"px sans-serif";
  if(method||queue.length>1||item.thumb)
    wrap(c,queue.length>1||method?name:item.title,margin,h-footer*.58,w-2*margin,h*.085,2);
  const top=h*.118,area=h-footer-top;
  if(method){
    c.save();c.translate(0,top);plan(c,w,area,method,kit);c.restore();
    return;
  }
  c.save();c.beginPath();c.rect(margin,top,w-2*margin,area);c.clip();
  c.font="bold "+Math.round(w*.067)+"px Georgia,serif";
  wrap(c,item.title,margin,h*.225,w-2*margin,w*.075,3);
  c.font=Math.round(w*.048)+"px Georgia,serif";
  wrap(c,item.match||item.blurb||"",margin,h*.58,w-2*margin,w*.056,3);c.restore();
  if(!item.thumb&&queue.length===1){
    c.fillStyle=accent;c.font="bold "+Math.round(w*.043)+"px monospace";
    c.fillText(item.origin||"",margin,h*.917,w-2*margin);
  }
  if(!item.thumb)return;
  const transform=c.getTransform(),image=new Image();
  image.decoding="async";
  image.onload=()=>{
    if(!alive())return;
    c.save();c.setTransform(transform);
    c.fillStyle=screen?"#03090b":"#d6c8af";c.fillRect(margin,top,w-2*margin,area);
    // A widescreen, a CRT and a paper sheet have different aspect ratios.
    const sx=transform.a,sy=transform.d;
    const scale=Math.min((w-2*margin)*sx/image.width,area*sy/image.height);
    const a=image.width*scale/sx,b=image.height*scale/sy;
    c.drawImage(image,(w-a)/2,top+(area-b)/2,a,b);
    c.restore();update();
  };
  image.src=item.thumb;
}

export function contactSheet(art,s,refresh,full) {
  const tiles=sheetItems(s.queue,s.item);
  const {cols,rows}=sheetLayout(tiles.length);
  const wide=s.print?.[5]/s.print?.[6]||1.32;
  const width=full?2048:768,height=Math.round(width/wide);
  const map=art(width,height,(c,w,h)=>{
    c.fillStyle=s.screen?"#02090d":"#906743";c.fillRect(0,0,w,h);
    tiles.forEach((item,i)=>{
      c.save();c.translate(i%cols*w/cols,Math.floor(i/cols)*h/rows);
      c.translate(.015*w/cols,.02*h/rows);
      c.scale(.97*w/cols/512,.96*h/rows/368);
      paint(c,{item,queue:[item]},512,368,null,s.screen,
        ()=>s.face.material.map===map,()=>{map.needsUpdate=true;refresh();});
      c.restore();
    });
  });
  s.tiles=tiles.map(item=>({item,queue:[item],name:item.title,board:s}));
  return map;
}

export function displays(scene,art,kit,library,materials,refresh) {
  const {iron,brass,walnut,warm}=materials;
  const cube=new T.BoxGeometry(),pin=new T.SphereGeometry(.021,10,8),plane=new T.PlaneGeometry();
  const thread=new T.MeshBasicMaterial({color:0xcf321d});
  const studies=new Map();
  function sample(method){
    if(!studies.has(method)){
      const study=model(method,kit);
      study.move(.64);studies.set(method,study.g);
    }
    return studies.get(method);
  }
  let active,room,previous,version;
  const targets=new Map(),resources=[];
  function clear(){
    if(active)scene.remove(active);
    targets.clear();resources.splice(0).forEach(r=>r.dispose());
    active=null;room=null;
  }
  function update(p,items,revision) {
    if(p===room&&previous===items&&version===revision)return;
    clear();previous=items;version=revision;room=p;
    if(!p||!items?.length)return;
    const root=active=new T.Group();
    root.position.set(p.x,0,p.z);root.rotation.y=p.side===1?0:Math.PI;scene.add(root);
    const groups=collections(items);
    const prints=wallGroups(items,groups.distinct);
    const models=groups.distinct.filter(g=>g.method||library.has(g.model)).slice(0,6);
    // File the remaining saves as bound volumes. Never invent extra copies
    // to fill empty shelves when the room has only one or two results.
    const filed=new Set(models.flatMap(g=>g.queue));
    for(const g of prints){
      if(models.length===6)break;
      if(!g.queue.some(item=>!filed.has(item)))continue;
      models.push({...g,volume:true});
      for(const item of g.queue)filed.add(item);
    }
    const add=(parent,geometry,material,x,y,z,w=1,h=1,d=1)=>{
      const o=new T.Mesh(geometry,material);
      o.position.set(x,y,z);o.scale.set(w,h,d);parent.add(o);return o;
    };
    const current=()=>active===root;
    const paper=(group,parent,x,y,z,w,h,angle)=>{
      const map=art(768,552,(c,a,b)=>paint(c,group,a,b,sample,false,current,()=>{
        map.needsUpdate=true;refresh();
      }));
      const mat=new T.MeshBasicMaterial({map,color:0xc5bfb4});
      resources.push(mat,map);
      const card=add(parent,plane,mat,x,y,z,w,h);card.rotation.z=angle;
      targets.set(card,group);
      return card;
    };
    function string(parent,a,b,link,sag=.05){
      if(!link)return;
      const mid=a.clone().lerp(b,.5);
      mid.y-=sag;mid.z+=.027;
      const curve=new T.CatmullRomCurve3([a,mid,b]);
      const line=new T.TubeGeometry(curve,12,.004,5,false);
      resources.push(line);targets.set(add(parent,line,thread,0,0,0),link);
    }
    // Let the evidence spill onto the room itself. Small prints are
    // individual saves from the series depicted on the larger drawing.
    const hero=prints.find(g=>g.method&&g.queue.length>1)||
      prints.find(g=>g.item.thumb&&g.queue.length>1)||prints[0];
    if(hero){
      const pinup=new T.Group();root.add(pinup);
      if(p.id==="workshop"){
        pinup.position.set(-3.48,1.94,-8.56);
      }else{
        // Inside face of a side wall, clear of tables and the rear cases.
        const side=p.collection&&p.lot>0?-1:1;
        pinup.position.set(4.48*side,2.21,-6.12);
        pinup.rotation.y=-side*Math.PI/2;
        for(const x of [-.8,.8])add(pinup,cube,iron,x,.45,-.305,.027,.027,.67);
        add(pinup,cube,walnut,0,.45,-.024,1.85,.074,.042);
      }
      const tack=(group,x,y,w,angle,z)=>{
        const h=w*.719;
        paper(group,pinup,x,y,z,w,h,angle);
        const nail=add(pinup,pin,brass,x,y+h*.43,z+.017);
        targets.set(nail,group);
        return nail.position;
      };
      const anchor=tack(hero,-.28,.035,1.14,.049,0);
      const extra=hero.queue.length>1?hero.queue:items.filter(i=>i!==hero.item);
      const positions=[[.54,.235,.51,-.12],[.49,-.18,.57,.081],[-.039,-.467,.43,-.13],[-.57,-.489,.5,.09]];
      for(const [i,item] of extra.slice(0,4).entries()){
        const detail={name:item.byline,item,queue:[item]};
        const to=tack(detail,...positions[i],.014+i*.006);
        string(pinup,anchor,to,connection(hero,detail),.03+.034*i);
      }
      if(p.id==="workshop"){
        // Brass clips on the tool wall and cabinet, avoiding the hinges.
        const layouts=[[.48,2.715,-8.51,.65,-.072],[3.122,2.095,-6.301,.49,.042],
          [3.129,1.643,-6.302,.47,-.066],[3.753,.78,-6.302,.51,.026]];
        const extras=prints.slice(12,16);
        for(const [j,g] of extras.entries()){
          const [x,y,z,w,angle]=layouts[j];
          paper(g,root,x,y,z,w,w*.72,angle);
          const clip=add(root,cube,brass,x,y+w*.344,z+.009,.081,.038,.022);
          targets.set(clip,g);
        }
      }
    }
    for(const side of [-1,1]){
      const wall=new T.Group();
      wall.position.set(side*3.17,0,-4.69);
      wall.rotation.y=-side*.46;root.add(wall);
      const series=prints.filter((_,i)=>i%2===Number(side>0)).slice(0,6);
      const objects=models.filter((_,i)=>i%2===Number(side>0));
      if(!series.length&&!objects.length)continue;
      const displayed=new Set([...series,...objects].flatMap(g=>g.queue));
      const onWall=items.filter(item=>displayed.has(item));
      const board={name:p.name,queue:onWall,item:onWall[0]};
      targets.set(wall,board);
      const box=(...a)=>add(wall,cube,...a);
      // Suspended from two rods, inset brass lip and a warm linear light.
      for(const x of [-.89,.89]){
        box(iron,x,2.64,-.065,.027,2.98,.027);
        box(brass,x,2.96,-.065,.068,.125,.068);
      }
      // Film and garden prints hang on open wires. Design galleries
      // use individual brass frames. Other rooms have a timber pinboard.
      const hanging=[4,5].includes(p.district)||(p.collection&&p.lot<0);
      if(!hanging)box(p.district===3?iron:walnut,0,2.29,-.063,2.12,1.28,.096);
      for(const y of [1.64,2.94])box(iron,0,y,-.022,2.18,.052,.149);
      box(warm,0,2.91,.039,1.98,.014,.031);
      for(const x of [-.89,.89])box(iron,x,1.36,-.065,.031,.4,.031);
      box(iron,0,1.18,.082,2.13,.065,.44);
      box(brass,0,1.205,.304,2.13,.018,.019);
      const pins=[],rails=new Set();
      for(const [j,group] of series.entries()){
        const single=series.length===1,cols=single?1:series.length<=4?2:3;
        const x=(j%cols-(cols-1)/2)*2/cols, y=series.length<=2?2.28:j<cols?2.58:2.005;
        const w=single?1.46:cols===2?.75:.62,h=w*.719;
        const angle=Math.sin(j*12.4+side*j+.8)*(p.district===1?.018:.095);
        const framed=!hanging&&(group.method||p.district===1);
        if(hanging){
          const rail=y+h*.43;
          if(!rails.has(rail)){
            box(iron,0,rail,-.021,1.81,.009,.009);
            rails.add(rail);
          }
          const clip=box(brass,x,rail+.014,.011,.041,.101,.072);
          targets.set(clip,group);
        }else if(framed){
          const frame=box(brass,x,y,-.001,w+.034,h+.034,.032);
          frame.rotation.z=angle;targets.set(frame,group);
        }
        paper(group,wall,x,y,.019,w,h,angle);
        const tack=add(wall,pin,framed?brass:thread,x,y+h*.43,.039);
        targets.set(tack,group);pins.push(tack.position);
      }
      for(let j=1;j<pins.length;j++)for(let k=0;k<j;k++){
        if(!hanging&&p.district!==1)
          string(wall,pins[k],pins[j],connection(series[j],series[k]),.025+.017*(j-k));
      }
      for(const [i,group] of objects.entries()){
        const x=(i-(objects.length-1)/2)*.666;
        if(group.volume){
          const folder=new T.Group();
          folder.position.set(x,1.216,.096);folder.rotation.y=.12*(1-i);
          wall.add(folder);targets.set(folder,group);
          const binding=i%2?walnut:iron;
          add(folder,cube,brass,0,.017,0,.485,.033,.286);
          add(folder,cube,binding,0,.183,0,.463,.332,.086);
          add(folder,cube,brass,-.208,.184,.047,.018,.31,.015);
          add(folder,cube,binding,0,.183,.051,.46,.32,.009);
          paper(group,folder,.012,.189,.057,.399,.285,0);
          continue;
        }
        const holder=new T.Group();
        const obj=group.method?sample(group.method).clone():library.get(group.model).clone();
        holder.add(obj);holder.rotation.y=.34*(i%2?1:-1);
        let b=new T.Box3().setFromObject(holder,true);
        const size=b.getSize(new V());
        holder.scale.setScalar(Math.min(.55/size.x,.374/size.y,.37/size.z));
        b.setFromObject(holder,true);
        const center=b.getCenter(new V());
        holder.position.set(x-center.x,1.215-b.min.y,.1-center.z);
        wall.add(holder);targets.set(holder,group);
        if(!group.method)group.object={name:group.model,holder};
        const led=box(warm,x,1.177,.31,.077,.009,.012);
        targets.set(led,group);
      }
    }
    root.updateMatrixWorld(true);
    return groups;
  }
  return {targets,update,get root(){return active;}};
}
