/* Bind a room to its own evidence. Model names come from the two local
   libraries. A decorative prop with no match must never open a nearby save. */
import {study} from "./lands-models.js";

const motifs = [
  ["handsaw_wood","Saw","saw|saws|sawing|handsaw|jigsaw|sawcut"],
  ["old_drill_press","Drill press","drill press|drilling|drill guide|drill bit"],
  ["vintage_hand_drill","Drill","drill|drills|drilling|pocket hole|boring"],
  ["hand_plane_no4","Hand plane","plane|planer|planing|smoothing|flattening"],
  ["bench_vice_01","Bench vise","vice|vise|clamping|clamp|clamps|workholding"],
  ["wooden_hammer_01","Mallet","mallet|hammer|chisel|chisels|hammering"],
  ["small_oil_can_01","Finishing oil","oil|oiling|lubrication|wood finish|wood finishing"],
  ["measuring_tape_01","Tape measure","measure|measuring|measurements|dimensions|cut list|layout"],
  ["metal_toolbox","Toolbox","tools|tool storage|toolbox|tool kit|tool wall|tool cart"],
  ["adjustable_wrench","Wrench","wrench|spanner|bolts|plumbing|nuts"],
  ["spray_paint_bottles","Spray paint","spray|painting|paint|lacquer|varnish"],
  ["portable_welding_cart","Welding cart","welding|welder|brazing|torch"],
  ["drawer_cabinet","Cabinet","cabinet|cabinetry|cabinets|drawers|drawer|concealed hinge|storage"],
  ["wooden_bookshelf_worn","Bookshelf","books|book|shelf|shelves|bookshelf|shelving|bookcase"],
  ["modern_arm_chair_01","Armchair","chair|chairs|seating|upholstery|armchair|sofa"],
  ["metal_stool_01","Stool","stool|stools"],
  ["modern_coffee_table_01","Table","table|tables|coffee table|tabletop|dining table"],
  ["metal_office_desk","Desk","desk|office|workspace|workstation"],
  ["desk_lamp_arm_01","Desk lamp","desk lamp|lamp|lighting|light diffusion|light fixture|led strip"],
  ["lantern_chandelier_01","Pendant","pendant|chandelier|ceiling light|fixtures|fixture"],
  ["classic_laptop","Computer","laptop|software|code|coding|javascript|python|ai|machine learning|llm|computer|chatgpt|automation|cad|sketchup|rendering|spreadsheet"],
  ["industrial_microscope","Microscope","microscope|microscopy|research|sensor|electronics|macro photography"],
  ["vintage_video_camera","Camera","camera|lens|cinematography|photography|aperture|cameras|shutter speed|portrait"],
  ["filmstrip_projector_8mm","Projector","film|film production|filmmaking|projector|cinema|movie|animation|video editing|footage"],
  ["standing_picture_frame_01","Print","photo|photograph|photographs|photo editing|photos|picture frame|portrait|prints"],
  ["boombox","Sound","music|sound|soundtrack|audio|speaker|speakers"],
  ["vintage_radio_transceiver","Radio","radio|wireless|radio frequency|broadcast|signal"],
  ["vintage_suitcase","Suitcase","packing|luggage|travel|flight|itinerary|vacation|hotel|tourism"],
  ["pot_enamel_01","Cooking pot","recipe|cooking|simmer|soup|sauce|pasta|braising"],
  ["electric_stove","Stove","stove|oven|baking|bake|roast|grilling|sauté|saute"],
  ["wooden_cutting_board","Cutting board","cutting board|chopping|knife|knife skills|meal prep|ingredients"],
  ["food_apple_01","Apple","apples|apple pie|fruit|orchard"],
  ["ceramic_vase_01","Vase","vase|pottery|ceramics|ceramic|flowers"],
  ["potted_plant_02","Plant","plants|plant|planting|gardening|propagation|houseplant|garden|bonsai|pruning|seedling"],
  ["planter_box_01","Planter","planter|potting|raised bed|soil|compost|mulching"],
  ["garden_sprinkler_01","Irrigation","irrigation|drip|watering|sprinkler|hydroponics"],
  ["binder_notebook","Notebook","notes|notebook|journal|planning|estimate|estimates|pricing|quotation|invoice|cost|budget|profit|client|sales|marketing|business advice|strategy|proposal"],
  ["wooden_ladder","Ladder","ladder|ladders|scaffold"],
  ["wooden_crate_02","Crate","crates|crate|shipping|packing|boxes|packaging"],
  ["wall_clock","Clock","clock|time management|schedule|scheduling"]
].map(([model,name,terms])=>({model,name,re:new RegExp("\\b(?:"+terms+")\\b","i")}));
const aliases={
  drill_press_01:"old_drill_press",cross_pein_hammer:"wooden_hammer_01",
  metal_tool_chest:"metal_toolbox",tool_cart:"metal_toolbox",cardboard_box_01:"wooden_crate_02",
  mid_century_lounge_chair:"modern_arm_chair_01",dining_chair_02:"modern_arm_chair_01",
  modern_ceiling_lamp_01:"lantern_chandelier_01",hanging_industrial_lamp:"lantern_chandelier_01",
  industrial_caged_sconce:"desk_lamp_arm_01",garden_hose_wall_mounted_01:"garden_sprinkler_01",
  potted_plant_01:"potted_plant_02",potted_plant_04:"potted_plant_02"
};
function evidence(item) {
  return [item.title,item.reason,...item.tags||[],item.match,item.blurb,
    ...item.images?.filter(i=>i.matched).map(i=>[i.label,i.caption].join(" "))||[]
  ].join(" ").replace(/[-_]/g," ");
}

