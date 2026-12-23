/* City directory and journeys. A search is temporary. The street plan stays put. */
import {levelNames} from "./lands-transit.js";
import {places,byId,districts,streets,streetNames} from "./lands-map.js";

export const json=(data,method="POST")=>({method,headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
export function cityGuide({api,el,button,panel,sheet,close,go,scene,getState,openStudio}){
  let city={},busy;
  async function update(){
    if(!busy)busy=api("/api/lands/city").then(d=>{
      city=d;
      for(const p of places)if(p.collection){
        p.label=d.storefronts?.[p.id]||"";
        p.name=p.label.split("/").at(-1).replace(/[-_]/g," ")||"Collection "+(1+Number(p.id.slice(10)));
      }
      scene?.storefronts();return d;
    })
      .catch(()=>city={warning:"City index unavailable."}).finally(()=>busy=null);
    return busy;
  }
  update();
  function selection(id){
    if(byId[id]?.collection)return {place:id,label:byId[id].label||""};
    if(id==="workshop")return {near:"workshop",q:"carpentry"};
    if(id==="gallery")return {place:id};
    return {place:id};
  }
  function lifts(){
    sheet("Service lift");
    const group=el("div","land-actions");
    for(const [i,name] of levelNames.entries())group.append(button(name,()=>{close();scene.lift(i);}));
    panel.append(group,el("p","","Walk between the two lifts along the garden steps or through the passage below the city."));
  }
  function settings(menu){
    const controls=el("section","land-look");
    controls.append(el("h2","","Camera"));
    for(const axis of ["horizontal","vertical"]){
      const label=el("label"),toggle=el("input");
      toggle.type="checkbox";
      toggle.checked=scene.look.reversed[axis];
      toggle.onchange=()=>scene.look.set(axis,toggle.checked);
      label.append(toggle,"Reverse "+axis+" look");
      controls.append(label);
    }
    const options=el("section");
    const weather=button(scene.settings.rain?"Rain on":"Rain off",()=>{
      scene.weather(!scene.settings.rain,scene.settings.hour);
      weather.textContent=scene.settings.rain?"Rain on":"Rain off";
    });
    const clock=el("input"),label=el("label","",scene.settings.hour+" h");
    clock.type="range";clock.min=0;clock.max=23;clock.step=1;clock.value=scene.settings.hour;
    clock.setAttribute("aria-label","Time of day");
    clock.oninput=()=>{label.textContent=clock.value+" h";scene.weather(scene.settings.rain,clock.valueAsNumber);};
    options.append(el("h2","","Weather and time"),weather,label,clock);
    menu.append(controls,options);
  }
  function map(initial){
    sheet("City map");
    const {state,current,entries,explore}=getState();
    const line=el("div","land-bar"),grid=el("div","land-plan"),stop=el("section","land-stop");
    const counts=new Map();
    if(!explore)for(const i of entries)counts.set(i.address,1+(counts.get(i.address)||0));
    let selected=initial||current||counts.keys().next().value||state.place||"workshop";
    line.append(el("span","",counts.size?"Amber doors have results on this page.":"Choose a destination"));
    if(scene){
      const travel=el("div","land-actions");
      travel.append(button("Fly over city",()=>{close();scene.fly();}),
        button("Drive",()=>{close();scene.drive();}),button("Service lift",lifts));
      line.append(travel);
    }
    panel.firstChild.append(stop);
    panel.append(line,grid);
    function select(p){
      selected=p.id;
      for(const b of grid.querySelectorAll("button"))b.setAttribute("aria-pressed",b.dataset.place===p.id);
      const why=el("div");
      why.append(el("small","",districts[p.district][0]+"   /   "+p.address),el("h2","",p.name));
      const actions=el("div","land-actions");
      stop.replaceChildren(why,actions);
      const travel=(instant)=>{
        close();
        if(p.id==="studio"){openStudio();return;}
        if(explore||!counts.has(p.id))go(selection(p.id),true,true);
        scene?.travel(p.id,instant);
      };
      if(p.id==="studio")actions.append(button("Open projects",openStudio,"land-primary"));
      else {
        if(scene)actions.append(button("Walk there",()=>travel(false),"land-primary"),button("Ride shuttle",()=>{
          close();
          if(explore||!counts.has(p.id))go(selection(p.id),true,true);
          scene.drive(p.id);
        }),button("Drop in",()=>travel(true)));
        actions.append(button("Browse saves",()=>go(selection(p.id),true,false,true)));
      }
    }
    function draw(){
      grid.replaceChildren();
      for(const [j,z] of streets.entries()){
        for(const dir of [1,-1]){
          const row=el("div","land-block");
          for(let i=-2;i<=2;i++){
            const p=places.find(p=>p.street===z&&p.side===dir&&p.lot===i);
            if(!p||(p.collection&&!p.label)){row.append(el("span"));continue;}
            const b=button("",()=>select(p),"land-lot");
            b.title=p.name;b.append(el("span","",p.name));
            b.dataset.place=p.id;b.style.setProperty("--district","#"+p.color.toString(16).padStart(6,"0"));
            const count=counts.get(p.id)||city.counts?.[p.id];
            b.classList.toggle("match",counts.has(p.id));
            b.append(el("small","",p.id===current?"You are here":count?count.toLocaleString()+(counts.has(p.id)?" found":" saves"):p.id==="gallery"?"All saves":p.id==="studio"?"Private":""));
            row.append(b);
          }
          if(row.querySelector("button"))grid.append(row);
          if(dir===1)grid.append(el("div","land-street-name",streetNames[j]));
        }
      }
      select(byId[selected]||places[0]);
    }
    const status=el("div","land-bar");
    const tags=el("div");
    panel.append(tags,status);
    function report(){
      if(!tags.querySelector("details[open]")){
        tags.replaceChildren();
        topics(tags);
      }
      const when=city.updated?new Date(city.updated*1000).toLocaleString():"";
      status.replaceChildren(el("small","",city.warning||(city.working?"Indexing your library…":when?"City index  ·  "+when:"City index")),
        button("Refresh index",async()=>{
          try{await api("/api/lands/refresh",{method:"POST"});await poll();}
          catch{status.textContent="Could not refresh the index.";}
        }));
    }
    async function poll(){
      await update();
      if(!grid.isConnected)return;
      draw();report();
      if(city.working)setTimeout(poll,6000);
    }
    draw();report();poll();
  }
  function topics(target){
    const options=el("details","land-topics");
    options.append(el("summary","","Browse tags"));
    target.append(options);
    const buttons=el("div","land-actions");
    const form=el("form","land-actions"),name=el("input");
    name.placeholder="Any indexed tag";name.setAttribute("aria-label",name.placeholder);
    const find=button("Open tag",null);find.type="submit";
    form.onsubmit=e=>{
      e.preventDefault();
      if(name.value.trim())go({place:"gallery",label:name.value.trim()});
    };
    form.append(name,find);options.append(form);
    for(const t of city.topics||[])buttons.append(button(t.label+" · "+t.total,()=>go({place:"gallery",label:t.label})));
    options.append(buttons.childElementCount?buttons:el("p","","Collections appear when at least three indexed notes share a tag."));
  }
  function related(item){
    const facets=item.facets||[];
    if(!facets.length)return;
    const box=el("section","land-links");
    box.append(el("h2","","Where this save belongs"));
    const group=new Map();
    for(const f of facets) {
      if(!byId[f.place])continue;
      if(!group.has(f.place)){
        const row=el("div","land-actions");
        row.append(el("strong","",byId[f.place].name));group.set(f.place,row);box.append(row);
      }
      const row=group.get(f.place);
      const b=button(f.term+" · "+f.lane,()=>go({q:f.term,key:item.key,place:f.place,from:item.title}));
      b.title="See the "+f.role+" in this source at "+byId[f.place].name;
      row.append(b);
    }
    box.append(button("Follow shared ideas",()=>go({related:item.key,from:item.title})));
    panel.append(box);
  }
  return {selection,map,topics,related,update,lifts,settings};
}
