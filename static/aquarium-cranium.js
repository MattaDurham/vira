/* Bony head of the desktop fish. All surfaces are in skin bind coordinates
 * and remain attached to the live oral, opercular and cranial joints. */
import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute} from './vendor/three.webgpu.js';
import {sections} from './aquarium-conformation.js';

const mix=(a,b,t)=>a+(b-a)*t;
const clamp=x=>Math.max(0,Math.min(1,x));
function smooth(a,b,x){
  const t=clamp((x-a)/(b-a));return t*t*(3-2*t);
}
const bell=x=>Math.exp(-x*x);
const {cos,sin,PI}=Math;

// Longitudinal sections of the neurocranium, from the rostral tip to
// the supraoccipital. Measurements here and below are model estimates.
const section=sections([
  [-.652,-.025,-.05,.017],[-.642,-.012,-.054,.029],[-.622,.007,-.062,.042],
  [-.595,.026,-.074,.061],[-.565,.052,-.084,.078],[-.53,.072,-.094,.089],
  [-.49,.097,-.105,.104],[-.45,.11,-.112,.113],[-.417,.118,-.112,.115],
  [-.39,.118,-.105,.106],[-.37,.108,-.087,.084],[-.35,.095,-.063,.054],
]);

// An open orbit with a beveled lip, an inward turning socket wall and
// an irregular optic aperture. The small nasal fossa has its own rim.
function relief(x,y,engraved){
  const u=(x+.534)/.034;
  const v=(y-.003+(x+.534)*(engraved ? .012 : .12))/(engraved ? .033 : .028);
  const angle=Math.atan2(v,u);
  const r=Math.hypot(u,v)*(1+.065*sin(3*angle+.9)+.024*cos(5*angle)-.016*sin(8*angle));
  const socket=1-smooth(.61,1.01,r);
  const rim=bell((r-1.065)*8);
  const nasal=Math.hypot((x+.582)/.0085,(y-.002-.55*(x+.582))/.0055);
  const pit=1-smooth(.43,1.15,nasal);
  const arch=bell((r-1.34)*12)*smooth(.6,-.75,v);
  const cheek=bell((x+.477+.24*y-2.4*y*y)*124)*smooth(.09,.045,y);
  // The lateral line continues in the skull as small canal pores. Break
  // up the margin at separate infraorbital bones and the ethmoid.
  const lower=smooth(-.28,-.94,v);
  const suture=bell((r-1.23)*6)*bell(6*sin(3*angle+.2))*lower;
  const pore=bell((r-1.26)*14)*bell(2.7*sin(7*angle+.5))*lower;
  const notch=bell((x+.566-.49*y+.0008*cos(650*y))*255)*smooth(.01,.04,y);
  const socketRim=bell((r-1.15)*6)*(.48*sin(5*angle+.7)+.34*sin(8*angle));
  const dip=.045*socket+.014*pit+.0026*arch+.0038*cheek+.003*suture+.005*pore+.003*notch;
  const raised=.0042*rim+.003*socketRim+.0023*bell((nasal-1.18)*7);
  const occlusion=Math.max(.04,1-.79*socket-.42*pit-.22*arch-.28*cheek-.46*pore-.36*suture-.25*notch);
  return [raised-dip,occlusion,Math.min(r-.64-.044*sin(angle*3),nasal-.37)];
}

