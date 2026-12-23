/* Private catalogue of requested miniatures. Models are numeric geometry,
   never executable modules. Search terms point back into the library. */
import * as T from "./vendor/three.module.js";
import {casting} from "./lands-miniatures.js";
import {parts,model,study} from "./lands-models.js";
import {missingRoute} from "./lands-library.js";
import {json} from "./lands-city.js";

const base="/api/lands/models";
const words=text=>" "+String(text||"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()+" ";
export function matchModel(item,models){
  const title=words([item.title,item.reason,...item.tags||[]].join(" "));
  const text=words(item.match||item.blurb);
  let best,score=0;
  for(const m of models){
    if(!m.revision)continue;
    const term=words(m.term);
    const exact=(m.key&&m.key===item.key)||(m.ref&&m.ref===item.ref);
    const match=title.includes(term)?2:text.includes(term)?1:0;
    if(!exact&&!match)continue;
    // A child term takes priority over a generic category. Newest wins ties.
    const rank=(exact?1000:0)+(m.parent&&match===2?2000:0)+match*200+term.length;
    if(rank>score){best=m;score=rank;}
  }
  return best;
}

export function artifactMesh(design){
  let root;
  if(design.study){
    const built=model(study({title:design.study}),parts());
    built.move(.38);root=built.g;
    // Present the interlocking faces toward the aisle even on the top row.
    root.rotation.x=1.15;
  }else{
    const geometry=casting(({box,ball,drum,ring})=>{
      for(const p of design.parts){
        const c=Number.parseInt(p.color.slice(1),16),[w,h,d]=p.size;
        const rotation=p.rotation.map(T.MathUtils.degToRad);
        if(p.shape==="box")box(c,...p.center,w,h,d,...rotation);
        else if(p.shape==="sphere")ball(c,...p.center,w/2,h/2,d/2,...rotation);
        else if(p.shape==="ring")ring(c,...p.center,.4,.1,...rotation,[w,h,d*5]);
        else drum(c,...p.center,.5,1,p.shape==="cone"?0:.5,...rotation,[w,h,d]);
      }
    });
    root=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:.55}));
  }
  const bounds=new T.Box3().setFromObject(root,true),size=bounds.getSize(new T.Vector3());
  const scale=1/Math.max(size.x,size.y*1.18,size.z*1.32);
  root.scale.multiplyScalar(scale);
  const center=bounds.getCenter(new T.Vector3());
  root.position.set(-center.x,-bounds.min.y,-center.z).multiplyScalar(scale);
  const holder=new T.Group();holder.add(root);return holder;
}

