/* World > Lands. Library paths stay local, originals open only on request. */
import {createScene, inspect, examine} from "./lands-scene.js";
import {study} from "./lands-models.js";

import {artifacts,artifactMesh,matchModel} from "./lands-artifacts.js";
import {release} from "./lands-design.js";
import {counter} from "./lands-exhibits.js";
import {byId} from "./lands-map.js";
import {loadPage,loadError,missingRoute} from "./lands-library.js";
import {cityGuide} from "./lands-city.js";
import {studios} from "./lands-studio.js";

function el(tag, cls, text) {
  const n=document.createElement(tag);
  if(cls) n.className=cls;
  if(text!=null) n.textContent=text;
  return n;
}
function button(text,fn,cls="") {
  const b=el("button",cls,text);b.type="button";b.onclick=fn;return b;
}
function link(text,url) {
  const a=el("a","",text);a.href=url;a.rel="noopener noreferrer";a.target="_blank";return a;
}
const sources={all:"All",note:"Vault",photo:"Photos",video:"Videos",link:"Links",audio:"Audio",doc:"Documents"};
const names={...sources,artifact:"Model",folder:"Browse",person:"People",asset:"File",message:"Message",document:"Reader"};
const asset=(path,small=false)=>"/api/vault/"+(small?"thumb":"asset")+"?path="+encodeURIComponent(path);
const media=(item,small=false)=>"/api/media/"+(small?"thumb/":"file/")+encodeURIComponent(item.id);
const mediaKind=item=>["video","photo"].includes(item.kind);
const clip=item=>item.url && /(?:instagram\.com|youtube\.com|youtu\.be)\//i.test(item.url);
const kindName=item=>clip(item)?(/instagram/i.test(item.url)?"Instagram":"YouTube"):names[item.kind];
function thumb(item) {
  if(item.asset&&/\.(jpe?g|png|webp|gif|avif)$/i.test(item.asset))return asset(item.asset,true);
  if(mediaKind(item)) return media(item,true);
  if(item.images?.length) return asset(item.images[0].path,true);
  return "";
}

