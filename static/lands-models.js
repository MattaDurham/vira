/* Working timber studies for saved techniques. Dimensions in model units.
   Drag to rotate in the inspector and move the slider to separate parts. */
import * as T from "./vendor/three.module.js";

const studies = [
  [/\bdove[ -]?tails?\b/i, "Dovetail joint", "The flared tails slide into matching sockets from above. The wider ends resist a pull across the seam."],
  [/half[ -]lap|lap joint/i, "Half-lap joint", "The two shoulders meet as the half-depth faces overlap."],
  [/kerf[ -](?:cut|bend)|bent (?:plywood|skirting)|flexwood/i, "Kerf bending", "The slots close on the inside of the curve. The outer skin stays continuous."],
  [/flitch[ -]beam/i, "Flitch beam", "The steel plate sits between two timber members."],
  [/window[ -](?:trim|casing)|plinth[ -]blocks/i, "Window casing", "The casing rests on the plinth blocks. The head and cap span both sides."],
  [/fold(?:ing|able).*?(?:shel|workbench)/i, "Folding shelves", "Parallel links keep each shelf level as the shelves become a worktop."],
  [/mortise|mortice|tenon/i, "Mortise and tenon", "The projecting tenon fits the opening in the upright."],
  [/dowel(?:led|ed)?[ -](?:joint|joinery)|dowel[l]?ing/i, "Dowel joint", "Two dowels align the meeting edges."],
  [/m[iy]tre[ -](?:joint|corner)|miter[ -](?:joint|corner)|picture[ -]frame[ -](?:mold|mould)/i, "Miter joint", "Two angled faces close to form a square corner."],
  [/edge[ -]groove|dado[ -](?:joint|cut)|housing joint/i, "Dado joint", "The shelf seats in a channel across the supporting board."],
  [/pre[ -]shim|cabinet[ -]shim/i, "Cabinet shims", "The spacers bring the back of the cabinet to a common plane."],
  [/baseboard[ -]notch|notch.*(?:outlet|baseboard)/i, "Notched baseboard", "A recess leaves room for the fitting above the floor."],
];
export function study(item) {
  const title = item.title || "";
  return studies.find(([re]) => re.test(title)) ||
    studies.find(([re]) => (item.tags || []).some(tag => re.test(tag)));
}

