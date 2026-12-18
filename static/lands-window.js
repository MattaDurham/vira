/* The same Lands view without the desktop's other windows or layout reload. */
import {load} from "./lands.js";

const root=document.querySelector("#lands-stage");
const note=document.querySelector("dialog");
const body=note.querySelector("article");

async function api(url,options) {
  const response=await fetch(url,options);
  if(!response.ok)throw new Error((await response.text()).slice(0,300));
  return response.json();
}
let request;
note.onclose=()=>{
  request?.abort();
  body.replaceChildren();
};
async function openNote(path,title) {
  request?.abort();
  request=new AbortController();
  const {signal}=request;
  note.querySelector("h2").textContent=title;
  body.textContent="Loading note…";
  note.showModal();
  note.scrollTop=0;
  try {
    const data=await api("/api/vault/note?path="+encodeURIComponent(path),{signal});
    if(!signal.aborted)body.textContent=data.text||"This note is empty.";
  } catch {
    if(!signal.aborted)body.textContent="Note unavailable.";
  }
}

load(root,{
  api,openNote,
  lsGet(key,fallback){
    try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
  },
  lsSet(key,value){localStorage.setItem(key,JSON.stringify(value));}
});
root.querySelector("canvas")?.focus({preventScroll:true});
