/* Streets run east to west. Each room is built in metres behind its front
   wall. South-facing and north-facing lots share the same local coordinates. */
export const districts=[
  ["Fabrication",0xff9b56],["Design Quarter",0xffd481],["The Exchange",0x9bc4ff],
  ["Technology",0x44e6fa],["Cinematheque",0xff647c],["Greenhouse",0x89ed9e],
  ["Night Market",0xff704a],["Archives",0xd8b7ff],["Your studio",0xffe7a4],["Personal collections",0xc1d8cf]
];
export const streets=[-36,0,36];
export const streetNames=["Relay Avenue","Maker Street","Tide Lane"];
export const places=[
  ["workshop","Woodworks",0,0,0,1],
  ["lumber","Lumberyard",0,-1,0,1,"Timber rack","Veneer press","Cut lists"],
  ["machine","Machine shop",0,-2,0,1,"Drill press","Welding cart","Tool crib"],
  ["furniture","Furniture showroom",1,1,0,1,"Furniture study","Hardware samples","Designer collection"],
  ["architecture","Architecture studio",1,2,0,1,"Scale model","Drafting bench","Materials library"],
  ["lighting","Lighting gallery",1,2,0,-1,"Fixtures","Lighting tests","Light studies"],
  ["office","Contractor’s office",2,-1,0,-1,"Estimates","Job files","Client notes"],
  ["exchange","The Exchange",2,-2,0,-1,"Sales desk","Campaigns","Business library"],
  ["lab","Software lab",3,-1,-36,-1,"Workstation","Model tests","Research desk"],
  ["robotics","Robotics shop",3,-2,-36,-1,"Motion rig","Electronics","Component storage"],
  ["cinema","Cinematheque",4,1,-36,-1,"Projector","Editing suite","Screening room"],
  ["darkroom","Darkroom",4,2,-36,-1,"Camera bench","Contact prints","Light table"],
  ["garden","Greenhouse",5,-2,36,1,"Potting bench","Propagation","Planting plans"],
  ["kitchen","Night kitchen",6,-1,36,1,"Cooktop","Prep station","Recipe collection"],
  ["travel","Passage office",6,0,36,1,"Travel desk","Baggage counter","Destinations"],
  ["archives","The Archives",7,1,36,1,"Photographs","Home cinema","Reading room"],
  ["gallery","Search archive",7,2,36,1,"New arrivals","Collection desk","Catalogue"],
  ["studio","Project studio",8,0,0,-1,"Reference desk","Material studies","Model shop"],
  ...Array.from({length:11},(_,i)=>["collection"+i,"Collection "+(i+1),9,i===5?0:i<5?i-2:i-8,
    i<=5?-36:36,i<5?1:-1,"Reading table","Printer’s drawer","Collection highlights"])
].map(([id,name,district,lot,street,side,...jobs])=>{
  const x=lot*10.8,z=street+(side===1?0:9);
  const point=(a,b)=>[x+a*side,z+b*side];
  const collection=district===9;
  const color=collection?[0x69cdf1,0xe97569,0xfbc96e,0xe1adf9,0x75dcb9][lot+2]:districts[district][1];
  return {id,name,district,lot,street,side,x,z,point,jobs,color,collection,
    address:streetNames[streets.indexOf(street)]+" · "+(17+lot*2+(side<0?1:0))};
});
export const byId=Object.fromEntries(places.map(p=>[p.id,p]));
export const buildingAt=(lot,street,side)=>places.find(p=>p.lot===lot&&p.street===street&&p.side===side);
export const nearestStreet=z=>Math.max(-36,Math.min(36,Math.round((z-4.5)/36)*36));
// Mouse and touch share the same drag axes. Keep these preferences separate
// from the saved pose, so returning to a room never changes the controls.
export function lookControls(storage=globalThis){
  const key="vira-lands-look";
  let saved;
  try{saved=JSON.parse(storage.localStorage.getItem(key));}catch{}
  const reversed={horizontal:saved?.horizontal===true,vertical:saved?.vertical===true};
  return {
    reversed,
    set(axis,value){
      reversed[axis]=value;
      try{storage.localStorage.setItem(key,JSON.stringify(reversed));}catch{}
    },
    yaw(dx){return reversed.horizontal?dx:-dx;},
    pitch(dy){return reversed.vertical?dy:-dy;}
  };
}