export function artifacts({api,el,button,panel,sheet,go,getState,detail,prepare,refreshModels},openShelf,preview){
  let catalogue;
  const pending=new Set();
  const read=()=>catalogue??=api(base).catch(e=>{catalogue=null;throw e;});
  async function place(items){
    const models=await read(),needed=new Map();
    await Promise.all(items.map(async item=>{
      if(item.destination)return;
      const match=item.artifact||matchModel(item,models);
      if(!match?.revision)return;
      if(!needed.has(match.id))needed.set(match.id,api(base+"/"+match.id));
      item.artifact=await needed.get(match.id);
    }));
  }
  async function page(q,n,find){
    catalogue=null;
    const needle=q.toLowerCase();
    const rows=(await read()).filter(m=>[m.name,m.term,m.parent].some(s=>s.toLowerCase().includes(needle)));
    const size=36,total=rows.length;
    if(find)n=Math.floor(rows.findIndex(m=>m.id===find)/size);
    const page=Math.max(0,Math.min(n,Math.ceil(total/size)-1));
    const items=rows.slice(page*size,page*size+size).map(m=>({
      kind:"artifact",artifact:m,origin:"My models",title:m.name,images:[],tags:[],
      match:(m.revision?"On shelf":"Requested")+" · "+[m.parent,m.term].filter(Boolean).join(" / ")
    }));
    await place(items);
    return {items,size,total,page,warnings:[]};
  }
  function request(item,frame="",parent="",termHint=""){
    sheet("Request a 3D model");
    const form=el("form","land-order");
    function field(title,value,limit,required=false){
      const row=el("label","",title),input=el(limit>160?"textarea":"input");
      input.maxLength=limit;input.value=(value||"").slice(0,limit);input.required=required;
      row.append(input);form.append(row);return input;
    }
    const suggested=termHint||item?.reason||item?.title||"";
    const name=field("Object to model",suggested,120,true);
    const term=field("Search term for this object",suggested,160,true);
    const broader=field("Broader subject (optional)",parent,160);
    const description=field("What should it look like?","",4000);
    if(item?.key||item?.ref)form.append(el("small","","Linked to "+item.title+(frame?" · selected frame":"")));
    const actions=el("div","land-actions"),status=el("p");
    const save=button("Save request",null,"land-primary");save.type="submit";
    const local=button("Add working dovetail",()=>submit(true));
    const change=()=>{local.hidden=!/\bdove[ -]?tails?\b/i.test(name.value);};
    name.oninput=()=>{if(term.value===name.defaultValue)term.value=name.value;name.defaultValue=name.value;change();};
    name.defaultValue=name.value;change();
    actions.append(save,local,button("My models",()=>openShelf()));
    form.append(actions,status);panel.append(form);
    name.focus();name.select();
    form.onsubmit=e=>{e.preventDefault();submit(false);};
    async function submit(study){
      if(!form.reportValidity()||save.disabled)return;
      save.disabled=local.disabled=true;
      try{
        const m=await api(base+(study?"?study=true":""),json({name:name.value,term:term.value,
          parent:broader.value,description:description.value,key:item?.key||"",ref:item?.ref||"",frame}));
        catalogue=null;refreshModels(m);
        if(form.isConnected)show(m);
      }catch(error){
        status.textContent=missingRoute(error)?"Restart Vira to save model requests.":
          "Could not save. Check the name and search term and try again.";
      }
      finally{save.disabled=local.disabled=false;}
    }
  }
  function show(m){
    sheet("My models");
    const actions=el("div","land-actions"),status=el("p");
    panel.append(el("h2","",m.name),el("p","",m.description),actions,status);
    actions.append(button("View shelf",()=>openShelf(m.id)),button("All models",()=>openShelf()));
    const search=(term,shelf="index")=>go({place:getState().current==="studio"?"gallery":getState().current||"gallery",
      shelf,title:term,q:term},true,false,true);
    actions.append(button("Search · "+m.term,()=>search(m.term),"land-primary"));
    const origin={message:"messages",reader:"reader",people:"people"}[m.ref?.split(":")[0]];
    if(origin)actions.append(button("Search "+origin,()=>search(m.term,origin)));
    if(m.parent)actions.append(button("Broader · "+m.parent,()=>search(m.parent)));
    actions.append(button("Request a more specific model",()=>request(null,"",m.term)));
    read().then(all=>{
      if(!actions.isConnected)return;
      for(const other of all){
        if(other.id===m.id)continue;
        const parent=m.parent&&words(other.term)===words(m.parent);
        const child=other.parent&&words(other.parent)===words(m.term);
        if(parent||child)actions.append(button((parent?"Parent model · ":"More specific · ")+other.name,
          async()=>{
            try{
              const next=await api(base+"/"+other.id);
              if(actions.isConnected)show(next);
            }catch{status.textContent="Model unavailable.";}
          }));
      }
    }).catch(()=>{status.textContent="Related models unavailable.";});
    if(m.key||m.ref)actions.append(button("Original save",async()=>{
      try{
        const item=await api(base+"/"+m.id+"/source");
        if(actions.isConnected)detail(prepare(item,!!m.frame),null,()=>show(m));
      }catch{status.textContent="The original save or frame is unavailable.";}
    }));
    if(m.design){
      try{preview(m);}catch{status.textContent="Preview unavailable.";}
    }else{
      panel.append(el("p","","Request saved. A local session can build it, or choose Build with Vira below."));
    }
    const build=button(m.revision?"Rebuild with Vira":"Build with Vira",async()=>{
      if(pending.has(m.id))return;
      pending.add(m.id);build.disabled=true;
      status.textContent="Building the model. You can keep exploring.";
      try{
        const result=await api(base+"/"+m.id+"/build?revision="+m.revision,json({}));
        catalogue=null;refreshModels(result);
        if(actions.isConnected)show(result);
      }catch(error){
        status.textContent=String(error).includes("409")?"Model changed or invalid. Check My models before retrying.":
          "Build unavailable. Your request is still in My models.";
      }finally{pending.delete(m.id);build.disabled=false;}
    });
    build.disabled=pending.has(m.id);
    if(build.disabled)status.textContent="Building the model…";
    panel.append(el("p","","Build sends the model name and description above to your configured AI. The linked save stays local."),build);
  }
  return {request,show,page,place};
}