export function cranium(rigid,{density=1,engraved=false}={}){
  const pos=[],index=[],weights=[],joints=[],mineral=[],etching=[];
  const fixed=rigid('spine_00'),upper=rigid('jaw_upper'),lower=rigid('jaw_lower');
  // Adjacent plate margins roll inward to give them thickness. Their
  // underlying surfaces overlap like shingles during buccal ventilation.
  function surface(side,n,m,sample){
    const start=pos.length/3,holes=[];
    const across=Math.round(n/11),along=Math.round(m/11);
    n=Math.round(n*density);m=Math.round(m*density);
    for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
      const u=i/n,v=j/m;
      const [x,y,z,ao,anchor,aperture=2,accent=0]=sample(u,v);
      pos.push(x,y,z*side);mineral.push(ao,accent);
      if(engraved){
        const edge=Math.min(u,1-u,v,1-v);
        // Treat the aperture as a distance field on the luminous model.
        // Clipping at vertex boundaries leaves stair steps at high zoom.
        etching.push(u*across,v*along,Math.max(1-smooth(0,.038,edge),.62*(1-ao)),aperture);
      }
      weights.push(...anchor.weights);joints.push(...anchor.joints);
      holes.push(!engraved&&aperture<0);
      if(!i||!j)continue;
      const d=j*(n+1)+i,c=d-1,b=d-n-1,a=b-1;
      if(holes[a]||holes[b]||holes[c]||holes[d])continue;
      if(side>0)index.push(start+a,start+b,start+d,start+a,start+d,start+c);
      else index.push(start+a,start+d,start+b,start+a,start+c,start+d);
    }
  }
  function point(x,a,offset=0){
    const [top,bottom,breadth]=section(x);
    return [x,(top+bottom)*.5+((top-bottom)*.5+offset)*sin(a),(breadth+offset)*cos(a)];
  }
  for(const s of [-1,1]){
    const cheek=rigid(s>0?'operculum_R':'operculum_L');
    // Cranial roof, lacrimal, circumorbital series and suspensorium.
    surface(s,177,124,(u,v)=>{
      const x=mix(-.632,-.376-.031*(1-v)**2,u);
      const a=mix(-.28-.87*smooth(-.589,-.459,x)+.49*(1-smooth(-.63,-.595,x)),PI/2,v);
      const [ax,y]=point(x,a);
      const [depth,ao,aperture]=relief(ax,y,engraved);
      const seam=bell((x+.456+.035*sin(2.5*a)+.0016*sin(a*31))*290)*smooth(.5,.83,a);
      const crest=bell((a-1.54)*8)*smooth(-.555,-.404,x);
      const margin=bell((a-1.24+.39*sin(29*x))*22)*smooth(-.56,-.47,x);
      const ridge=bell((a-1.16+.39*sin(29*x))*22)*smooth(-.56,-.47,x);
      const fossa=bell((x+.431+.021*cos(3*a))*38)*bell(6*(a-1.02));
      const sutures=bell((a-.87+.7*(x+.47)+.013*sin(230*x))*41)*smooth(-.58,-.5,x);
      const bias=depth-.005*margin+.003*ridge-.0045*seam-.01*fossa-.002*sutures+.003*crest-.017*smooth(-.49,-.427,x)*(1-smooth(.55,1.15,a));
      const edge=smooth(0,.037,v)*smooth(1,.96,u);
      const [px,py,pz]=point(x,a,bias-.003*(1-edge));
      return [px,py,pz,ao*(1-.29*margin-.39*seam-.34*fossa-.21*sutures)*(.6+.4*edge),fixed,aperture,crest];
    });
    // Operculum. The dorsal hinge is narrow, the caudal edge is a broad
    // free arc. Radiating growth lines diminish toward the thin margin.
    surface(s,66,74,(u,v)=>{
      const a=mix(-1.36,1.07,v);
      const front=-.5+.056*(1-v)**3+.05*v**3+.0016*cos(16*v);
      const back=-.362-.103*(1-v)**5-.066*v**5;
      const x=mix(front,back,u);
      const ridge=bell((u-.081)*19)*(.71+.28*cos(8*v));
      const groove=bell((u-.132-.016*sin(v*6))*43);
      const flange=bell((v-.19-.13*u)*38);
      const margin=smooth(0,.069,u)*smooth(1,.964,u)*smooth(0,.09,v)*smooth(1,.85,v);
      const rays=sin(Math.atan2(v-.708,.17+u)*94+2.2*u)*u;
      const offset=.003*ridge+.006*margin-.002*groove-.003*flange+.00082*rays;
      const [px,py,pz]=point(x,a,offset);
      return [px,py,pz,(.64+.36*margin)*(1-.28*groove-.24*flange),cheek,2,u*.48];
    });
    // Dentary and angular. Narrow, rounded symphysis up front, expanding
    // toward the hinge. The jaw is a curved blade with a ventral shelf.
    surface(s,86,36,(u,v)=>{
      const x=mix(-.651,-.467,u);
      const gap=.26*(1-smooth(.06,.41,u));
      const fold=smooth(.84,1,v);
      const a=mix(-PI/2,-.32-gap-.47*smooth(.4,1,u),Math.min(1,v/.87));
      const lip=bell((v-.87)*10)*(.76+.24*cos(u*27));
      const end=smooth(0,.065,u)*smooth(1,.83,u);
      const [px,py,pz]=point(x,a,-.001+.0027*lip-.002*(1-end)-.005*fold);
      const chin=(1-u)**12;
      return [px-.004*chin*(1-v)+.003*fold,py+.005*chin-.002*bell((u-.19)*8)+.001*fold,pz,
        (.67+.33*end)*(1-.22*lip),lower];
    });
    // Premaxilla and maxilla fold around the upper opening. Roll across
    // the midline rather than tracing the mouth with a cylindrical border.
    surface(s,54,32,(u,v)=>{
      const x=mix(-.645,-.566-.017*v,u);
      const a=mix(.012-.49*u+.052*bell((u-.4)*6),
        PI/2-1.8*smooth(.025,.906,u),v);
      const corner=smooth(0,.16,u)*smooth(1,.82,u);
      const fenestra=bell((u-.46)*9)*bell((v-.44)*4);
      const [px,py,pz]=point(x,a,-.003+.005*corner-.003*bell((v-.84)*11)-.011*fenestra-.012*smooth(.79,1,u));
      return [px-.002*(1-v)*(1-u),py+.0015*(1-v),pz,.69+.28*corner-.5*fenestra,upper,.68-fenestra];
    });
    // Occipital wall, between the two otic capsules.
    surface(s,28,40,(u,v)=>{
      const a=mix(-.48,PI/2,v),x=-.376-.031*(1-v)**2;
      const [,y,z]=point(x,a);
      return [x+.008*(1-u),mix(.044+(v-.45)*.069,y,u),z*u,.51+u*.36,fixed];
    });
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setAttribute('skinIndex',new Uint16BufferAttribute(joints,4));
  g.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
  g.setAttribute('mineral',new Float32BufferAttribute(mineral,2));
  if(etching.length)g.setAttribute('etching',new Float32BufferAttribute(etching,4));
  g.setIndex(index);g.computeVertexNormals();
  return g;
}
