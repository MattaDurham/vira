import {json} from "./lands-city.js";
import {modelView,materials} from "./lands-design.js";

const base="/api/lands/projects";
const clamp=x=>Math.max(0,Math.min(1,x));
function boardPosition(index){
  return {x:(index%3)/2,y:Math.floor(index/3)%3/2,scale:1,angle:0};
}
export function studios({api,el,button,panel,sheet,close,scene,detail,prepare,dispose}){
  let active,sequence=0;
  const drafts=new Map();
  const read=async selection=>{
    try {
      const item=await api("/api/lands/reference",json(selection));
      return prepare(item,!!selection.frame||(!selection.frame&&item.kind==="note"));
    }catch{return null;}
  };
  async function visit(project){
    const token=++sequence;
    try{
      if(!project){
        const id=active?.id||(await api(base))[0]?.id;
        if(id)project=await api(base+"/"+id);
      }
      const items=[],refs=project?.selections||[];
      for(let i=0;i<refs.length&&token===sequence;i+=4){
        items.push(...(await Promise.all(refs.slice(i,i+4).map(read))).filter(Boolean));
      }
      if(token!==sequence)return;
      active=project;
      scene?.displayProject(project,items,()=>open());
    } catch {if(token===sequence)scene?.displayProject(null,[],()=>open());}
  }
  async function open(ref){
    sheet(ref?"Bring to a project":"Project studio");
    const group=el("div"),form=el("form","land-actions"),name=el("input");
    name.placeholder="Project name";name.maxLength=120;name.required=true;
    name.setAttribute("aria-label","Project name");
    const create=button("Create",null,"land-primary");create.type="submit";form.append(name,create);
    form.onsubmit=e=>{
      e.preventDefault();
      if(name.value.trim())edit({name:name.value.trim(),description:"",version:0,members:[],selections:[]},ref);
    };
    panel.append(form,group);
    for(const [id,p] of drafts)group.append(button("Resume draft · "+p.name,()=>edit(p,ref),"land-row"));
    try{
      const projects=await api(base);
      for(const p of projects){
        if(drafts.has(p.id))continue;
        const row=button(p.name,async()=>{
          try{
            const d=await api(base+"/"+p.id);
            if(group.isConnected)edit(d,ref);
          }catch{row.textContent="Could not open this project. Retry";}
        },"land-row");
        row.append(el("small","",new Date(p.updated).toLocaleDateString()));group.append(row);
      }
      if(!projects.length&&!drafts.size)group.append(el("p","","Name a project to start a private board and model. Bring references here from any save."));
    }catch{group.append(el("p","","Could not reach your project library."));}
  }
  async function edit(p,ref){
    sheet(p.name);
    let key=p.id||p.local||crypto.randomUUID(),selected=0,modelIndex=0,viewer;
    if(!p.id)p.local=key;
    const bar=el("div","land-actions"),status=el("span");
    const field=(value,placeholder,change,multi=false)=>{
      const n=el(multi?"textarea":"input");
      n.placeholder=placeholder;n.setAttribute("aria-label",placeholder);n.value=value;
      n.oninput=()=>{change(n.value);dirty();};return n;
    };
    const dirty=()=>{status.textContent="Unsaved draft";drafts.set(key,p);};
    if(drafts.has(key)||!p.id)dirty();
    if(ref){
      selected=p.selections.findIndex(s=>s.key===ref.key&&s.frame===ref.frame);
      if(selected===-1){
        selected=p.selections.length;
        p.selections.push({...ref,...boardPosition(selected)});dirty();
      }
    }
    const title=field(p.name,"Project name",v=>p.name=v);title.maxLength=120;
    const notes=field(p.description,"Project notes",v=>p.description=v,true);notes.maxLength=12000;
    const save=button("Save project",async()=>{
      if(!p.name.trim()){title.focus();return;}
      // Keep focus in the studio during the write so Escape and Tab still
      // belong to the sheet after a successful save.
      if(save.getAttribute("aria-busy")==="true")return;
      save.setAttribute("aria-busy","true");
      const draft=JSON.stringify(p);
      status.textContent="Saving…";
      try{
        const latest=await api(base+"/"+(p.id||"new"),json(p,"PUT"));
        const changed=JSON.stringify(p)!==draft;
        drafts.delete(key);key=p.id=latest.id;p.version=latest.version;
        active=latest;
        if(changed)dirty();else status.textContent="Saved · version "+latest.version;
        if(bar.isConnected&&scene?.room()==="studio")visit(latest);
      }catch(error){
        let reason;try{reason=JSON.parse(error.message).detail;}catch{}
        status.textContent=typeof reason==="string"?reason:"Could not save. Check the part values and try again.";
        if(/another window|saved first/i.test(status.textContent)){
          const copy=button("Save as copy",()=>{drafts.delete(key);delete p.id;p.version=0;p.name=p.name.slice(0,110)+" copy";edit(p);});
          bar.append(copy);
        }
      }finally{save.removeAttribute("aria-busy");}
    },"land-primary");
    bar.append(title,save,button("Projects",()=>open()),status);
    if(scene)bar.append(button("Visit studio",()=>{
      if(drafts.has(key)){status.textContent="Save your draft before visiting.";return;}
      close();scene.travel("studio",true);visit(p);
    }));
    panel.append(bar,notes,el("h2","","Reference board"));
    const board=el("div","land-board"),controls=el("section"),compare=el("div","land-compare");
    panel.append(board,controls,compare);
    const makeRange=(label,val,min,max,step,fn)=>{
      const r=el("input");r.type="range";r.min=min;r.max=max;r.step=step;r.value=val;
      r.setAttribute("aria-label",label);r.oninput=()=>{fn(r.valueAsNumber);dirty();};
      const l=el("label","",label);l.append(r);return l;
    };
    const refs=[],cards=[],pair=[];
    function showPair(){
      compare.replaceChildren();
      for(const s of pair){
        const i=p.selections.indexOf(s),item=refs[i];
        if(!item)continue;
        const col=el("div","land-evidence");col.append(el("strong","",item.title));
        if(item.thumb){const img=el("img");img.src=item.stills[0]?.src||item.thumb;img.alt=item.title;col.append(img);}
        col.append(el("p","",s.annotation||item.match||item.blurb));compare.append(col);
      }
    }
    function select(i){
      selected=i;
      const s=p.selections[i],item=refs[i],b=cards[i];
      cards.forEach((card,k)=>card.classList.toggle("selected",i===k));
      controls.replaceChildren();
      if(!s)return;
      const actions=el("div","land-actions");
      if(item)actions.append(button("Inspect source",()=>detail(item)),button(pair.includes(s)?"Remove comparison":"Compare",()=>{
        if(pair.includes(s))pair.splice(pair.indexOf(s),1);else {if(pair.length===2)pair.shift();pair.push(s);}
        showPair();select(selected);
      }));
      actions.append(makeRange("Angle",s.angle,-180,180,1,v=>{s.angle=v;position(b,s);}),
        makeRange("Size",s.scale,.3,3,.05,v=>{s.scale=v;position(b,s);}),
        button("Remove reference",()=>{
          p.selections.splice(i,1);dirty();edit(p);
        }));
      const annotation=field(s.annotation,"Annotation",v=>{s.annotation=v;showPair();},true);
      annotation.maxLength=6000;
      controls.append(el("strong","",item?.title||"Source unavailable"),actions,annotation);
    }
    function position(b,s){
      b.style.left=s.x*72+"%";b.style.top=s.y*68+"%";
      b.style.transform="rotate("+s.angle+"deg) scale("+s.scale+")";
    }
    if(!p.selections.length)board.append(el("p","","Choose Bring to studio on a save to place it here."));
    for(const [i,s] of p.selections.entries()){
      const b=button("Loading…",()=>select(i),"land-pin");
      cards.push(b);board.append(b);position(b,s);
      let drag;
      b.onpointerdown=e=>{
        b.setPointerCapture(e.pointerId);select(i);drag=[e.clientX,e.clientY,s.x,s.y];
      };
      b.onpointermove=e=>{
        if(!drag)return;
        s.x=clamp(drag[2]+(e.clientX-drag[0])/(board.clientWidth*.72));
        s.y=clamp(drag[3]+(e.clientY-drag[1])/(board.clientHeight*.68));
        position(b,s);dirty();
      };
      b.onpointercancel=b.onpointerup=()=>drag=null;
    }
    const model=el("div","land-detail"),box=el("div","land-model"),cv=el("canvas"),editors=el("div","land-member");
    box.append(cv,el("small","","Drag to orbit · Scroll to zoom · Millimetres"));
    model.append(box,editors);panel.append(el("h2","","Scale model"),model);
    try{viewer=modelView(cv);dispose(()=>viewer.stop());}catch{box.textContent="3D view unavailable.";}
    function parts(){
      editors.replaceChildren();
      const rows=el("div","land-actions");
      const show=()=>viewer?.show(p.members,modelIndex);
      const member=p.members[modelIndex];
      const add=(m)=>{modelIndex=p.members.push(m)-1;dirty();parts();};
      rows.append(button("Add part",()=>add({name:"Part "+(p.members.length+1),dimensions:[600,24,320],
        center:[0,p.members.length*70,0],rotation:[0,0,0],material:"oak"})));
      editors.append(rows);show();
      if(!member)return;
      const picker=el("select");picker.setAttribute("aria-label","Select part");
      for(const m of p.members)picker.append(el("option","",m.name));
      picker.selectedIndex=modelIndex;picker.onchange=()=>{modelIndex=picker.selectedIndex;parts();};
      rows.append(picker,button("Duplicate",()=>add(structuredClone(member))),button("Remove part",()=>{
        p.members.splice(modelIndex,1);modelIndex=0;dirty();parts();
      }));
      const name=field(member.name,"Part name",v=>{member.name=v;picker.options[modelIndex].text=v;});name.maxLength=90;
      const material=el("select");material.setAttribute("aria-label","Material");
      materials.forEach(m=>material.append(el("option","",m)));
      material.value=member.material;material.onchange=()=>{member.material=material.value;dirty();show();};
      rows.append(name,material);
      for(const [prop,label] of [["dimensions","Dimensions"],["center","Centre"],["rotation","Rotation in degrees"]]){
        const line=el("div","land-fields");
        editors.append(el("small","",label),line);
        for(const [j,axis] of ["X","Y","Z"].entries()){
          const n=field(member[prop][j],label+" "+axis,v=>{
            if(n.checkValidity()&&v!==""){member[prop][j]=Number(v);show();}
          });n.type="number";n.step="any";n.min=prop==="dimensions"?.1:prop==="rotation"?-360:-100000;n.max=prop==="rotation"?360:100000;
          const l=el("label","",axis);l.append(n);line.append(l);
        }
      }
    }
    parts();
    // Limit outstanding reads. Each saved path is rechecked against the current library.
    for(let i=0;i<cards.length&&bar.isConnected;i+=4){
      await Promise.all(p.selections.slice(i,i+4).map(async(s,j)=>{
        const item=refs[i+j]=await read(s),b=cards[i+j];
        b.textContent=item?.title||"Unavailable";
        if(item?.thumb){const img=el("img");img.src=item.thumb;img.alt="";img.draggable=false;b.prepend(img);}
        if(i+j===selected)select(selected);
      }));
    }
  }
  return {open:()=>open(),bring:open,visit};
}