export function load(root, {api,openNote,lsGet,lsSet}) {
  if(root.dataset.ready) return;
  root.dataset.ready="true";
  const canvas=el("canvas","land-canvas");
  canvas.tabIndex=0;canvas.setAttribute("aria-label","Drag to turn, scroll to zoom. Walk with WASD or the arrow keys.");
  const hud=el("div","land-hud"),bar=el("form","land-search");
  bar.hidden=true;
  const input=el("input");input.type="search";input.placeholder="Search your library";input.maxLength=160;
  input.setAttribute("aria-label","Search notes, captions, messages and pictures");
  const filter=el("select");filter.setAttribute("aria-label","Collection");
  filter.title="Vault includes saved clips. Photos and Videos are shared attachments.";
  for(const [k,v] of Object.entries(sources)) {
    const o=el("option","",v);o.value=k;filter.append(o);
  }
  const submit=button("Search",null,"land-primary");submit.type="submit";
  const mode=el("select");mode.setAttribute("aria-label","Search by");
  for(const [value,name] of [["ideas","Ideas"],["","Words"],["meaning","Meaning"],["visual","Visual"]]) {
    const o=el("option","",name);o.value=value;mode.append(o);
  }
  const photo=el("input");photo.type="file";photo.accept="image/png,image/jpeg,image/webp";photo.hidden=true;
  photo.onchange=async()=>{
    const file=photo.files[0];photo.value="";
    if(!file)return;
    try {
      const bitmap=await createImageBitmap(file);
      const c=el("canvas"),scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
      c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));
      c.getContext("2d").drawImage(bitmap,0,0,c.width,c.height);bitmap.close();
      go({image:c.toDataURL("image/jpeg",.91),kind:["link","audio","doc"].includes(filter.value)?"all":filter.value});
    } catch {message.textContent="Choose a JPEG, PNG or WebP picture.";}
  };
  bar.append(input,filter,mode,submit,button("Use photo",()=>photo.click()),photo);
  const nav=el("nav","land-tools"),panel=el("div","land-panel");
  nav.setAttribute("aria-label","Lands");
  const room=el("div","land-room"),roomName=el("strong");
  const message=el("div","land-message");message.setAttribute("role","status");
  const prompt=el("div","land-prompt"),inspectButton=button(""),demo=button(""),another=button("Next save");
  const playLocal=button("Play here"),allPosts=button(""),approach=button("Walk closer");
  prompt.append(inspectButton,allPosts,approach,demo,another,playLocal);
  const help=el("div","land-help","WASD to walk   ·   Drag to look   ·   Scroll to zoom   ·   Click a post");
  prompt.hidden=panel.hidden=true;
  const pinKey="vira-lands-destinations";
  let pins=lsGet(pinKey,[]),state={},history=[],entries=[],scene,cleanup,token=0,controller;
  let response={},spots=[],current=null,guide,studio,tour=[],pending;
  const boardFor=id=>spots.find(s=>s.place===id&&s.sheet);
  const library=()=>go({place:current&&current!=="studio"?current:"gallery",shelf:"library",title:"Library"},
    state.shelf!=="library",false,true);
  const display=button("Display",()=>{
    const board=boardFor(current);
    if(board){close();scene.visit(board);}
  });
  const shelves=button("Shelves",()=>{close();dismiss();scene.shelves(current);});
  shelves.hidden=display.hidden=true;
  const exploring=(s=state)=>s.near==="workshop"||!!(s.place&&!s.key&&!s.q&&!s.related);
  const openStudio=()=>studio.open();
  function arrive(id){
    current=id;
    roomName.textContent=byId[id]?.name||"";
    roomName.hidden=display.hidden=!id;
    shelves.hidden=!id||id==="studio";
    const target=pending||state;
    if(!id||!exploring(target))return;
    if(id==="studio"){studio.visit();return;}
    if(id!==(target.near==="workshop"?"workshop":target.place))go(guide.selection(id),false,true);
  }
  if(!Array.isArray(pins)) pins=[];
  const home={q:"carpentry",near:"workshop"};
  const workshop=()=>state.near==="workshop";
  const focus=()=>(scene?canvas:find).focus({preventScroll:true});
  function toggleSearch(show){
    bar.hidden=!show;nav.hidden=room.hidden=show;
    if(show){input.focus();input.select();}else focus();
  }
  const sound=button("Sound off",()=>{
    sound.textContent=scene.sound()?"Sound on":"Sound off";
  });
  const nextStop=button("Next stop");
  nextStop.hidden=roomName.hidden=true;
  const find=button("Search",()=>toggleSearch(true));
  find.title="Search (/)";find.setAttribute("aria-keyshortcuts","/");
  const results=button("Results",list);
  const wrist=button("Wrist terminal",()=>terminal());
  const archive=button("Search archive",()=>{
    close();scene.travel("gallery",true);
    go({place:"gallery"},true,true);
  });
  const overlay=el("div","land-terminal"),consoleForm=el("form");
  const query=el("input"),scope=el("select"),label=el("strong"),keys=el("div");
  query.type="search";query.maxLength=input.maxLength;query.placeholder="Search the shelves";
  query.setAttribute("aria-label","Terminal search");scope.setAttribute("aria-label","Search collection");
  for(const [value,name] of Object.entries({...sources,all:"Notes and media",messages:"Messages and mail",
    people:"People",reader:"Reader titles",tags:"Tags"})){
    const option=el("option","",name);option.value=value;scope.append(option);
  }
  const showResults=button("Search",null,"land-primary");showResults.type="submit";
  keys.append(scope,showResults,button("Close",()=>lower()));
  const orders=el("div");
  orders.append(button("My models",()=>{lower();openShelf();}),
    button("Request model",()=>{lower();models.request(null,"","",query.value.trim());}));
  consoleForm.append(label,query,keys,orders);overlay.append(consoleForm);overlay.hidden=true;
  let terminalRoom,atDesk;
  function terminal(desk){
    close();toggleSearch(false);dismiss();
    atDesk=!!desk;
    terminalRoom=desk||(current&&current!=="studio"?current:"gallery");
    label.textContent="VIRA  /  "+byId[terminalRoom].name.toUpperCase();
    scope.value=["messages","reader","people","tags"].includes(state.shelf)?state.shelf:state.kind||"all";
    query.value=workshop()?"":state.q||"";
    overlay.hidden=false;hud.hidden=prompt.hidden=message.hidden=true;
    scene.terminal(consoleForm,desk);query.focus({preventScroll:true});query.select();
  }
  function lower(){
    if(overlay.hidden)return;
    overlay.hidden=true;hud.hidden=message.hidden=false;scene.terminal(null);focus();
  }
  overlay.onpointerdown=e=>{if(e.target===overlay)lower();};
  consoleForm.onsubmit=e=>{
    e.preventDefault();
    const q=query.value.trim(),value=scope.value;
    const search=value in sources?{kind:value,shelf:"index"}:{shelf:value};
    lower();
    // Outside a reading room the archive is the destination. A search at
    // either device inside a room refills this room without changing streets.
    if(atDesk||terminalRoom!==current)scene.travel(terminalRoom,true);
    go({...search,q,place:terminalRoom,title:q||scope.selectedOptions[0].textContent},true,true);
  };
  function tiles(){gallery({name:placeName(state),queue:entries},true,0,0,list);}
  const full=button("Full screen",async ()=>{
    close();
    if(document.fullscreenElement===root)await document.exitFullscreen();
    else await root.requestFullscreen();
    focus();
  });
  nav.append(button("Map",()=>guide.map()),find,button("Library",library),results,button("More",more));
  room.append(roomName,display,shelves,nextStop);
  bar.append(button("Close",()=>toggleSearch(false)));
  hud.append(nav,bar,room,message);
  root.replaceChildren(canvas,hud,prompt,help,panel,overlay);
  function more(){
    sheet("More");
    const menu=el("div","land-menu");
    panel.append(menu);
    function group(name,...items){
      const group=el("section");
      group.append(el("h2","",name),...items);menu.append(group);
    }
    group("Library",button("Saved places",savedList),button("My models",()=>openShelf()),
      button("Project studio",openStudio));
    if(scene){
      group("Go to",button("Maker Street",()=>{close();scene.reset();go(home,true,true);}),
        button("Workshop",()=>{close();scene.travel("workshop",true);go(home,true,true);}),archive);
      group("Controls",wrist,sound);
      guide.settings(menu);
    }
    const view=[];
    if(document.fullscreenEnabled){
      full.textContent=document.fullscreenElement===root?"Exit full screen":"Full screen";
      view.push(full);
    }
    if(!document.body.classList.contains("lands-window"))view.push(link("Open in own window","/lands.html"));
    if(view.length)group("Window",...view);
  }
  try {
    scene=createScene(canvas,(item,spot)=>spot.queue.length>1?gallery(spot):detail(item,spot),(text,fn,spot)=>{
      inspectButton.textContent=text;prompt.hidden=!fn;inspectButton.onclick=fn;
      const board=spot?.board||(spot?.sheet?spot:null);
      allPosts.hidden=!(spot?.board&&board.queue.length>1);
      allPosts.textContent="All "+(board?.queue.length||0);
      allPosts.onclick=()=>gallery(board);
      approach.hidden=!(spot?.eye||board?.eye);
      approach.onclick=()=>{scene.visit(board||spot);focus();};
      demo.hidden=!spot?.sample&&!spot?.drawer;
      playLocal.hidden=!((spot?.face||board)&&spot.item?.kind==="video"&&spot.item.thumb);
      playLocal.textContent=spot?.stopVideo?"Stop video":"Play here";
      playLocal.onclick=()=>{
        const screen=board||spot;
        if(screen.item!==spot.item)screen.show(spot.item);
        scene.playHere(screen,media(spot.item));focus();
      };
      another.hidden=!(spot?.show&&spot.queue.length>1);
      another.onclick=()=>reveal(spot,spot.queue[(spot.queue.indexOf(spot.item)+1)%spot.queue.length]);
      const play=spot?.drawer?"Open drawer":spot?.id==="cabinet"?"Fold down":spot?.id==="bend"?"Straighten":"Pull apart";
      demo.textContent=spot?.open?"Restore":play;
      demo.onclick=()=>{
        scene.manipulate(spot);focus();
        demo.textContent=spot.open?"Restore":play;
      };
    },arrive,()=>guide.lifts(),operate);
    spots=scene.stations;
  } catch(e) {
    canvas.hidden=help.hidden=true;
    console.warn("World renderer unavailable",e);
  }
  // A build can finish while the owner is in a different room. Update only
  // matching trays and invalidate the active case without moving the camera.
  function refreshModels(model){
    if(!model.revision)return;
    for(const item of entries){
      if(item.destination)continue;
      const currentModel=item.artifact;
      if(item.kind==="artifact"){
        if(currentModel?.id!==model.id)continue;
        item.match="On shelf · "+[model.parent,model.term].filter(Boolean).join(" / ");
      }else if(currentModel?.id!==model.id){
        const choices=currentModel?[model,currentModel]:[model];
        if(matchModel(item,choices)!==model)continue;
      }
      item.artifact=model;
    }
    for(const board of spots)if(board.sheet)board.queue=board.queue.slice();
    scene?.show();
  }
  const context={api,el,button,panel,sheet,close,go,scene,openStudio,refreshModels,
    getState:()=>({state,current,entries,explore:exploring()}),detail,prepare,
    dispose:fn=>cleanup=fn};
  guide=cityGuide(context);studio=studios(context);
  async function openShelf(id){
    const place=current&&current!=="studio"?current:"gallery";
    const direct=!!id&&!!scene;
    if(!await go({place,shelf:"models",title:"My models",findModel:id},true,direct,!direct)||!direct)return;
    const item=entries.find(i=>i.artifact.id===id);
    if(!item)return list();
    const board=boardFor(place);
    board.show(item);
    dismiss();scene.shelves(place);
  }
  const models=artifacts(context,openShelf,m=>{
    if(!scene)return;
    const box=el("div","land-model"),cv=el("canvas");
    box.append(cv,el("small","","Drag to rotate"));panel.append(box);
    if(m.design.study){
      const slider=el("input");slider.type="range";slider.max=100;slider.value=36;
      slider.setAttribute("aria-label","Separate model parts");box.append(slider);
      cleanup=inspect(cv,study({title:m.design.study}),slider);
    }else{
      const holder=artifactMesh(m.design),stop=examine(cv,{holder});
      cleanup=()=>{stop();release(holder);};
    }
  });
  const dismiss=()=>{help.hidden=true;};
  canvas.addEventListener("pointerdown",dismiss);
  canvas.addEventListener("keydown",dismiss);
  function close() {
    cleanup?.();cleanup=null;panel.hidden=true;panel.replaceChildren();
    hud.inert=prompt.inert=canvas.inert=false;
    scene?.pause(false);focus();
  }
  function sheet(name) {
    close();toggleSearch(false);scene?.pause(true);dismiss();
    hud.inert=prompt.inert=canvas.inert=true;
    const header=el("div","land-bar");
    const done=button("Close",close);header.append(el("strong","",name),done);
    panel.append(header);
    panel.hidden=false;panel.scrollTop=0;
    done.focus({preventScroll:true});
  }
  function savedList() {
    sheet("Saved places");
    panel.append(el("p","",pins.length?"Saved in this browser. Each visit repeats the search.":"Search for a subject and choose Save place to come back to it."));
    for (const p of pins) {
      const row=el("div","land-bar");
      row.append(button(placeName(p),()=>go(p)),button("Remove",()=>{
        pins=pins.filter(x=>x!==p);lsSet(pinKey,pins);savedList();
      }));
      panel.append(row);
    }
  }
  function placeName(s) {
    if(s.shelf)return s.title||"Library";
    if(s.image)return "Similar pictures";
    if(s.related)return "Connected to "+s.from;
    if(s.place&&byId[s.place]?.collection)return byId[s.place].name;
    if(s.place)return byId[s.place].name+(s.label?" · "+s.label:s.q?" · "+s.q:"");
    if(s.near==="ideas")return s.q;
    if(s.home||s.near==="workshop")return "Carpentry workshop";
    if(s.near && !["visual","meaning"].includes(s.near)) return (s.near.startsWith("i:")||s.near.startsWith("p:")?"Visually similar to ":"Related to ")+s.from;
    if(s.q==="carpentry" && !s.near && s.kind==="all") return "Carpentry Land";
    return (s.near==="visual"?"Visual · ":s.near==="meaning"?"Meaning · ":"")+(s.q||sources[s.kind])+(s.q&&s.kind!=="all"?" · "+sources[s.kind]:"");
  }
  function reveal(s,item) {
    close();dismiss();
    if(s.item!==item)s.show(item);
    scene.show();scene.visit(s);
  }
  function visitStop(i){
    const job=tour[i];
    nextStop.hidden=false;
    nextStop.textContent=i===tour.length-1?"End tour":"Next stop · "+(i+2)+"/"+tour.length;
    nextStop.onclick=()=>{
      if(i<tour.length-1)visitStop(i+1);
      else {nextStop.hidden=true;list();}
    };
    reveal(job.spot,job.item);
  }
  function surprise() {
    const populated=spots.filter(s=>s.queue?.length);
    if(!populated.length)return;
    const available=populated.filter(s=>!s.visited);
    const pool=available.length?available:populated;
    const s=pool[Math.floor(Math.random()*pool.length)];
    const item=s.visited?s.queue[(s.queue.indexOf(s.item)+1)%s.queue.length]:s.item;
    s.visited=true;
    reveal(s,item);
  }
  // Change the actual contact sheet before fetching another result page.
  // A station steps one item at a time. A board steps a whole sheet.
  async function turn(spot,step){
    if(!spot)return;
    const stride=spot.sheet?12:1;
    const start=Math.floor(Math.max(0,spot.queue.indexOf(spot.item))/stride)*stride;
    const item=spot.queue[start+step*stride];
    if(item){
      spot.show(item);scene.show();focus();return;
    }
    if(spot.place==="studio")return;
    const page=response.page+step;
    if(!(page>=0&&page*response.size<response.total))return;
    const expected=token+1;
    if(!await go({...state,page},false,true)||token!==expected)return;
    const next=spot.queue.length?spot:boardFor(spot.place);
    if(!next?.queue.length){list();return;}
    if(step<0)next.show(next.queue.at(-1));
    if(next!==spot)scene.visit(next);
    scene.show();focus();
  }
  function operate(action,spot){
    if(action==="request")return order(spot.item,spot);
    if(action==="terminal")return terminal(spot.place);
    if(action==="examine"){
      sheet(spot.name);
      const box=el("div","land-model"),cv=el("canvas");
      box.append(cv,el("small","","Catalogue model · Drag to rotate"));panel.append(box);
      try{cleanup=examine(cv,spot);}catch{box.textContent="Model unavailable.";}
      return;
    }
    if(action==="library")return library();
    if(action==="back")return back();
    if(action==="open"){
      if(spot.item?.studio)return spot.item.studio();
      if(spot.sheet&&spot.queue.length>1)return gallery(spot);
      if(spot.item)return detail(spot.item,spot);
      return list();
    }
    turn(spot,action==="next"?1:-1);
  }
  function back(){
    if(history.length)go(history.at(-1),false,false,true);
  }
  function list() {
    sheet(placeName(state));
    if(history.length)panel.firstChild.prepend(button("Back",back));
    const actions=el("div","land-actions"),extra=el("div","land-actions");
    const folders=entries.length&&entries.every(item=>item.destination);
    if(state.shelf){
      if(state.shelf==="models"){
        actions.append(button("Request a model",()=>models.request(),"land-primary"));
      }
      if(state.folder)panel.append(el("small","",state.folder));
      if(state.shelf!=="library"&&history.at(-1)?.shelf!=="library")actions.append(button(state.limited?"Retry Library":"Library",library));
      if(scene&&entries.length){
        extra.append(button("View shelves",()=>{close();dismiss();scene.shelves(state.place);}),
          button("View display",()=>reveal(boardFor(state.place),boardFor(state.place).item)));
      }
      if(!["tag","index"].includes(state.shelf)){
        const form=el("form","land-actions land-filter"),term=el("input");
        term.type="search";term.value=state.q;
        term.placeholder=state.shelf==="messages"?"Search messages and mail":state.shelf==="library"?"Filter collections":"Filter here";
        term.setAttribute("aria-label",term.placeholder);
        const submit=button("Find",null,"land-primary");submit.type="submit";
        form.append(term,submit);
        if(state.q)form.append(button("Clear",()=>go({...state,q:"",page:0},false,false,true)));
        form.onsubmit=e=>{e.preventDefault();go({...state,q:term.value.trim(),page:0},false,false,true);};
        panel.append(form);
      }
    }else {
      actions.append(button("Search",()=>{close();toggleSearch(true);}));
    }
    if(entries.length)actions.append(button("Tiles",tiles));
    if(scene&&entries.length&&!folders)extra.append(button("Surprise me",surprise));
    if(tour.length>1&&!folders)extra.append(button("Walk "+tour.length+" stops",()=>visitStop(0)));
    if(!state.shelf&&exploring()&&response.total>response.size){
      extra.append(button("Random page",()=>{
        const page=(response.page+1+Math.floor(Math.random()*(Math.ceil(response.total/response.size)-1)))%Math.ceil(response.total/response.size);
        go({...state,page},true,false,true);
      }));
    }
    if(workshop()){
      if(scene)actions.append(button("Enter workshop",()=>{close();scene.visit();}));
      extra.append(button("All carpentry",()=>go({q:"carpentry"})),button("Workshop collection",()=>go({place:"workshop"})));
    }
    if(!state.shelf&&state.place==="archives"){
      const year=el("input");year.type="number";year.placeholder="Year";year.min=1;year.max=9999;
      year.setAttribute("aria-label","Year");year.value=state.year||"";
      actions.append(year,button("Show year",()=>go({place:"archives",year:year.value})));
    }
    if(!state.shelf&&state.place==="gallery")guide.topics(panel);
    if(state.related)for(const term of response.terms||[])extra.append(button(term,()=>go({related:state.related,from:state.from,q:term})));
    if(!state.shelf&&state.q&&!state.key&&!state.related&&!workshop()&&!pins.some(p=>placeName(p)===placeName(state))){
      actions.append(button("Save place",()=>{pins.push({...state,page:0});lsSet(pinKey,pins);savedList();}));
    }
    if(extra.childElementCount){
      const options=el("details","land-options");
      options.append(el("summary","",folders?"Room views":"Explore"),extra);
      actions.append(options);
    }
    panel.append(actions);
    const {page=0,total=0,size=36,warnings=[],scanned}=response;
    const pages=el("form","land-actions");
    const jump=n=>go({...state,page:n},false,false,true);
    if(page>0)pages.append(button("Previous",()=>jump(page-1)));
    const empty=state.shelf==="models"&&!state.q?"No models yet. Request one to start your shelf.":"No matches";
    pages.append(el("small","",
      (total?page*size+1+"–"+Math.min(total,(page+1)*size)+" of "+total:empty)+
      (scanned?" · "+scanned+" images compared":"")));
    if((page+1)*size<total)pages.append(button("Next",()=>jump(page+1)));
    if(total>size){
      const field=el("input");field.type="number";field.min=1;field.max=Math.ceil(total/size);
      field.value=page+1;field.required=true;field.setAttribute("aria-label","Page number");
      const submit=button("Go");submit.type="submit";
      pages.append(el("span","","Page"),field,el("span","","of "+field.max),submit);
      pages.onsubmit=e=>{e.preventDefault();jump(field.valueAsNumber-1);};
    }else pages.onsubmit=e=>e.preventDefault();
    panel.append(pages);
    if(warnings.length)panel.append(el("p","",warnings.join(" ")));
    if(!scene)panel.append(el("p","","3D unavailable. Browse in list or tile view."));
    for(const item of entries) {
      const s=spots.find(s=>!s.sheet&&s.queue.includes(item))||spots.find(s=>s.queue.includes(item));
      const row=el("div","land-result");
      const b=button("",()=>detail(item,s,()=>list()),"land-row");
      rightClick(b,item,s);
      if(item.thumb) {
        const img=el("img");img.src=item.thumb;img.alt="";img.onerror=()=>img.remove();b.append(img);
      }
      const info=el("span","",item.title);
      if(!item.thumb&&item.match)info.append(el("small","land-snippet",item.match));
      if(item.reason)info.append(el("small","land-snippet",item.reason+" · "+item.lane));
      b.append(info);
      if(!item.destination)b.append(el("small","",kindName(item)));
      row.append(b);
      if(item.destination){
        const arrow=el("span","land-arrow","›");
        arrow.setAttribute("aria-hidden","true");b.append(arrow);
      }
      if(s&&!item.destination)row.append(button("Visit "+(s.place==="workshop"?s.name:byId[s.place].name),()=>reveal(s,item)));
      panel.append(row);
    }
  }
  function gallery(group,paged=false,restore=0,columns=0,returnTo) {
    sheet(group.name+" · "+group.queue.length+" posts");
    const header=panel.firstChild,controls=el("div","land-grid-controls"),grid=el("div","land-grid");
    if(returnTo)header.prepend(button("Back",returnTo));
    const out=button("−",()=>resize(1)),into=button("+",()=>resize(-1));
    out.setAttribute("aria-label","Smaller tiles");into.setAttribute("aria-label","Bigger tiles");
    const label=el("small");
    const natural=()=>Math.min(group.queue.length,5,Math.max(2,Math.round(panel.clientWidth/325)));
    let count=columns||natural();
    function resize(delta){
      count=Math.max(1,Math.min(8,group.queue.length,count+delta));
      grid.style.setProperty("--columns",count);
      label.textContent=count+" across";
      out.disabled=count===Math.min(8,group.queue.length);into.disabled=count===1;
    }
    controls.append(out,label,into);
    if(group.show&&group.sheet&&group.queue.length>12){
      for(let n=0;n<group.queue.length;n+=12){
        const item=group.queue[n];
        const btn=button((n+1)+"–"+Math.min(n+12,group.queue.length),()=>reveal(group,item));
        btn.title="Show these posts on the room display";
        controls.append(btn);
      }
    }
    if((paged||group.sheet&&group.pager?.local)&&response.total>response.size){
      const change=async step=>{
        const next={...state,page:response.page+step},expected=token+1;
        if(!await go(next,false,true))return;
        if(token===expected&&entries.length){
          const nextGroup=group.sheet&&group.queue.length?group:{name:placeName(state),queue:entries};
          gallery(nextGroup,true,0,count,returnTo);
        }
      };
      if(response.page>0)controls.append(button("Previous",()=>change(-1)));
      if((response.page+1)*response.size<response.total)controls.append(button("Next",()=>change(1)));
    }
    header.insertBefore(controls,header.lastChild);
    panel.append(grid);resize(0);
    for(const [j,item] of group.queue.entries()){
      const spot=group.show||group.object?group:spots.find(s=>!s.sheet&&s.queue.includes(item))||group;
      const tile=button("",()=>{
        const scroll=panel.scrollTop;
        detail(item,spot,()=>gallery(group,paged,scroll,count,returnTo));
      },"land-tile");
      rightClick(tile,item,spot);
      const type=el("small","",String(j+1).padStart(2,"0")+"  /  "+item.byline);
      if(item.thumb){
        const img=el("img");img.alt="";img.loading="lazy";img.decoding="async";
        img.onerror=()=>{if(img.getAttribute("src")!==item.thumb)img.src=item.thumb;else img.remove();};
        img.src=item.images[0]?asset(item.images[0].path):item.kind==="photo"?media(item):item.thumb;
        tile.append(img);
      }else{
        tile.classList.add("paper");
        tile.append(el("span","land-quote",item.match||item.blurb||item.title));
      }
      tile.append(type,el("strong","",item.title));
      grid.append(tile);
    }
    panel.scrollTop=restore;
    let distance=0;
    grid.addEventListener("touchmove",e=>{
      if(e.touches.length!==2)return;
      e.preventDefault();
      const [a,b]=e.touches,d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
      if(!distance)distance=d;
      if(Math.abs(distance-d)>32){resize(Math.sign(distance-d));distance=d;}
    },{passive:false});
    grid.ontouchend=()=>distance=0;
    grid.onwheel=e=>{
      if(!e.ctrlKey&&!e.metaKey)return;
      e.preventDefault();resize(Math.sign(e.deltaY));
    };
  }
  function order(item,spot){
    if(item.kind==="artifact")return models.show(item.artifact);
    const frame=item===spot?.item?item.stills?.[spot.frame]?.index||0:0;
    models.request(item,item.thumb?item.images?.[frame]?.path||"":"");
  }
  function rightClick(node,item,spot){
    if(!item.destination)node.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();order(item,spot);};
  }
  function detail(item,spot,back) {
    if(item.kind==="artifact")return models.show(item.artifact);
    if(item.destination){
      const fromRoom=panel.hidden;
      go({place:state.place,title:item.title,...item.destination},true,fromRoom,!fromRoom);
      return;
    }
    if(spot)spot.visited=true;
    const st=study(item);
    const query=workshop()?"":state.q;
    sheet(kindName(item)+" · "+item.origin);
    const parent=spot?.board||spot;
    const returnTo=back||(parent?.queue?.length>1?()=>gallery(parent):null);
    if(returnTo)panel.firstChild.prepend(button("‹ Back",returnTo));
    const main=el("div","land-detail"),side=el("div","land-evidence");
    panel.append(el("h2","",item.title),main);
    if(st && scene) {
      const box=el("div","land-model"), cv=el("canvas"),slider=el("input");
      slider.type="range";slider.min=0;slider.max=100;slider.value=45;
      slider.setAttribute("aria-label","Separate model parts");
      box.append(el("strong","",st[1]+" · 3D study"),cv,slider,
        el("small","","Assembled · Drag to rotate · Separated"),el("p","",st[2]));
      main.append(box);
      try { cleanup=inspect(cv,st,slider); }
      catch { box.replaceChildren(el("p","","3D model unavailable.")); }
    }
    if(!st&&scene&&spot){
      const object=spot.object;
      if(object){
        const b=button("Examine "+object.name.replace(/_\d+$/,"").replaceAll("_"," "),()=>{
          const box=el("div","land-model"),cv=el("canvas");
          box.append(cv,el("small","","Object from the room · Drag to turn"));
          main.prepend(box);b.remove();
          try{cleanup=examine(cv,object);}catch{box.remove();}
        });
        side.append(b);
      }
    }
    main.append(side);
    const actions=el("div","land-actions");
    let selectedFrame="";
    if(item.artifact)actions.append(button("Model · "+item.artifact.name,()=>models.show(item.artifact)));
    actions.append(button("Request a model",()=>models.request(item,selectedFrame)));
    if(item.key)actions.append(button("Bring to studio",()=>studio.bring({key:item.key,frame:selectedFrame,annotation:"",term:item.reason||"",place:item.sourcePlace||item.address||"",text_only:!item.thumb}),"land-primary"));
    if(item.reason)side.append(el("small","",byId[item.sourcePlace||item.address]?.name+" · "+item.reason+" · "+item.lane));
    if(mediaKind(item)&&item.kind==="video"&&!item.thumb){
      actions.append(button("Watch full video",()=>{
        const video=el("video");video.controls=true;video.playsInline=true;video.src=media(item);
        side.prepend(video);video.play().catch(()=>{});
      }));
    }
    if(spot?.show&&spot.queue.length>1){
      const group=spot.queue;
      const next=group[(group.indexOf(item)+1)%group.length];
      actions.append(button("Next at "+spot.name,()=>{
        spot.show(next);scene.show();detail(next,spot,back);
      }));
    }
    if(item.person)actions.append(link("Open in People","/#person/"+encodeURIComponent(item.person)));
    if(item.asset){
      const url=asset(item.asset);
      actions.append(link("Open file",url));
      if(item.thumb||/\.(mp4|mov|webm|m4a|mp3|wav|ogg)$/i.test(item.asset)){
        const preview=el(item.thumb?"img":/\.(mp4|mov|webm)$/i.test(item.asset)?"video":"audio");
        preview.controls=true;preview.src=url;preview.alt=item.title;
        preview.onerror=()=>preview.replaceWith(el("p","","Preview unavailable. Use Open file."));
        side.append(preview);
      }
    }
    if(item.kind==="audio"){
      const audio=el("audio");audio.controls=true;audio.src=media(item);
      audio.onerror=()=>audio.replaceWith(el("p","","Audio unavailable."));
      side.append(audio);
    }
    if(item.message!=null||item.plan){
      const text=el("p","land-body","Loading…");side.append(text);
      const url=item.plan?"/api/plans/"+encodeURIComponent(item.plan):"/api/lands/message/"+item.message;
      api(url).then(d=>{text.textContent=(item.plan?d.markdown:d.text)||"Text unavailable.";})
        .catch(()=>{text.textContent="Source unavailable.";});
    }
    if(item.path)actions.append(button("Read note",async ()=>{
      if(document.fullscreenElement===root)await document.exitFullscreen();
      openNote(item.path,item.title,{term:query});
    }));
    if(item.url) actions.append(link(clip(item)?"Open full clip":"Open source",item.url));
    if(mediaKind(item)||["doc","audio"].includes(item.kind))actions.append(link("Open original",media(item)));
    if(item.purged)side.append(el("p","","The original may no longer be on this device."));
    if(item.key)actions.append(button("Find related",()=>go({near:item.key,from:item.title,kind:"all"})));
    if(item.visual) actions.append(button("Find visually similar",()=>go({near:"p:"+item.key.slice(2),from:item.title,kind:"all"})));
    panel.insertBefore(actions,main);
    const textFirst=item.match&&!item.thumb&&item.message==null;
    if(textFirst) side.append(el("small","",item.station==="desk"&&item.blurb===item.match?"Saved summary":"Indexed text"),el("p","",item.match));
    if(item.images.length && item.thumb) {
      let current=0;
      const frame=el("div","land-frame"),strip=el("div","land-actions");
      side.append(frame,strip);
      function select(i) {
        current=(i+item.images.length)%item.images.length;
        const im=item.images[current],img=el("img");
        selectedFrame=im.path;
        img.alt=im.label||im.caption||"Saved frame";img.src=asset(im.path);
        img.onerror=()=>img.replaceWith(el("p","","Frame unavailable."));
        const why=im.matched?"Caption match":item.visualMatch&&current===0?"Visual match":
          state.q&&!workshop()?"Saved frame · match in note":"Saved frame";
        frame.replaceChildren(el("small","",why),img,el("strong","",[im.at,im.label].filter(Boolean).join(" · ")),el("p","",im.caption));
        strip.replaceChildren();
        if(item.images.length>1) strip.append(button("Previous",()=>select(current-1)),el("small","",(current+1)+" / "+item.images.length),button("Next",()=>select(current+1)));
        if(im.link) strip.append(link("Watch from here",im.link));
        if(im.visual) strip.append(button("Find visually similar",()=>go({near:"i:"+im.path,from:item.title,kind:"all"})));
      }
      select(item===spot?.item?item.stills[spot.frame]?.index||0:0);
    } else if(mediaKind(item) && item.thumb) {
      const file=el(item.kind==="video"?"video":"img");
      file.src=media(item);file.controls=true;file.alt=item.title;file.playsInline=true;
      file.onerror=()=>file.replaceWith(el("p","","Preview unavailable. Try the original."));
      side.append(file);
    }
    if(item.message==null && item.match && !textFirst && !item.images[0]?.matched) side.append(el("small","",item.kind==="note"?"Indexed text":"Message or text in media"),el("p","",item.match));
    if(item.blurb && item.blurb!==item.match) side.append(el("p","",item.blurb));
    if(item.tags.length) {
      const tags=el("div","land-actions");
      for(const tag of item.tags) tags.append(button(tag,()=>go({q:tag,kind:"all"})));
      panel.append(tags);
    }
    guide.related(item);
  }
  function prepare(item,searching=true) {
    item.byline=kindName(item);
    const textOnly=item.textOnly||item.station==="desk"||["speech","message"].includes(item.lane)||(
      searching&&["note","video"].includes(item.kind)
      && !item.images?.[0]?.matched&&!item.visualMatch&&!["caption","ocr","collection"].includes(item.lane));
    item.thumb=textOnly?"":thumb(item);
    item.stills=[];
    if(item.thumb){
      if(mediaKind(item)||item.asset)item.stills.push({src:item.thumb});
      else item.images.forEach((im,index)=>{
        if(!searching||im.matched||(item.visualMatch&&!index))
          item.stills.push({src:asset(im.path,true),index});
      });
    }
    return item;
  }
  function render(d,silent,forceList) {
    response=d;
    state.page=d.page||0;
    entries=d.items||[];
    nextStop.hidden=true;
    for(const s of spots){s.pager=null;s.queue=[];s.visited=false;if(s.item)s.show(null);}
    const browse=(exploring()||!!state.shelf)&&!state.image;
    for(const item of entries){
      // Allow covers for browsing. A spoken or message match stays text.
      const cover=browse&&(workshop()||!item.lane||["tag","title","collection"].includes(item.lane));
      prepare(item,!cover);
      const id=workshop()?"workshop":state.place||item.address||(mediaKind(item)?"archives":"gallery");
      item.sourcePlace=item.address;item.address=id;
      if(!scene)continue;
      const s=spots.find(s=>s.id===counter(item,id));
      if(s&&!s.sheet)s.queue.push(item);
    }
    for(const s of spots)if(s.sheet){
      // Preserve the order on each contact sheet while a save is open.
      s.queue=entries.filter(i=>i.address===s.place);
      s.pager=s.place==="studio"?null:{title:placeName(state),back:history.length>0,page:d.page||0,total:d.total||0,size:d.size||36,
        local:exploring()||!!state.shelf,models:state.shelf==="models"};
    }
    const homeSpot=item=>spots.find(s=>!s.sheet&&s.queue.includes(item))||spots.find(s=>s.queue.includes(item));
    // Build one walk through the best result at each occupied station.
    // Alternate subjects across buildings before repeating an address.
    const used=new Set(),buildings=new Map();
    for(const item of entries){
      const spot=homeSpot(item);
      if(!spot||used.has(spot))continue;
      used.add(spot);
      if(!buildings.has(spot.place))buildings.set(spot.place,[]);
      buildings.get(spot.place).push({spot,item});
    }
    tour=[];
    for(let pass=0;pass<used.size;pass++){
      for(const choices of buildings.values())if(choices[pass])tour.push(choices[pass]);
    }
    for(const s of spots)if(s.queue.length)s.show(s.queue[0]);
    scene?.highlight(exploring()?[]:entries.map(i=>i.address));
    scene?.show();
    results.title=placeName(state)+" · "+(d.total||0);
    message.textContent="";
    if(!entries.length&&state.shelf!=="models"){
      message.textContent=d.warnings?.join(" ")||(workshop()?"No indexed carpentry yet. Try Search.":"No matches. Try a different search.");
    }
    if(overlay.hidden&&panel.hidden&&bar.hidden&&(!scene||forceList||(!entries.length&&d.total)||(!workshop()&&!silent)))list();
  }
  async function go(next,push=true,silent=false,forceList=false) {
    lower();
    if(!panel.hidden)close();
    if(!bar.hidden)toggleSearch(false);
    const request={q:"",kind:"all",page:0,near:"",...next};
    pending=request;
    const id=++token;
    controller?.abort();controller=new AbortController();
    const {signal}=controller;
    results.disabled=true;
    message.textContent=request.near==="workshop"?"Finding workshop saves…":request.near?"Comparing indexed material…":"Searching your library…";
    let loaded=false;
    try {
      const read=()=>loadPage(request,{api,guide,models,signal});
      const data=await read().catch(error=>{
        if(signal.aborted||!String(error).includes("no CPU slot"))throw error;
        message.textContent="Library busy. Retrying…";
        return read();
      });
      if(signal.aborted)return;
      if(!request.limited&&request.shelf!=="models"&&data.items?.some(item=>!item.destination)){
        try{await models.place(data.items);}
        catch(error){
          const warning=missingRoute(error)?"Restart Vira to include custom models.":"Custom models unavailable.";
          data.warnings=[...data.warnings||[],warning];
        }
      }
      if(signal.aborted)return;
      if(next===history.at(-1))history.pop();
      else if(push&&Object.keys(state).length&&!state.limited)history.push(state);
      delete request.findModel;
      state=request;
      if(bar.hidden){
        filter.value=state.kind;input.value=workshop()?"":state.q;
        mode.value=["visual","meaning","ideas"].includes(state.near)?state.near:exploring()?"ideas":"";
        searchHint();
      }
      loaded=true;
      render(data,silent,forceList);
      return true;
    } catch(error) {
      if(signal.aborted)return;
      message.replaceChildren(el("span","",loaded?"Loaded the results but could not display them.":loadError(error,request)),
        button("Retry",()=>go(next,push,silent,forceList)));
      if(request.shelf&&request.shelf!=="library")message.append(button("Library",library));
      message.append(button("Dismiss",()=>{message.replaceChildren();focus();}));
      console.warn("Lands search failed",error);
    } finally {
      if(id===token){pending=null;results.disabled=!Object.keys(state).length;}
    }
  }
  function search() {
    const q=input.value.trim(),kind=filter.value;
    if(mode.value&&mode.value!=="ideas"&&!q){
      input.setCustomValidity("Enter a search description.");input.reportValidity();return;
    }
    go(!q&&kind==="all"?{place:"gallery"}:{q,kind,near:q?mode.value:""});
  }
  bar.onsubmit=e=>{e.preventDefault();search();};
  function searchHint(){
    input.setCustomValidity("");
    input.placeholder=mode.value==="visual"?"Describe a picture":mode.value==="meaning"?"Describe an idea":"Search your library";
  }
  input.oninput=()=>input.setCustomValidity("");
  mode.onchange=searchHint;
  root.addEventListener("keydown",e=>{
    if(!overlay.hidden){
      e.stopPropagation();
      if(e.key==="Escape"){e.preventDefault();lower();}
      return;
    }
    if(panel.hidden&&bar.hidden&&current&&["PageUp","PageDown"].includes(e.key)){
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)turn(boardFor(current),e.key==="PageDown"?1:-1);
    }else if(e.key==="Escape"){
      e.stopPropagation();
      if(!panel.hidden)close();
      else if(!bar.hidden)toggleSearch(false);
      else if(message.childElementCount)message.replaceChildren();
    }else if(e.key==="/"&&!e.target.closest("input,textarea,select")){
      e.preventDefault();e.stopPropagation();close();toggleSearch(true);
    }
  });
  // Direct entry survives a desktop/mobile layout reload. A normal search
  // stays private and never writes the owner's query to browser history.
  function destination() {
    const match=location.hash.match(/^#lands\/walk\/([^/]+)$/i);
    if(match) {
      try {
        const q=decodeURIComponent(match[1]).trim();
        if(q && q.length<=input.maxLength) return q==="carpentry"?home:{q};
      } catch { /* malformed fragment opens the street */ }
    }
    return home;
  }
  window.addEventListener("hashchange",()=>{
    if(/^#lands(?:\/|$)/i.test(location.hash)) go(destination(),false);
  });
  const first=destination();
  const resume=scene&&!location.hash&&lsGet("vira-city-location",null);
  const lastPlace=resume&&scene.restore(resume);
  go(lastPlace&&lastPlace!=="studio"?guide.selection(lastPlace):first,false,!!lastPlace);
  if(lastPlace==="studio")studio.visit();
  if(scene){
    const remember=()=>{
      const pose=scene.pose();
      if(pose)lsSet("vira-city-location",pose);
    };
    window.addEventListener("pagehide",remember);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)remember();});
  }
}