export function parts(grain=null) {
  const cube = new T.BoxGeometry(), colors = new Map(), shapes = new Map();
  function solid(parent, geo, color, x, y, z, w=1, h=1, d=1) {
    if (!colors.has(color)) colors.set(color, new T.MeshStandardMaterial({
      color, map:[oak,pine,end].includes(color)?grain:null, roughness:color===steel?.4:.77
    }));
    if (color===glass) Object.assign(colors.get(color),{
      transparent:true, opacity:.34, roughness:.12, depthWrite:false
    });
    const m = new T.Mesh(geo, colors.get(color));
    m.position.set(x,y,z);
    m.scale.set(w,h,d);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function box(g,c,...args) { return solid(g,cube,c,...args); }
  function drum(g,c,x,y,z,r,h,top=r,n=12) {
    const key = [top/r,n].join();
    if (!shapes.has(key)) shapes.set(key,new T.CylinderGeometry(top/r,1,1,n));
    return solid(g,shapes.get(key),c,x,y,z,r,h,r);
  }
  return {box,drum,solid};
}

const glass=0x527480;
const oak = 0xae774e, pine = 0xefd09d, end = 0x874129, steel = 0x536578;
export function model(st, kit) {
  const g = new T.Group(), {box,drum,solid} = kit;
  const group = () => { const p = new T.Group(); g.add(p); return p; };
  const a = group(), b = group();
  let move = t => { b.position.y = 1.4*t; };
  switch (st[1]) {
    case "Dovetail joint": {
      // Matching through dovetails cut from one shared plan outline. Each
      // tail widens from its neck to its tip, locking the two boards in X.
      const seam=[[-.34,-1.12]];
      for(const z of [-.74,0,.74])
        seam.push([-.34,z-.175],[.34,z-.295],[.34,z+.295],[-.34,z+.175]);
      seam.push([-.34,1.12]);
      for(const [side,part,color] of [[-1,a,oak],[1,b,pine]]){
        const edge=1.52*side;
        const outline=[[edge,-1.12],...seam,[edge,1.12]];
        const shape=new T.Shape(outline.map(([x,z])=>new T.Vector2(x,-z)));
        solid(part,new T.ExtrudeGeometry(shape,{depth:.55,bevelEnabled:false}),color,0,-.275,0).rotation.x=-Math.PI/2;
      }
      move=t=>{a.position.y=.72*t;b.position.y=-.72*t;};
      break;
    }
    case "Half-lap joint":
      box(a,oak,-.55,0,.65,2,.72,1);
      box(a,oak,.95,-.18,.65,1,.36,1);
      box(b,pine,.95,0,-.75,1,.72,1.8);
      box(b,pine,.95,.18,.65,1,.36,1);
      break;
    case "Kerf bending": {
      const slices = Array.from({length:24}, () => {
        const p = group();
        box(p,oak,0,0,.018,.152,1.12,.045);
        box(p,pine,0,0,-.135,.122,1.12,.27);
        return p;
      });
      move = t => slices.forEach((p,i) => {
        const angle = (1-t)*2.15+.0001, r = 3.6/angle, f = (i-11.5)*angle/24;
        p.position.set(r*Math.sin(f),0,r*(Math.cos(f)-1)+.35*(1-t));
        p.rotation.y = f;
      });
      break;
    }
    case "Flitch beam":
      box(g,steel,0,0,0,3.25,1.1,.12);
      for (const [s,side] of [[1,a],[-1,b]]) {
        box(side,s===1?pine:oak,0,0,0,3.25,1.15,.36);
        for (const x of [-1.18,0,1.18])
          drum(side,steel,x,x?.25:-.25,s*.23,.11,.11,.11,6).rotation.x=Math.PI/2;
      }
      move = t => { a.position.z = .24+t; b.position.z = -.24-t; };
      break;
    case "Window casing":
      box(g,glass,0,.12,-.15,1.76,1.92,.055);
      for (const x of [-.83,.83]) box(g,steel,x,.12,-.13,.08,1.98,.13);
      for (const y of [-.83,1.07]) box(g,steel,0,y,-.13,1.76,.08,.13);
      for (const x of [-1,1]) {
        box(a,oak,x,-1.12,0,.35,.42,.44);
        box(b,pine,x,.085,0,.26,1.99,.31);
        box(b,oak,x*1.10,.085,.176,.044,1.99,.043);
        box(b,pine,x,.085,.177,.118,1.95,.046);
        box(a,pine,x,-.948,.245,.32,.036,.052);
      }
      box(a,oak,0,-.84,.08,1.76,.14,.42);
      box(a,pine,0,.12,.01,1.76,.06,.12);
      box(a,pine,0,.12,.01,.06,1.92,.12);
      const head = group();
      box(head,oak,0,1.21,0,2.28,.26,.33);
      box(head,pine,0,1.39,0,2.55,.1,.47);
      box(head,pine,0,1.31,0,2.43,.064,.41);
      box(head,oak,0,1.115,.18,2.32,.068,.061);
      move = t => { b.position.z=t; head.position.y=.6*t; a.position.y=-.35*t; };
      break;
    case "Folding shelves": {
      const boards = Array.from({length:4}, () => group());
      boards.forEach(p => box(p,pine,0,0,0,.88,.12,1.6));
      const links = [];
      for (const z of [-.86,.86]) for (const x of [-.3,.3]) {
        const bar = group();
        box(bar,oak,0,0,0,2.86,.115,.09);
        for (let i=0;i<4;i++)
          drum(bar,steel,(i-1.5)*.9,0,Math.sign(z)*.06,.055,.06).rotation.x=Math.PI/2;
        links.push({bar,x,z});
      }
      move = t => {
        const f = t*Math.PI/2;
        boards.forEach((p,i) => p.position.set((i-1.5)*.9*Math.cos(f),(i-1.5)*.9*Math.sin(f),0));
        links.forEach(({bar,x,z}) => { bar.position.set(x,0,z); bar.rotation.z=f; });
      };
      break;
    }
    case "Mortise and tenon":
      for (const y of [-.87,.87]) box(a,oak,-.85,y,0,.9,1.04,1.12);
      for (const z of [-.39,.39]) box(a,oak,-.85,0,z,.9,.7,.34);
      box(b,pine,.58,0,0,1.96,1.04,.85);
      box(b,pine,-.85,0,0,.9,.7,.44);
      move = t => { b.position.x=t*1.18; a.position.x=-.4*t; };
      break;
    case "Dowel joint": {
      box(a,oak,-.76,0,0,1.52,.55,1.8);
      const cheek=new T.Shape([[-.9,-.275],[.9,-.275],[.9,.275],[-.9,.275]]
        .map(([u,v])=>new T.Vector2(u,v)));
      for (const z of [-.52,.52]) {
        const bore=new T.Path();
        bore.absarc(-z,0,.104,0,Math.PI*2,true);
        cheek.holes.push(bore);
        drum(a,end,.33,0,z,.1,.66).rotation.z=Math.PI/2;
      }
      const drilled=new T.ExtrudeGeometry(cheek,{depth:.7,bevelEnabled:false});
      solid(b,drilled,pine,0,0,0).rotation.y=Math.PI/2;
      box(b,pine,1.11,0,0,.82,.55,1.8);
      move = t => { a.position.x=-.56*t; b.position.x=.56*t; };
      break;
    }
    case "Miter joint": {
      const rail = (p,c,points) => {
        const shape = new T.Shape(points.map(([x,z]) => new T.Vector2(x,-z)));
        solid(p,new T.ExtrudeGeometry(shape,{depth:.55,bevelEnabled:false}),c,0,-.28,0).rotation.x=-Math.PI/2;
      };
      rail(a,oak,[[-1.6,.4],[.6,.4],[1.4,1.2],[-1.6,1.2]]);
      rail(b,pine,[[.6,.4],[.6,-1.5],[1.4,-1.5],[1.4,1.2]]);
      move = t => { a.position.x=-.6*t; b.position.z=-.6*t; };
      break;
    }
    case "Dado joint":
      box(a,oak,0,-.36,0,3.2,.4,1.45);
      for (const x of [-.9,.9]) box(a,oak,x,-.02,0,1.4,.28,1.45);
      box(b,pine,0,.52,0,.4,1.36,1.45);
      break;
    case "Cabinet shims":
      box(a,steel,0,0,-.76,3,2.2,.15);
      for (const x of [-1,1]) for (const y of [-.72,.72]) box(a,oak,x,y,-.55,.34,.28,.27);
      for (const x of [-1,1]) box(b,pine,x,0,.08,.16,1.76,1);
      for (const y of [-.8,.8]) box(b,pine,0,y,.08,1.84,.16,1);
      move = t => { b.position.z=t*1.1; };
      break;
    case "Notched baseboard":
      box(a,steel,0,.3,-.2,.72,.95,.24);
      box(b,oak,0,-.42,0,3.4,.4,.22);
      for (const x of [-1.05,1.05]) box(b,oak,x,.06,0,1.3,.56,.22);
      move = t => { b.position.y=-.58*t; b.position.z=.85*t; };
      break;
  }
  move(.45);
  return {g,move};
}
