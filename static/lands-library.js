/* Fetch a Lands page before replacing the current room or its history. */
import {json} from "./lands-city.js";
import {byId} from "./lands-map.js";

// Both the standalone window and World throw the response body on failure.
// A missing route has FastAPI's default detail. A missing source has its own
// detail, and must never trigger a different search.
export function missingRoute(error){
  try{return JSON.parse(error.message).detail==="Not Found";}catch{return false;}
}

export function loadError(error,state){
  if(String(error).includes("no CPU slot"))return "Vira is busy. Try again in a moment.";
  if(missingRoute(error)&&state.shelf){
    return "Restart Vira to load "+(state.shelf==="models"?"My models":"this collection")+".";
  }
  if(state.shelf==="models")return "Could not load My models.";
  if(state.shelf)return "Could not open "+(state.title||"this collection")+". Check the source or index.";
  return "Could not load this search.";
}

export async function loadPage(state,{api,guide,models,signal}){
  const {q,kind,page,near,shelf,place}=state;
  const params=new URLSearchParams({q,kind,page,near,overview:false});
  const options={signal,priority:"high"};
  const indexed=()=>api("/api/lands?"+params,options);
  async function limitedLibrary(){
    const data=await indexed();
    return {...data,warnings:["Showing indexed saves only. Restart Vira to open the full Library.",...data.warnings||[]]};
  }
  if(shelf){
    if(shelf==="models")return models.page(q,page,state.findModel);
    if(shelf==="index")return state.limited?limitedLibrary():indexed();
    if(shelf==="tag")return api("/api/lands/discover?"+new URLSearchParams({label:state.label,page}),options);
    const args=new URLSearchParams({shelf,source:state.source||"",folder:state.folder||"",page,q});
    try{return await api("/api/lands/library?"+args,options);}
    catch(error){
      // Static files can update while the previous server is still running.
      // Only the unfiltered Library entrance can offer indexed saves instead.
      if(shelf!=="library"||q||page||!missingRoute(error))throw error;
      Object.assign(state,{shelf:"index",title:"Indexed notes and media",limited:true});
      return limitedLibrary();
    }
  }
  if(state.image)return api("/api/lands/picture",{...options,...json({image:state.image,kind,page})});
  if(place||state.related||near==="ideas"){
    const graph=new URLSearchParams({kind,page,q});
    for(const k of ["key","year","label","place","related"]){
      if(k==="place"&&(place==="gallery"||byId[place]?.collection))continue;
      if(state[k])graph.set(k,state[k]);
    }
    if(byId[place]?.collection&&!state.label){
      await guide.update();
      signal.throwIfAborted();
      const label=byId[place].label;
      if(!label)return {items:[],total:0,warnings:["This address is waiting for a recurring tag."]};
      graph.set("label",label);state.label=label;
    }
    if(place==="gallery"&&!state.label&&!q)return indexed();
    const result=await api("/api/lands/discover?"+graph,options);
    if(near!=="ideas"||result.total||signal.aborted)return result;
    params.set("near","");
    const words=await indexed();
    if(words.total||signal.aborted)return words;
    params.set("near","meaning");
  }
  return indexed();
}