export function collections(items) {
  const texts=items.map(evidence);
  const groups=new Map();
  const add=(model,name,queue,method)=>{
    if(queue.length)groups.set(model,{model,name,queue,item:queue[0],method});
  };
  for(const item of items){
    const method=study(item);
    if(method&&!groups.has(method[1]))add(method[1],method[1],items.filter(i=>study(i)===method),method);
  }
  for(const {model,name,re} of motifs){
    add(model,name,items.filter((item,j)=>re.test(texts[j])));
  }
  const distinct=[],seen=new Set();
  for(const group of groups.values()){
    const key=group.queue.map(item=>items.indexOf(item)).join(",");
    if(!seen.has(key)){distinct.push(group);seen.add(key);}
  }
  return {distinct,forProp:name=>groups.get(aliases[name]||name)};
}

// Keep related topics together on the two counters. If a subject has no
// specific counter, separate printed text from pictures. The rear display
// always holds the room's whole page, including both counters.
const subjects={
  lumber:/timber|lumber|slab|grain|hardwood|oak|cedar/i, machine:/drill|mill|lathe|cnc|jig/i,
  furniture:/chair|sofa|table|stool|upholstery/i, architecture:/building|model|facade|render/i,
  lighting:/lamp|pendant|fixture|chandelier/i,office:/quot|pric|estimat|cost|bill|invoice|budget|profit/i,
  exchange:/sales|pricing|retention|negotiat|client|profit/i,lab:/software|coding|python|javascript|webgl/i,
  robotics:/motor|arm|motion|actuator|servo/i, cinema:/film|director|project|shot/i,
  darkroom:/camera|aperture|lens|shutter/i,garden:/soil|planting|compost|potting/i,
  kitchen:/heat|cook|stove|oven|bake|simmer|brais/i,travel:/hotel|itinerary|trip|tour/i
};
export function counter(item,place){
  const text=[item.reason,item.title,...item.tags||[]].join(" ");
  if(place!=="workshop"){
    const left=subjects[place]?.test(text)??!!item.thumb;
    return place+(left?"-0":"-1");
  }
  if(item.station)return item.station;
  const label=(study(item)?.[1]||"")+" "+text;
  return /kerf|bend|bent |curved/i.test(label)?"bend":
    /joint|tenon|joinery|mortise|dovetail/i.test(label)?"bench":
    /cabinet|shelv|drawer|hinge/i.test(label)?"cabinet":
    /casing|baseboard|window trim/i.test(label)?"trim":
    /beam|lumber|timber|plywood|veneer/i.test(label)?"rack":
    /saw|drill|router|chisel|plane|jig|clamp/i.test(label)?"tools":
    /furniture|design|plan|model|workbench/i.test(label)?"plans":
    item.thumb?"screen":"desk";
}

export function sheetLayout(count) {
  const cols=count<=1?1:count<=4?2:count<=9?3:4;
  return {cols,rows:Math.ceil(count/cols)};
}
export function sheetItems(queue,selected) {
  const start=Math.floor(Math.max(0,queue.indexOf(selected))/12)*12;
  return queue.slice(start,start+12);
}
export function tileAt(tiles,uv) {
  const {cols,rows}=sheetLayout(tiles.length);
  const x=uv.x*cols,y=(1-uv.y)*rows;
  if(x%1<.015||x%1>.985||y%1<.02||y%1>.98)return;
  return tiles[Math.floor(y)*cols+Math.floor(x)];
}

// One representative per distinct set of saves. Prefer a picture that
// actually belongs to the set. A thread requires shared indexed evidence.
function topics(i){
  return [...new Set([i.reason,...i.tags||[]].filter(t=>t&&
    !/^(youtube|video|instagram|image|photo|note|social media|clips?|reels?|shorts?|bookmarks?)$/i.test(t)))];
}

export function wallGroups(items,distinct) {
  const tags=new Map(),groups=[],seen=new Set();
  const add=g=>{
    const key=g.queue.map(item=>items.indexOf(item)).sort((a,b)=>a-b).join(",");
    if(seen.has(key))return;
    seen.add(key);
    groups.push({...g,item:g.queue.find(i=>i.thumb)||g.item});
  };
  for(const i of items){
    for(const term of topics(i)){
      if(!tags.has(term))tags.set(term,[]);
      tags.get(term).push(i);
    }
  }
  for(const g of distinct)if(g.method)add(g);
  for(const [name,queue] of tags)if(queue.length>1&&queue.length<items.length)
    add({name,queue,item:queue[0]});
  for(const g of distinct)if(g.queue.length>1)add(g);
  const represented=new Set(groups.map(g=>g.item));
  for(const i of items)if(!represented.has(i))add({name:i.byline,queue:[i],item:i});
  return groups;
}

export function connection(a,b) {
  const shared=a.queue.filter(item=>b.queue.includes(item));
  if(shared.length)return {name:"Shared posts",queue:shared,item:shared[0]};
  const term=topics(a.item).find(t=>topics(b.item).includes(t));
  if(term)return {name:term,queue:[a.item,b.item],item:a.item};
}
