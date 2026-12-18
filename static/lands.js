/* World > Lands. Library paths stay local, originals open only on request. */
import {createScene, inspect, examine} from "./lands-scene.js";
import {study} from "./lands-models.js";

import {counter} from "./lands-exhibits.js";
import {byId} from "./lands-map.js";
import {cityGuide,json} from "./lands-city.js";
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
const sources={all:"All",note:"Vault",photo:"Photos",video:"Videos",link:"Links"};
const asset=(path,small=false)=>"/api/vault/"+(small?"thumb":"asset")+"?path="+encodeURIComponent(path);
const media=(item,small=false)=>"/api/media/"+(small?"thumb/":"file/")+encodeURIComponent(item.id);
const mediaKind=item=>["video","photo"].includes(item.kind);
const clip=item=>item.url && /(?:instagram\.com|youtube\.com|youtu\.be)\//i.test(item.url);
const kindName=item=>clip(item)?(/instagram/i.test(item.url)?"Instagram":"YouTube"):sources[item.kind];
function thumb(item) {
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
      go({image:c.toDataURL("image/jpeg",.91),kind:filter.value==="link"?"all":filter.value});
    } catch {message.textContent="Choose a JPEG, PNG or WebP picture.";}
  };
  bar.append(input,filter,mode,submit,button("Use photo",()=>photo.click()),photo);
  const nav=el("div","land-tools"),panel=el("div","land-panel");
  const message=el("div","land-message");message.setAttribute("role","status");
  const prompt=el("div","land-prompt"),inspectButton=button(""),demo=button(""),another=button("Next save");
  const playLocal=button("Play here"),allPosts=button(""),approach=button("Walk closer");
  prompt.append(inspectButton,allPosts,approach,demo,another,playLocal);
  const help=el("div","land-help","WASD to walk   ·   Drag to look   ·   Scroll to zoom   ·   Click a post");
  prompt.hidden=panel.hidden=true;
  const pinKey="vira-lands-destinations";
  let pins=lsGet(pinKey,[]),state={},history=[],entries=[],scene,cleanup,token=0,controller;
  let response={},spots=[],current=null,guide,studio,tour=[];
  const exploring=()=>workshop()||!!(state.place&&!state.key&&!state.q&&!state.related);
  const openStudio=()=>studio.open();
  function arrive(id){
    current=id;
    if(!id||!exploring())return;
    if(id==="studio"){studio.visit();return;}
    if(id!==(workshop()?"workshop":state.place))go(guide.selection(id),false,true);
  }
  if(!Array.isArray(pins)) pins=[];
  const home={q:"carpentry",near:"workshop"};
  const workshop=()=>state.near==="workshop";
  const focus=()=>canvas.focus({preventScroll:true});
  function toggleSearch(show){
    bar.hidden=!show;nav.hidden=show;
    if(show){input.focus();input.select();}else focus();
  }
  const sound=button("Sound off",()=>{
    sound.textContent=scene.sound()?"Sound on":"Sound off";focus();
  });
  const enter=button("Enter shop",()=>{close();scene.visit();});
  const shuffle=button("Surprise me",()=>surprise());
  const nextStop=button("Next stop");
  nextStop.hidden=true;
  const find=button("Search  /",()=>toggleSearch(true));
  const reset=button("",()=>go(home));
  reset.hidden=true;
  const index=button("Index",list);
  const tiles=button("Tiles",()=>gallery({name:placeName(state),queue:entries},true));
  tiles.hidden=true;
  const full=button("⛶",async ()=>{
    if(document.fullscreenElement===root)await document.exitFullscreen();
    else await root.requestFullscreen();
    focus();
  });
  full.title="Toggle fullscreen";full.setAttribute("aria-label",full.title);
  full.hidden=!document.fullscreenEnabled;
  const map=button("Map",()=>guide.map()),projects=button("Studio",openStudio);
  nav.append(find,reset,map,index,tiles,projects,nextStop,shuffle,sound,full);bar.append(button("Close",()=>toggleSearch(false)));
  hud.append(nav,bar);
  root.replaceChildren(canvas,hud,prompt,message,help,panel);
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
    },arrive,()=>guide.lifts());
    spots=scene.stations;
  } catch(e) {
    canvas.hidden=shuffle.hidden=sound.hidden=true;
    console.warn("World renderer unavailable",e);
  }
  const context={api,el,button,panel,sheet,close,go,scene,openStudio,
    getState:()=>({state,current,entries,explore:exploring()}),detail,prepare,
    dispose:fn=>cleanup=fn};
  guide=cityGuide(context);studio=studios(context);
  const dismiss=()=>{help.hidden=true;};
  canvas.addEventListener("pointerdown",dismiss);
  canvas.addEventListener("keydown",dismiss);
  function close() {
    cleanup?.();cleanup=null;panel.hidden=true;panel.replaceChildren();scene?.pause(false);focus();
  }
  function sheet(name) {
    close();toggleSearch(false);scene?.pause(true);dismiss();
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
  function list() {
    sheet(placeName(state));
    const actions=el("div","land-actions");
    if(entries.length)actions.append(button("View tiles",()=>tiles.click()));
    if(scene&&entries.length)actions.append(button("Surprise me",surprise));
    if(tour.length>1)actions.append(button("Walk "+tour.length+" stops",()=>visitStop(0),"land-primary"));
    if(exploring()&&response.total>response.size){
      actions.append(button("Rediscover",()=>{
        const page=(response.page+1+Math.floor(Math.random()*(Math.ceil(response.total/response.size)-1)))%Math.ceil(response.total/response.size);
        go({...state,page},true,!panel.hidden&&current===state.place);
      }));
    }
    if(history.length)actions.append(button("Back",()=>go(history.pop(),false)));
    if(!workshop())actions.append(button("Workshop",()=>go(home)));
    else actions.append(button("All carpentry",()=>go({q:"carpentry"})));
    if(scene)actions.append(workshop()?enter:button("Map",()=>guide.map()),button("Street",()=>{close();scene.reset();}),
      button("Fly over city",()=>{close();scene.fly();}));
    if(workshop())actions.append(button("Workshop collection",()=>go({place:"workshop"})));
    if(state.place==="archives"){
      const year=el("input");year.type="number";year.placeholder="Year";year.min=1;year.max=9999;
      year.setAttribute("aria-label","Year");year.value=state.year||"";
      actions.append(year,button("Show year",()=>go({place:"archives",year:year.value})));
    }
    if(state.place==="gallery")guide.topics(panel);
    if(state.related)for(const term of response.terms||[])actions.append(button(term,()=>go({related:state.related,from:state.from,q:term})));
    if(!document.body.classList.contains("lands-window"))
      actions.append(link("Open in own window","/lands.html"));
    actions.append(button("Saved places",savedList));
    if(state.q&&!state.key&&!state.related&&!workshop()&&!pins.some(p=>placeName(p)===placeName(state))){
      actions.append(button("Save place",()=>{pins.push({...state,page:0});lsSet(pinKey,pins);savedList();}));
    }
    panel.append(actions);
    const {page=0,total=0,size=36,warnings=[],scanned}=response;
    const pages=el("div","land-actions");
    if(page>0)pages.append(button("Previous",()=>go({...state,page:page-1},false)));
    pages.append(el("small","",workshop()?entries.length+" workshop saves":
      (total?page*size+1+"–"+Math.min(total,(page+1)*size)+" of "+total:"No matches")+
      (scanned?" · "+scanned+" images compared":"")));
    if((page+1)*size<total)pages.append(button("Next",()=>go({...state,page:page+1},false)));
    panel.append(pages);
    if(warnings.length)panel.append(el("p","",warnings.join(" ")));
    if(!scene)panel.append(el("p","","3D unavailable. Open a result here to explore."));
    for(const item of entries) {
      const s=spots.find(s=>!s.sheet&&s.queue.includes(item))||spots.find(s=>s.queue.includes(item));
      const row=el("div","land-result");
      const b=button("",()=>detail(item,s),"land-row");
      if(item.thumb) {
        const img=el("img");img.src=item.thumb;img.alt="";img.onerror=()=>img.remove();b.append(img);
      }
      const info=el("span","",item.title);
      if(!item.thumb&&item.match)info.append(el("small","land-snippet",item.match));
      if(item.reason)info.append(el("small","land-snippet",item.reason+" · "+item.lane));
      b.append(info,el("small","",kindName(item)));
      row.append(b);
      if(s)row.append(button("Visit "+(s.place==="workshop"?s.name:byId[s.place].name),()=>reveal(s,item)));
      panel.append(row);
    }
  }
  function gallery(group,paged=false,restore=0,columns=0) {
    sheet(group.name+" · "+group.queue.length+" posts");
    const header=panel.firstChild,controls=el("div","land-grid-controls"),grid=el("div","land-grid");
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
    if(paged&&response.total>response.size){
      const change=async step=>{
        const next={...state,page:response.page+step},expected=token+1;
        await go(next,false,true);
        if(token===expected&&entries.length)gallery({name:placeName(state),queue:entries},true,0,count);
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
        detail(item,spot,()=>gallery(group,paged,scroll,count));
      },"land-tile");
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
  function detail(item,spot,back) {
    if(spot)spot.visited=true;
    const st=study(item);
    const query=workshop()?"":state.q;
    sheet(kindName(item)+" · "+item.origin);
    const parent=spot?.board||spot;
    const returnTo=back||(parent?.queue?.length>1?()=>gallery(parent):null);
    if(returnTo)panel.firstChild.prepend(button("‹ Tiles",returnTo));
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
    actions.append(button("Bring to studio",()=>studio.bring({key:item.key,frame:selectedFrame,annotation:"",term:item.reason||"",place:item.address||"",text_only:!item.thumb}),"land-primary"));
    if(item.reason)side.append(el("small","",byId[item.address]?.name+" · "+item.reason+" · "+item.lane));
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
    if(item.path)actions.append(button("Read note",async ()=>{
      if(document.fullscreenElement===root)await document.exitFullscreen();
      openNote(item.path,item.title,{term:query});
    }));
    if(item.url) actions.append(link(clip(item)?"Open full clip":"Open source",item.url));
    if(mediaKind(item)) actions.append(link("Open original",media(item)));
    actions.append(button("Find related",()=>go({near:item.key,from:item.title,kind:"all"})));
    if(item.visual) actions.append(button("Find visually similar",()=>go({near:"p:"+item.key.slice(2),from:item.title,kind:"all"})));
    panel.insertBefore(actions,main);
    const textFirst=item.match && !item.thumb;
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
    if(item.match && !textFirst && !item.images[0]?.matched) side.append(el("small","",item.kind==="note"?"Indexed text":"Message or text in media"),el("p","",item.match));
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
      if(mediaKind(item))item.stills.push({src:item.thumb});
      else item.images.forEach((im,index)=>{
        if(!searching||im.matched||(item.visualMatch&&!index))
          item.stills.push({src:asset(im.path,true),index});
      });
    }
    return item;
  }
  function render(d,silent,forceList) {
    response=d;
    entries=d.items||[];
    tiles.hidden=!entries.length;
    const browse=exploring()&&!state.image;
    for(const item of entries){
      // Allow covers for browsing. A spoken or message match stays text.
      const cover=browse&&(workshop()||!item.lane||["tag","title","collection"].includes(item.lane));
      prepare(item,!cover);
      const id=workshop()?"workshop":state.place||item.address||(mediaKind(item)?"archives":"gallery");
      item.address=id;
      if(!scene)continue;
      const s=spots.find(s=>s.id===counter(item,id));
      if(s&&!s.sheet)s.queue.push(item);
    }
    for(const s of spots)if(s.sheet){
      // Preserve the order on each contact sheet while a save is open.
      s.queue=entries.filter(i=>i.address===s.place).sort((a,b)=>Number(!!b.thumb)-Number(!!a.thumb));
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
    shuffle.hidden=!scene||!entries.length;
    find.textContent="Search  /";
    find.onclick=()=>toggleSearch(true);
    reset.hidden=exploring();reset.textContent=placeName(state)+"  ×";
    index.textContent=workshop()?"Index":exploring()?placeName(state):"Results · "+(d.total||0);
    message.textContent="";
    if(!entries.length){
      message.textContent=d.warnings?.join(" ")||(workshop()?"No indexed carpentry yet. Try Search.":"No matches. Try a different search.");
    }
    if(!scene||forceList||(!workshop()&&!silent&&panel.hidden))list();
  }
  async function go(next,push=true,silent=false,forceList=false) {
    if(!panel.hidden)close();
    if(!bar.hidden)toggleSearch(false);
    if(push&&Object.keys(state).length){
      history.push(state);
      if(history.length>20)history.shift();
    }
    state={q:"",kind:"all",page:0,near:"",...next};
    filter.value=state.kind;input.value=workshop()?"":state.q;
    find.textContent="Search  /";find.onclick=()=>toggleSearch(true);
    reset.hidden=shuffle.hidden=nextStop.hidden=tiles.hidden=true;tour=[];
    entries=[];response={};
    for(const s of spots){s.queue=[];s.visited=false;if(s.item)s.show(null);}
    scene?.highlight([]);
    scene?.show();
    mode.value=["visual","meaning","ideas"].includes(state.near)?state.near:exploring()?"ideas":"";
    const id=++token;
    controller?.abort();controller=new AbortController();
    message.textContent=workshop()?"Finding workshop saves…":state.near?"Comparing indexed material…":"Searching your library…";
    const {q,kind,page,near}=state;
    const params=new URLSearchParams({q,kind,page,near,overview:false});
    try {
      // A restored desktop can be loading thousands of thumbnails at once.
      const options={signal:controller.signal,priority:"high"};
      const loadPage=async()=>{
        if(next.image)return api("/api/lands/picture",{...options,...json({image:next.image,kind,page})});
        if(state.place||state.related||near==="ideas"){
          const graph=new URLSearchParams({kind,page,q});
          for(const k of ["key","year","label","place","related"]){
            if(k==="place"&&(state.place==="gallery"||byId[state.place]?.collection))continue;
            if(state[k])graph.set(k,state[k]);
          }
          if(byId[state.place]?.collection&&!state.label){
            await guide.update();
            if(id!==token)return;
            const label=byId[state.place].label;
            if(!label)return {items:[],total:0,warnings:["This address is waiting for a recurring tag."]};
            graph.set("label",label);state.label=label;
          }
          if(state.place==="gallery"&&!state.label&&!q)return api("/api/lands?"+params,options);
          const result=await api("/api/lands/discover?"+graph,options);
          if(near!=="ideas"||result.total||id!==token)return result;
          params.set("near","");
          const words=await api("/api/lands?"+params,options);
          if(words.total||id!==token)return words;
          params.set("near","meaning");
        }
        return api("/api/lands?"+params,options);
      };
      const data=await loadPage().catch(error=>{
        if(id!==token || !String(error).includes("no CPU slot")) throw error;
        message.textContent="Library busy. Retrying…";
        return loadPage();
      });
      if(id===token)render(data,silent,forceList);
    } catch(e) {
      if(id!==token) return;
      message.replaceChildren(document.createTextNode("Could not load this search. "),button("Retry",()=>go(state,false)));
      console.warn("Lands search failed",e);
    }
  }
  function search() {
    const q=input.value.trim(),kind=filter.value;
    if(mode.value&&mode.value!=="ideas"&&!q) {input.focus();message.textContent="Enter a search description.";return;}
    go(!q&&kind==="all"?home:{q,kind,near:q?mode.value:""});
  }
  bar.onsubmit=e=>{e.preventDefault();search();};
  filter.onchange=()=>search();
  mode.onchange=()=>{
    message.textContent="";
    input.placeholder=mode.value==="visual"?"Describe a picture":mode.value==="meaning"?"Describe an idea":"Search your library";
    if(input.value.trim()) search();else input.focus();
  };
  input.onsearch=()=>{if(!input.value) {mode.value="";search();}};
  root.addEventListener("keydown",e=>{
    if(e.key==="Escape"){
      e.stopPropagation();
      if(!panel.hidden)close();
      else if(!bar.hidden)toggleSearch(false);
      else if(!workshop())go(home);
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
