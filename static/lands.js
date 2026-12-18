/* World > Lands. Library paths stay local, originals open only on request. */
import {createScene, inspect} from "./lands-scene.js";
import {study} from "./lands-models.js";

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
const count=n=>n.toLocaleString();
const mediaKind=item=>["video","photo"].includes(item.kind);
const clip=item=>item.url && /(?:instagram\.com|youtube\.com|youtu\.be)\//i.test(item.url);
const kindName=item=>clip(item)?(/instagram/i.test(item.url)?"Instagram":"YouTube"):sources[item.kind];
const title=item=>item.title.replace(/\s+/g," ").trim();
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
  const labels=el("div","land-labels"), hud=el("div","land-hud"), bar=el("form","land-search");
  const input=el("input");input.type="search";input.placeholder="Search your library";input.maxLength=160;
  input.setAttribute("aria-label","Search notes, captions, messages and pictures");
  const filter=el("select");filter.setAttribute("aria-label","Collection");
  filter.title="Vault includes saved clips. Photos and Videos are shared attachments.";
  for(const [k,v] of Object.entries(sources)) {
    const o=el("option","",v);o.value=k;filter.append(o);
  }
  const submit=button("Search",null,"land-primary");submit.type="submit";
  const mode=el("select");mode.setAttribute("aria-label","Search by");
  for(const [value,name] of [["","Words"],["meaning","Meaning"],["visual","Visual"]]) {
    const o=el("option","",name);o.value=value;mode.append(o);
  }
  bar.append(input,filter,mode,submit);
  const h=el("div","land-heading"),toolbar=el("div","land-tools"),nav=el("div","land-foot");
  const message=el("div","land-message");message.setAttribute("role","status");
  const panel=el("div","land-panel"),pad=el("div","land-pad");
  panel.hidden=pad.hidden=true;
  const map=button("Map",()=>go({home:true}));
  const back=button("Back",()=>go(history.pop()||{home:true},false));
  const index=button("Index",()=>list());
  const walk=button("Walk",()=>{scene?.reset(!walking);canvas.focus({preventScroll:true});},"land-primary");
  const saved=button("Saved",()=>savedList());
  toolbar.append(back,map,saved,index);hud.append(toolbar,bar);
  root.replaceChildren(canvas,labels,hud,h,nav,message,pad,panel);
  const pinKey="vira-lands-destinations";
  let pins=lsGet(pinKey,[]),state={},history=[],entries=[],scene,walking=false,cleanup,token=0,controller;
  if(!Array.isArray(pins)) pins=[];
  let unavailable=false;
  try {
    scene=createScene(canvas,pick,on=>{
      walking=on;walk.textContent=on?"Fly":"Walk";pad.hidden=!on;
    });
  } catch(e) {
    unavailable=true;
    canvas.hidden=true;
    console.warn("World renderer unavailable",e);
  }
  for(const [caption,k] of [["Turn left","arrowleft"],["Forward","w"],["Turn right","arrowright"],["Left","a"],["Back","s"],["Right","d"]]) {
    const b=button(caption);
    b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId);scene?.key(k,true);};
    b.onlostpointercapture=b.onpointercancel=()=>scene?.key(k,false);
    pad.append(b);
  }

  function close() {
    cleanup?.();cleanup=null;panel.hidden=true;panel.replaceChildren();scene?.pause(false);
  }
  function sheet(name) {
    close();scene?.pause(true);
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
    if(s.home) return "Your library";
    if(s.near && !["visual","meaning"].includes(s.near)) return (s.near.startsWith("i:")||s.near.startsWith("p:")?"Visually similar to ":"Related to ")+s.from;
    if(s.q==="carpentry" && !s.near && s.kind==="all") return "Carpentry Land";
    return (s.near==="visual"?"Visual · ":s.near==="meaning"?"Meaning · ":"")+(s.q||sources[s.kind])+(s.q&&s.kind!=="all"?" · "+sources[s.kind]:"");
  }
  function pick(entry) {
    if(entry.place) go(entry.place);
    else detail(entry);
  }
  function list() {
    sheet(placeName(state));
    for(const item of entries) {
      const b=button("",()=>pick(item),"land-row");
      if(item.thumb) {
        const img=el("img");img.src=item.thumb;img.alt="";img.onerror=()=>img.remove();b.append(img);
      }
      b.append(el("span","",item.title), el("small","",item.place?item.sub:kindName(item)));
      panel.append(b);
    }
  }
  function detail(item) {
    const st=study(item);
    const query=state.q;
    sheet(kindName(item)+" · "+item.origin);
    const main=el("div","land-detail"),side=el("div","land-evidence");
    panel.append(el("h2","",item.title),main);
    if(st && !unavailable) {
      const box=el("div","land-model"), cv=el("canvas"),slider=el("input");
      slider.type="range";slider.min=0;slider.max=100;slider.value=45;
      slider.setAttribute("aria-label","Separate model parts");
      box.append(el("strong","",st[1]+" · 3D study"),cv,slider,
        el("small","","Assembled · Drag to rotate · Separated"),el("p","",st[2]));
      main.append(box);
      try { cleanup=inspect(cv,st,slider); }
      catch { box.replaceChildren(el("p","","3D model unavailable.")); }
    }
    main.append(side);
    const actions=el("div","land-actions");
    if(item.path) actions.append(button("Read note",()=>openNote(item.path,item.title,{term:query})));
    if(item.url) actions.append(link(clip(item)?"Open full clip":"Open source",item.url));
    if(mediaKind(item)) actions.append(link("Open original",media(item)));
    actions.append(button("Find related",()=>go({near:item.key,from:item.title,kind:"all"})));
    if(item.visual) actions.append(button("Find visually similar",()=>go({near:"p:"+item.key.slice(2),from:item.title,kind:"all"})));
    panel.insertBefore(actions,main);
    const textFirst=item.match && !item.thumb;
    if(textFirst) side.append(el("small","","Indexed text"),el("p","",item.match));
    if(item.images.length && item.thumb) {
      let current=0;
      const frame=el("div","land-frame"),strip=el("div","land-actions");
      side.append(frame,strip);
      function select(i) {
        current=(i+item.images.length)%item.images.length;
        const im=item.images[current],img=el("img");
        img.alt=im.label||im.caption||"Saved frame";img.src=asset(im.path);
        img.onerror=()=>img.replaceWith(el("p","","Frame unavailable."));
        const why=im.matched?"Caption match":item.visualMatch&&current===0?"Visual match":
          state.q?"Saved frame · match in note":"Saved frame";
        frame.replaceChildren(el("small","",why),img,el("strong","",[im.at,im.label].filter(Boolean).join(" · ")),el("p","",im.caption));
        strip.replaceChildren();
        if(item.images.length>1) strip.append(button("Previous",()=>select(current-1)),el("small","",(current+1)+" / "+item.images.length),button("Next",()=>select(current+1)));
        if(im.link) strip.append(link("Watch from here",im.link));
        if(im.visual) strip.append(button("Find visually similar",()=>go({near:"i:"+im.path,from:item.title,kind:"all"})));
      }
      select(0);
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
  }
  function render(d) {
    const s=state;
    entries=s.home?["carpentry","note","photo","video","link"].filter(k=>d.counts[k]).map(k=>({
      title:k==="carpentry"?"Carpentry Land":sources[k],kind:k,
      place:k==="carpentry"?{q:"carpentry",kind:"all"}:{kind:k},
      sub:count(d.counts[k])+(k==="carpentry"?" matches":["photo","video"].includes(k)?" shared":" items")
    })):d.items;
    labels.replaceChildren();h.replaceChildren();nav.replaceChildren();
    for (const item of entries) {
      item.byline=kindName(item)||item.title;
      // A preview frame cannot establish what a speaker said.
      const textOnly=(s.q||s.near) && ["note","video"].includes(item.kind)
        && !item.images?.[0]?.matched && !item.visualMatch;
      item.thumb=textOnly?"":thumb(item);
      const b=button("",()=>pick(item),"land-pin");
      b.title=item.title;
      const frame=item.images?.[0]?.matched||item.visualMatch;
      const evidence=frame?(item.images[0]?.at||"Frame"):kindName(item);
      b.append(el("span","",title(item)),el("small","",item.sub||
        (study(item)?"3D · ":"")+evidence));
      item.label=b;labels.append(b);
    }
    scene?.show(entries,s.home);
    if(scene && s.walk && entries.length) {
      scene.reset(true);
      canvas.focus({preventScroll:true});
    }
    back.hidden=!history.length;map.hidden=!!s.home;walk.hidden=!!s.home||!scene;
    if(!s.home) {
      h.append(el("strong","",placeName(s)));
      const start=(d.page||0)*d.size+1;
      const extent=d.total?count(start)+"–"+count(Math.min(start+d.size-1,d.total))+" of "+count(d.total):"No matches";
      h.append(el("small","",extent+(d.scanned?" · "+count(d.scanned)+" images compared":s.near?" · nearest by text":"")));
      if(s.q && ["","visual","meaning"].includes(s.near)) {
        const pinned=()=>pins.some(p=>placeName(p)===placeName(s));
        const save=button(pinned()?"Saved":"Save place",()=>{
          if(!pinned()) {pins.push({...s,page:0});lsSet(pinKey,pins);}
          save.textContent="Saved";savedList();
        });h.append(save);
      }
      nav.append(walk);
      if(d.page>0) nav.append(button("Previous",()=>go({...s,page:d.page-1},false)));
      if((d.page+1)*d.size<d.total) nav.append(button("Next",()=>go({...s,page:d.page+1},false)));
    }
    if(scene) {
      nav.append(button("−",()=>scene.zoom(1.18)),button("+",()=>scene.zoom(.85)),button("Reset",()=>scene.reset()));
      nav.append(el("span","land-help",s.home?"Drag to turn · Choose a district":"WASD to walk · Drag to turn · Select a poster"));
    }
    const info=[...d.warnings];
    if(scene && entries.length && info.length) {
      const more=button("Coverage",()=>{sheet("Search coverage");panel.append(el("p","",info.join(" ")));});
      nav.append(more);
      message.replaceChildren();
      return;
    }
    if(unavailable) info.push("3D unavailable. Use Index to explore.");
    if(!entries.length&&!info.length) info.push(s.home?"Connect a vault or index media in Setup.":"No matches. Try fewer words or a different collection.");
    message.textContent=info.join(" ");
    if(unavailable&&entries.length) list();
  }
  async function go(next,push=true) {
    close();
    if(push&&Object.keys(state).length) history.push(state);
    state={q:"",kind:"all",page:0,near:"",...next};
    filter.value=state.kind;input.value=state.q;
    mode.value=["visual","meaning"].includes(state.near)?state.near:"";
    const id=++token;
    controller?.abort();controller=new AbortController();
    message.textContent=state.home?"Mapping your library…":state.near?"Comparing indexed material…":"Searching your library…";
    const {q,kind,page,near}=state;
    const params=new URLSearchParams({q,kind,page,near,overview:!!state.home});
    try {
      // A restored desktop can be loading thousands of thumbnails at once.
      const options={signal:controller.signal,priority:"high"};
      const loadPage=()=>api("/api/lands?"+params,options);
      const data=await loadPage().catch(error=>{
        if(id!==token || !String(error).includes("no CPU slot")) throw error;
        message.textContent="Library busy. Retrying…";
        return loadPage();
      });
      if(id===token) render(data);
    } catch(e) {
      if(id!==token) return;
      message.replaceChildren(document.createTextNode("Could not load this search. "),button("Retry",()=>go(state,false)));
      console.warn("Lands search failed",e);
    }
  }
  function search() {
    const q=input.value.trim(),kind=filter.value;
    if(mode.value&&!q) {input.focus();message.textContent="Enter a search description.";return;}
    go(!q&&kind==="all"?{home:true}:{q,kind,near:mode.value});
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
    if(e.key==="Escape") {
      e.stopPropagation();
      if(!panel.hidden) close();
      else if(walking) scene.reset();
      else if(!state.home) go({home:true});
    }
  });
  // Direct entry survives a desktop/mobile layout reload. A normal search
  // stays private and never writes the owner's query to browser history.
  function destination() {
    const match=location.hash.match(/^#lands\/walk\/([^/]+)$/i);
    if(match) {
      try {
        const q=decodeURIComponent(match[1]).trim();
        if(q && q.length<=input.maxLength) return {q,walk:true};
      } catch { /* malformed fragment opens the map */ }
    }
    return {home:true};
  }
  window.addEventListener("hashchange",()=>{
    if(/^#lands(?:\/|$)/i.test(location.hash)) go(destination(),false);
  });
  go(destination(),false);
}