export function roomAt(x,z){
  const street=nearestStreet(z);
  if(z>=street&&z<=street+9)return null;
  const p=buildingAt(Math.round(x/10.8),street,z<street?1:-1);
  return p&&Math.abs(z-p.z)<9.1?p:null;
}
const shop=[
  [-3.22,.02,-4.39,-2.69], [1.42,4.27,-4.41,-2.61],
  [-3.05,-2.18,-2.7,-1.91],[3.29,4,-2.93,-2.15],
  [-5,-2.19,-7.8,-6.05], [2.44,4.6,-7.8,-6.02],
  [-5,-4.11,-6,-1], [4.2,5,-5.34,-1],
  [-5,-1.51,-1.55,.53],[1.51,5,-1.42,.53]
];
const obstacles=[
  ...[-4.42,4.42,8.6,-12,-6.9].map(x=>[x-.29,x+.29,1,1.62]),
  [5.4,11.05,7.19,9],[-16.42,-12.05,0,1.59],[12.05,16.42,0,1.59],
  [6.12,8.04,0,1.41],[2.14,4.42,7.43,9]
];
const inRect=(x,z,boxes)=>boxes.some(([a,b,c,d])=>x>=a&&x<=b&&z>=c&&z<=d);
const roomFurniture=[[-4.8,-1.14,-5.16,-2.37],[1.14,4.8,-5.16,-2.37],
  [-4.8,-3.72,-8.6,-5.15],[3.72,4.8,-8.6,-5.15],[-4.8,4.8,-9,-7.08]];
export function clear(x,z) {
  if(!Number.isFinite(x+z)||Math.abs(x)>33.5||z< -44.4||z>53.35)return false;
  if(Math.abs(x)>27.36)return z>=-35.36&&z<=44.36;
  const street=nearestStreet(z),rz=z-street;
  if(street===0&&inRect(x,z,obstacles))return false;
  if(rz>.74&&rz<8.26)return true;
  const p=buildingAt(Math.round(x/10.8),street,rz<4.5?1:-1);
  if(!p)return false;
  const a=(x-p.x)*p.side,b=(z-p.z)*p.side;
  if(b< -7.47||Math.abs(a)>(b<-.6?4.64:1.28))return false;
  return !inRect(a,b,p.id==="workshop"?shop:roomFurniture);
}

// Static clearance cells and an A* queue. The grid spans the complete city
// including both cross streets, not just the room the camera is in.
const cols=277,rows=403,step=.25;
const grid=new Uint8Array(cols*rows);
const key=(x,z)=>Math.round(x/step)+138+(Math.round(z/step)+185)*cols;
const point=k=>[(k%cols-138)*step,(Math.floor(k/cols)-185)*step];
function open(i) {
  if(!grid[i])grid[i]=clear(...point(i))?1:2;
  return grid[i]===1;
}
export function direct(a,b) {
  const dx=b[0]-a[0],dz=b[1]-a[1],n=Math.ceil(Math.hypot(dx,dz)*14);
  for(let i=1;i<=n;i++)if(!clear(a[0]+dx*i/n,a[1]+dz*i/n))return false;
  return true;
}
export function routeBetween(a,b) {
  if(!clear(...a)||!clear(...b))return [];
  if(direct(a,b))return [b];
  const cost=new Uint32Array(grid.length),prev=new Int32Array(grid.length),heap=[];
  const start=key(...a);
  function put(i,g,p){
    if(cost[i]&&cost[i]<=g)return;
    cost[i]=g;prev[i]=p;
    const [x,z]=point(i);
    const f=g+(Math.abs(x-b[0])+Math.abs(z-b[1]))/step;
    let k=heap.length;
    while(k&&heap[(k-1)>>1][0]>f){heap[k]=heap[(k-1)>>1];k=(k-1)>>1;}
    heap[k]=[f,i,g];
  }
  put(start,1,-1);
  while(heap.length){
    const [,i,g]=heap[0],last=heap.pop();
    if(heap.length){
      let k=0;
      while(k*2+1<heap.length){
        let j=k*2+1;
        if(j+1<heap.length&&heap[j+1][0]<heap[j][0])j++;
        if(last[0]<=heap[j][0])break;
        heap[k]=heap[j];k=j;
      }
      heap[k]=last;
    }
    if(g!==cost[i])continue;
    const p=i===start?a:point(i);
    if(Math.hypot(p[0]-b[0],p[1]-b[1])<.4&&direct(p,b)){
      const via=[b];
      for(let n=i;n!==start;n=prev[n])via.push(point(n));
      via.push(a);via.reverse();
      const result=[];
      for(let u=0;u<via.length-1;){
        let v=via.length-1;
        while(v>u+1&&!direct(via[u],via[v]))v--;
        result.push(via[v]);u=v;
      }
      return result;
    }
    for(const n of [i+1,i-1,i+cols,i-cols]){
      if(open(n)&&(i!==start||direct(a,point(n))))put(n,g+1,i);
    }
  }
  return [];
}
