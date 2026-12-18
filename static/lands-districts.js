/* Street and room construction. The transform from the shop drawings to
   city coordinates is also used by walking, wayfinding and media selection. */
import * as T from "./vendor/three.module.js";
import {places,streets,streetNames,buildingAt,roomAt} from "./lands-map.js";

import {elevations} from "./lands-transit.js";
const half=Math.PI/2, V=T.Vector3;
export function districts(kit) {
  const {box,cyl,prop,glow,sign,shadow,lit,mat,rand,card,batch,scene}=kit;
  const {cement,brick,dark,rust,glass,iron,steel,brass,trim,oak,pine,walnut,shutter,warm,black,blue}=kit;
  const white=mat(0xfff3e3,"concrete_wall_004",2.3),ink=mat(0x21313a,"worn_brick_wall",2.6);
  const groups=[],stations=[],lights=[],motors=[];
  // The northern and southern streets share two perpendicular service roads.
  for(const z of streets){
    for(const dir of [-1,1]){
      const Z=n=>z+(dir===1?n:9-n);
      if(z){
        for(let j=-18;j<=18;j++){
          box(cement,j*1.45,-.135,Z(.72),1.443,.26,1.57);
          box(dark,j*1.45,-.087,Z(1.58),1.43,.17,.17);
        }
        for(let j=-2;j<=2;j++){
          const x=j*10.8,p=buildingAt(j,z,dir),height=18+rand()*24;
          const north=z<0;
          box(north?dark:brick,x,4.4+height/2,Z(-5.41),10.794,height,10.8);
          kit.roof(x,4.4+height,Z(-5.41));
          if(!p){
            box(north?iron:brick,x,2.23,Z(-5.37),10.81,4.52,10.4);
            for(const s of [-1,1]) {
              box(shutter,x+s*2.54,1.51,Z(-.15),4.61,3.06,.13);
              box(steel,x+s*2.54,3.1,Z(.19),4.78,.18,.71);
              box(north?blue:warm,x+s*2.54,3.014,Z(.48),2.91,.043,.05);
            }
            sign(streetNames[streets.indexOf(z)].toUpperCase(),x,3.74,Z(.02),4.9,.71,
              north?0x69dcff:0xff9143,dir>0?0:Math.PI);
          }
          for(let level=0;level<Math.floor(height/3);level++){
            const y=5.89+level*3;
            for(const a of [-3.69,-1.23,1.23,3.69]){
              box(iron,x+a,y,Z(.06),2.12,2.02,.21);
              box(lit(rand()<.59?0x101d26:rand()<.4?0xdca669:0x70aabb),x+a,y,Z(.18),1.94,1.81,.027);
              box(iron,x+a,y,Z(.21),.06,1.92,.06);
              if(north)box(steel,x+a,y+.47,Z(.23),2.05,.07,.07);
            }
            box(steel,x,y-1.32,Z(.35),10.8,.23,north?.86:1.25);
            if(level%3===1){
              for(let k=-10;k<=10;k++)box(iron,x+k*.51,y-.82,Z(1.02),.045,.98,.045);
              box(iron,x,y-.33,Z(1.02),10.6,.06,.06);
            }
          }
          cyl(rust,x-5.12,8,Z(.29),.108,16);
          if(north){
            box(lit(0x27bde6,2.3),x+5,6.8,Z(.34),.031,12,.07);
            box(steel,x+4.77,6.8,Z(.26),.32,12,.21);
          }
        }
      }
      for(const s of [-1,1]){
        const x=s*26.3;
        prop("street_lamp_01",x,0,Z(.82),dir>0?0:Math.PI);
        sign(streetNames[streets.indexOf(z)].toUpperCase(),x-s*1.2,4.67,Z(.62),2.49,.38,0xa0eafa,dir>0?0:Math.PI);
        glow(x,3.37,Z(.98),0x75dbf6,2.9,2.7,.63);
        lights.push([x,3.44,Z(1.32),0x75dbf6,21,8]);
      }
    }
  }
  for(const s of [-1,1]){
    for(let j=-5;j<=5;j++){
      const z=4.5+j*8,h=18+rand()*37,x=39*s;
      box(dark,x,h/2,z,9.8,h,7.98);
      box(iron,34.02*s,3.04,z,.22,6.1,.44);
      for(let i=0;i<7;i++){
        box(lit(rand()<.6?0x101721:0x577a92),34.029*s,4+i*2.87,z,.24,1.32,7.7);
        for(const a of [-2,0,2])box(steel,33.82*s,4+i*2.87,z+a,.18,1.48,.073);
      }
      box(shutter,33.92*s,1.49,z,.14,2.98,6.33);
      box(steel,33.7*s,3.08,z,.71,.24,6.68);
      box(j%2?blue:warm,33.43*s,2.93,z,.045,.08,3.65);
    }
    for(const z of [-13.5,22.5]){
      // Vents, freight doors and corridors between the occupied blocks.
      box(brick,0,6.73,z,53.98,13.54,6.12);
      for(let j=0;j<3;j++){
        cyl(iron,27.12*s,4.7,z-.74+j*.74,.17,9.38);
        for(const y of [.3,2.4,5.4,8.6])cyl(brass,27.12*s,y,z-.74+j*.74,.2,.09);
      }
      box(steel,30.45*s,6.99,z,7.6,1.71,2.81);
      box(blue,30.45*s,6.08,z,4.81,.06,.13);
      glow(30.45*s,5.9,z,0x45defe,7,3,.47);
      lights.push([30.45*s,4.92,z,0x65eaff,38,10]);
    }
  }

  // Peripheral blocks keep the city continuous from the air.
  for(const s of [-1,1]){
    for(let j=-8;j<=8;j++){
      for(const k of [0,1,2,3]){
        const h=16+rand()*33,z=4.5+s*(57+k*13),x=j*11.3;
        box(k%2?dark:brick,x,h/2,z,11.18,h,10.77);
        box(steel,x,h+.57,z,5.11,1.14,5.72);
        for(let n=0;n<7;n++){
          box(iron,x,3.13+n*2,z-s*5.46,9.96,1.16,.19);
          box(lit(n%2?0x697d82:0x996147),x,3.13+n*2,z-s*5.59,8.6,.64,.02);
        }
      }
      if(Math.abs(j)<5)for(const k of [0,1,2,3]){
        const x=s*(49+k*13),z=4.5+j*11.3,h=14+rand()*32;
        box(dark,x,h/2,z,10.72,h,11);
        box(steel,x,h+.4,z,6,.8,8);
      }
    }
  }
  for(const p of places) {
    if(p.id==="workshop")continue;
    const {x,z,side:d,id,color}=p,ry=d===1?0:Math.PI;
    const X=a=>x+a*d,Z=b=>z+b*d;
    const B=(m,a,h,b,w,t,l,r=0,rx=0,rz=0)=>box(m,X(a),h,Z(b),w,t,l,r+ry,rx,rz);
    const C=(m,a,h,b,r,l,rx=0,rz=0)=>cyl(m,X(a),h,Z(b),r,l,rx,rz);
    const P=(name,a,h,b,r=0,k=1,rx=0,rz=0)=>prop(name,X(a),h,Z(b),ry+r,k,rx,rz);
    const G=(a,h,b,c,w,t,o)=>glow(X(a),h,Z(b),c,w,t,o);
    const S=(text,a,h,b,w,t,c=color,power=2)=>sign(text,X(a),h,Z(b),w,t,c,ry,false,power);
    const L=(a,h,b,c,intensity,range)=>lights.push([X(a),h,Z(b),c,intensity,range]);
    const industrial=["machine","lumber","robotics","lab"].includes(id)||(p.collection&&p.street<0);
    const contemporary=p.district===1||p.district===8||(p.collection&&p.lot%2===0);
    const streetColor=lit(color,3.4);
    const frame=contemporary?brass:industrial?steel:iron;
    const surface=contemporary?white:industrial?cement:walnut;
    const wall=industrial?dark:contemporary?white:p.district===4?ink:brick;
    const back=id==="garden"?glass:wall;
    B(industrial?dark:oak,0,-.1,-4.55,10.8,.2,9.1);
    B(wall,0,4.35,-4.55,10.8,.26,9.35);
    B(back,0,2.16,-9.12,10.76,4.4,.25);
    for(const a of [-1,1]){
      B(wall,a*5.28,2.22,-4.5,.24,4.48,9.31);
      B(frame,a*4.86,2.16,-.04,1.06,4.36,.54);
      B(frame,a*1.62,1.66,-.04,.21,3.36,.41);
      B(surface,a*3,.41,-.06,2.82,.83,.27);
      B(glass,a*3,1.97,-.06,2.77,2.36,.051);
      B(frame,a*3,.84,.012,2.84,.099,.38);
      for(let j=0;j<(industrial?5:2);j++)
        B(iron,a*(1.82+.53*j),2,.039,.042,2.26,.099);
      if(industrial)for(let j=0;j<6;j++)B(steel,a*3,3.08-j*.09,.18,2.84,.06,.26,0,.32);
      B(frame,a*4.78,1.69,.32,.095,3.39,.13);
      B(streetColor,a*4.78,1.83,.4,.036,2.72,.049);
      G(a*4.78,2.04,.62,color,1.45,3.9,.39);
    }
    B(surface,0,3.77,0,9.06,1.36,.46);
    B(frame,0,3.1,.28,9.61,.19,.79);
    B(streetColor,0,2.97,.46,3.12,.039,.065);
    B(iron,0,4.41,.22,9.78,.17,.89);
    const lettering=S(p.name.toUpperCase(),0,3.76,.26,6.88,.77,color,3.2);
    if(p.collection){
      const texture=lettering.material.map;
      p.relabel=name=>{
        const c=texture.image.getContext("2d");
        c.clearRect(0,0,1024,192);
        c.fillText(name.toUpperCase(),512,104,963);
        texture.needsUpdate=true;
      };
      B(p.street<0?steel:walnut,0,3.143,1.01,10.33,.12,1.28,0,.099);
      for(let k=-11;k<=11;k++){
        B(k%2?streetColor:iron,k*.43,2.95,1.63,.42,.174,.071);
      }
      for(const a of [-1,1]){
        P("potted_plant_01",a*3.61,0,.38,.32,1.51);
        C(iron,a*4.37,2.87,1.14,.025,.54);
        C(streetColor,a*4.37,2.44,1.14,.145,.29);
      }
    }
    S(String(17+p.lot*2+(d<0?1:0)),-4,3.76,.26,.72,.39);
    G(0,3.36,.61,color,7,1.75,.35);
    L(0,2.81,.91,color,24,7.4);
    if(industrial){
      P("power_box_01",4.91,.65,.47,0,1.16);
      P("security_camera_01",-4.03,2.73,.46,.48,1.2);
    }
    const detailed=new T.Group();scene.add(detailed);groups.push({p,detailed});
    batch(detailed);
    const lampColor=industrial?0xaff5ff:p.district===4?0xff816b:0xffc888;
    for(const a of [-2.32,2.32]){
      B(frame,a,3.91,-4.55,.16,.28,9.03);
      P(industrial?"hanging_industrial_lamp":id==="lighting"?"lantern_chandelier_01":"modern_ceiling_lamp_01",
        a,2.86,-3.84,0,industrial?.87:1.18);
      C(lit(lampColor,3.1),a,2.85,-3.84,.149,.053);
      G(a,2.79,-3.84,lampColor,1.61,1.21,.42);
      L(a,2.72,-3.84,lampColor,18,6.63);
      if(industrial||id==="studio"){
        B(iron,a,3.54,-8.15,3.92,.11,.29);
        B(streetColor,a,3.479,-8.15,3.37,.05,.16);
        for(const v of [-1,1])C(steel,a+v*1.43,3.89,-8.15,.013,.72);
      }else{
        const jamb=id==="cinema"||id==="archives"?a*1.24:a;
        P("industrial_caged_sconce",jamb,2.81,-8.59,0,.83);
        C(streetColor,jamb,2.972,-8.43,.057,.16);
        G(jamb,2.93,-8.42,color,.94,1.28,.52);
      }
    }
    L(0,2.85,-6.92,color,21,6.92);
    for(const a of [-1,1]){
      const t=a*2.86;
      B(frame,t,.082,-3.78,3.01,.158,1.67);
      shadow(X(t),.003,Z(-3.78),5.43,3.5);
      if(id==="furniture"||id==="lighting"||id==="garden"||id==="machine"&&a>0)continue;
      if(["office","exchange"].includes(id))P("metal_office_desk",t,.16,-3.81,0,.98);
      else{
        for(const r of [-1,1]){
          for(const b of [-4.36,-3.19])B(frame,t+r*1.17,.53,b,.09,.81,.09);
          B(frame,t,.79,-3.78+r*.54,2.45,.14,.08);
        }
        B(industrial?steel:pine,t,.89,-3.78,2.79,.09,1.49);
        B(frame,t,.32,-3.81,2.42,.064,1.21);
      }
    }
    for(const s of [-1,1]){
      const a=3.97*s;
      if(p.collection||["archives","studio","office","gallery","architecture"].includes(id)){
        P("wooden_bookshelf_worn",a,0,-8.49,0,1.22);
        for(let j=0;j<23;j++) {
          const h=.21+rand()*.16;
          B([walnut,brass,steel,ink,rust][j%5],a-.67+j*.061,1.17+h/2,-8.28,.057,h,.19);
        }
      }
      if(!industrial)P("potted_plant_02",4.58*s,0,-1.19,s*.16,1.18);
    }
    const screen=(a,h,b,w,t)=>{
      B(iron,a,h,b,w+.21,t+.21,.16);B(black,a,h,b+.092,w+.082,t+.083,.063);
      B(streetColor,a+w*.44,h-t*.5-.066,b+.089,.061,.018,.027);
    };
    const litPanel=(a,h,b,w,t)=>B(lit(0x628198,.46),a,h,b,w,.04,t);
    const spindle=(a,h,b,axis,geo,m)=>{
      const o=new T.Mesh(geo,m);o.position.set(X(a),h,Z(b));detailed.add(o);
      motors.push({o,axis,detailed,p});
    };
    const manual=(a,b)=>P("binder_notebook",a,.94,b,.13);
    if(p.collection){
      const shelf=p.lot<0?-1:1;
      for(let j=0;j<4;j++){
        B(walnut,4.67*shelf,.72+j*.49,-5.96,.82,.076,2.13);
        for(let k=0;k<10;k++){
          B([steel,oak,white,ink,rust][(j+k)%5],4.52*shelf,.952+j*.49,-6.82+k*.193,.44,.343,.172);
        }
      }
      for(const a of [-1,1]){
        P("desk_lamp_arm_01",3.77*a,.94,-3.71,.57*a,1.02);
        B(steel,a*2.31,1.75,-8.63,.082,3.44,.29);
        B(streetColor,a*2.31,1.81,-8.44,.036,2.93,.027);
        for(let j=0;j<6;j++)B(j%3?white:pine,a*2.31,.951+.043*j,-3.88,.55,.04,.41,a*.094*j);
      }
      P(["classic_laptop","vintage_radio_transceiver","vintage_video_camera","boombox","filmstrip_projector_8mm"][p.lot+2],
        -2.85,.944,-3.93,.22,1.31);
      manual(2.92,-3.84);
    }else switch(id){
      case "lumber":
        for(let k=0;k<18;k++){
          const t=k%3;
          B(t===2?walnut:t?pine:oak,-2.99,.989+k*.078,-3.97,2.41+rand()*.17,.072,.79,.025*rand());
          if(k%4===3)B(iron,-2.99,.979+k*.078,-3.56,2.31,.027,.024);
        }
        for(let j=0;j<28;j++){
          if(j>=9&&j<=18)continue;
          const x=-4.47+j*.334;
          B([pine,oak,walnut][j%3],x,1.39,-8.53,.297,2.53+rand()*.93,.19,0,.14);
        }
        for(let k=0;k<9;k++)B(pine,2.78,.952+.046*k,-3.95,2.23,.039,.94,.051*rand());
        for(const a of [1.95,3.59])B(iron,a,1.61,-3.82,.12,1.34,.11);
        B(steel,2.79,2.23,-3.82,1.98,.21,.34);C(brass,2.78,1.78,-3.82,.13,.86);
        break;
      case "machine":
        P("old_drill_press",-2.97,.94,-3.93,-.29,1.43);
        P("vintage_hand_drill",-2.31,.94,-3.82,.21,1.11,half);
        P("adjustable_wrench",-3.55,.94,-3.67,.27,1.21,half);
        P("portable_welding_cart",2.83,.16,-3.92,-.42,1.26);
        for(let j=0;j<8;j++){
          const a=j<4?-4.23+j*.54:2.52+(j-4)*.54;
          C(steel,a,1.07,-8.43,.213,2.14);C(brass,a,2.22,-8.43,.103,.22);
          C(rust,a,1.67,-8.43,.219,.24);
        }
        spindle(-2.98,2.39,-3.9,"y",new T.TorusGeometry(.163,.022,8,17),brass);
        break;
      case "furniture":
        P("mid_century_lounge_chair",-3.01,.16,-3.93,.42,1.41);
        P("modern_arm_chair_01",3.51,.16,-4.02,-.36,1.19);
        P("modern_coffee_table_01",2.28,.16,-3.77,.22,1.2);
        P("ceramic_vase_01",2.27,.63,-3.73,.23,1.37);
        for(let j=0;j<7;j++)B([pine,walnut,oak][j%3],0,.135+j*.037,-7.82,2.99,.034,.66);
        break;
      case "architecture": case "studio":
        litPanel(-2.83,.963,-3.87,2.23,1.03);
        if(id==="architecture"){
          for(let j=0;j<9;j++){
            const h=.21+rand()*.48;
            B(j%2?white:pine,-3.68+j*.21,1+h/2,-3.97,.182,h,.55);
            for(let k=0;k<h/.093;k++)B(steel,-3.68+j*.21,1.04+k*.093,-3.684,.151,.027,.023);
          }
        }
        for(let j=0;j<6;j++)C(white,2+j*.17,1.02,-4.03,.076,.82,half,.06);
        P("classic_laptop",3.57,.94,-3.97,-.31);
        manual(2.49,-3.42);
        break;
      case "lighting":
        for(let j=0;j<8;j++){
          const a=(j%4)*.64-3.82+(j>=4?5.66:0),y=1.33+rand()*.96;
          C(brass,a,(y+3.89)*.5,-3.85,.019,3.89-y);
          P(j%3?"modern_ceiling_lamp_01":"lantern_chandelier_01",a,y,-3.85,0,.84);
          C(warm,a,y-.05,-3.85,.116,.062);G(a,y,-3.85,0xffab68,1.15,1.59,.72);
        }
        break;
      case "office": case "exchange":
        P("classic_laptop",-2.84,.944,-3.99,.27);manual(-3.57,-3.54);
        P("vintage_radio_transceiver",3.43,.942,-4.08,-.36,.92);
        for(const a of [-3.66,3.19])P("dining_chair_02",a,0,-4.84,.072,1.07);
        for(let j=0;j<16;j++)B(j%2?pine:white,2.33,.954+.018*j,-4.05,.64,.017,.46,.13*rand());
        P("standing_picture_frame_01",2.91,.95,-3.8,half,1.07);
        break;
      case "lab": case "robotics":
        for(const a of [-4.02,-2.54,2.54,4.02]){
          B(iron,a,1.62,-8.46,1.41,3.24,.81);
          for(let k=0;k<21;k++){
            B(steel,a,.18+k*.142,-8.01,1.32,.129,.092);
            B(k%3?streetColor:warm,a+.41,.18+k*.142,-7.949,.132,.023,.025);
          }
        }
        P("classic_laptop",2.71,.942,-3.93,-.21,1.24);
        P("industrial_microscope",3.72,.94,-3.91,-.29,1.12);
        if(id==="lab"){
          P("vintage_radio_transceiver",-3.69,.946,-3.77,.21,.92);
          C(steel,-2.66,1.28,-4.04,.07,.69);screen(-2.66,1.75,-4.04,1.27,.81);
          B(blue,-2.66,1.75,-3.91,1.14,.017,.019);
        }else{
          C(iron,-2.89,1.07,-3.91,.39,.27);
          B(rust,-3.13,1.61,-3.91,.28,1.21,.28,0,0,.49);
          B(brass,-2.92,2.27,-3.91,.23,1.09,.25,0,0,-1.23);
          C(steel,-3.38,2.119,-3.91,.239,.42,half);
          spindle(-2.45,2.39,-3.88,"z",new T.CylinderGeometry(.056,.07,.61,12),trim);
        }
        break;
      case "cinema": case "darkroom":
        P("filmstrip_projector_8mm",-2.83,.94,-4.01,Math.PI,1.99);
        P("vintage_video_camera",2.74,.952,-3.83,-.74,2.83);
        P("boombox",3.57,.942,-4.09,-.19);
        for(const a of [-3.34,-2.14,2.12,3.47])P("modern_arm_chair_01",a,0,-4.83,Math.PI,.8);
        for(let j=0;j<6;j++)B(ink,-4.03+j*.24,1.72,-8.39,.19,3.21,.18);
        break;
      case "garden":
        for(const s of [-1,1]){
          for(let j=0;j<4;j++){
            const a=s*(1.88+j*.62);
            P("potted_plant_02",a,.16,-3.91,.21*j,1.12+rand());
            P("planter_box_01",a,0,-8.37,.12);
            P("potted_plant_04",a,.42,-8.39,.28,1.72+rand());
            B(brass,a,2.06,-8.79,.044,4.12,.044);
          }
          for(let j=0;j<4;j++)B(steel,0,3.63-j*.09,-1.11-j*2.06,9.91,.042,.13);
        }
        P("garden_sprinkler_01",-2.61,.16,-3.18,.1,1.44);
        break;
      case "kitchen":
        for(const a of [-3.48,-2.7,-1.96]){
          P("electric_stove",a,.925,-3.91,.02,.72);
          P("pot_enamel_01",a,1.55,-3.94,.33,1.09);
        }
        P("wooden_cutting_board",2.99,.945,-4.01,0,2.23);
        for(let j=0;j<7;j++)P("food_apple_01",2.56+j*.144,1.034,-4+rand()*.22,.24*j,1.36);
        B(steel,-2.73,2.66,-3.91,3.11,.62,1.27);C(iron,-2.73,3.48,-3.91,.42,1.34);
        break;
      case "travel":
        P("vintage_suitcase",2.89,.94,-4.12,.084,1.16);
        P("classic_laptop",-2.43,.942,-4.09,.19);manual(-3.36,-3.77);
        break;
      default:
        P("vintage_video_camera",2.81,.942,-4.01,.21,2.13);
        for(let j=0;j<4;j++)P("standing_picture_frame_01",-3.49+j*.43,.945,-4.07,half+.083*j,1.58);
        P("filmstrip_projector_8mm",3.54,.94,-3.94,-.71,1.61);
    }
    // Dress the back of each room for its use. Keep the clear centre aisle
    // and the same safe standing distance for inspecting a saved reference.
    const wide=id==="cinema"||id==="studio"||id==="archives";
    const paper=["lumber","office","architecture","garden","travel","darkroom","kitchen"].includes(id);
    const folder=paper||p.collection&&p.street>0;
    if(id==="garden"){
      for(let j=0;j<12;j++){
        const a=-4.62+j*.84,b=-7.64+.13*Math.sin(j),y=2.17+.42*Math.sin(j*2);
        if(Math.abs(a)<1.7)continue;
        C(brass,a,(4.23+y)/2,b,.012,4.23-y);
        P("potted_plant_02",a,y-.31,b,.84*j,1.21+.53*rand());
        B(iron,a,y-.32,b,.45,.027,.39);
      }
      for(let k=0;k<6;k++)for(const a of [-4.74,4.74]){
        P("potted_plant_04",a,.049,-2.72-k*.793,k*.31,1.98+rand()*1.21);
      }
      for(let j=0;j<9;j++){
        B(steel,-4.32+j*1.08,4.04,-4.52,.051,.093,7.86);
        B(lit(0x90c4c1,.66),-4.32+j*1.08,4.12,-4.52,.98,.04,7.86);
      }
    }
    for(const a of [-1,1]){
      const x=3.51*a;
      if(["cinema","darkroom"].includes(id)){
        for(let j=-8;j<=8;j++){
          const f=.5+.5*Math.sin(j*2);
          B(j%2?ink:rust,x+(id==="cinema" ? .55*a : 0)+j*.174,1.98,-8.39+f*.13,.18,3.94,.22,.21*j);
        }
        for(let k=0;k<4;k++){
          B(iron,4.82*a,1.76,-2.1-1.58*k,.48,3.44,.94);
          B(streetColor,4.56*a,.19,-2.09-1.58*k,.042,.051,.69);
        }
        B(iron,x,1.211,-7.77,.72,2.42,.53);
        for(const y of [.56,1.39,1.98]){
          C(steel,x,y,-7.473,.27,.12,half);
          C(black,x,y,-7.399,.232,.041,half);
        }
      }
      if(id==="machine"||id==="lumber"){
        B(rust,a*4.81,1.98,-5.62,.28,3.96,.34);
        B(steel,a*4.81,3.82,-4.82,.33,.41,8.6);
        for(let k=0;k<3;k++){
          C(k===1?brass:iron,a*(3.13+k*.36),3.92,-4.69,.123,8.66,half);
          C(steel,a*1.93,1.81,-8.23+k*.23,.07,3.62);
        }
        P("tool_cart",a*3.12,0,-7.87,.25*a,1.08);
        P(a>0?"metal_toolbox":"small_oil_can_01",a*3.14,.785,-7.81,.45*a,1.32);
        B(brass,2.54*a,.007,-5.25,3.22,.008,.047);
        B(brass,.97*a,.007,-4.12,.047,.008,2.26);
      }
      if(["furniture","lighting"].includes(id)){
        for(let k=0;k<16;k++)B(k%3?oak:walnut,a*(1.86+k*.21),2.09,-8.67,.16,4.17,.24);
        B(ink,x,.106,-7.92,2.73,.215,1.12);
        P(a<0?"modern_arm_chair_01":"mid_century_lounge_chair",x,.217,-7.91,-a*.56,1.08);
        P("lantern_chandelier_01",x,2.16,-7.72,0,1.11);
        C(warm,x,2.41,-7.73,.086,.29);
        C(brass,x,3.542,-7.75,.013,1.38);
        G(x,2.41,-7.73,0xff9e4e,2,2.11,.51);
      }
      if(id==="kitchen"){
        for(let j=0;j<5;j++){
          B(walnut,x,.63+j*.643,-8.35,2.62,.087,.69);
          for(let k=0;k<8;k++){
            const t=x-1.082+k*.308,h=.21+rand()*.184;
            C(j%2?steel:pine,t,.68+j*.643+h*.5,-8.28,.126,h);
            C(j%3?brass:rust,t,.692+j*.643+h,-8.28,.13,.031);
          }
        }
        for(let j=0;j<6;j++){
          const y=3.25-.11*(j%2),b=-1.99-j*.66;
          C(iron,1.24*a,3.82,b,.011,.82);
          C(lit(0xff6828,2.4),1.24*a,y,b,.172,.482);
          for(const d of [-1,1])C(iron,1.24*a,y+d*.24,b,.162,.044);
          G(1.24*a,y,b,0xff7f3f,1.32,1.38,.39);
        }
      }
      if(["office","travel","exchange"].includes(id)){
        if(id!=="office"){
          for(let j=0;j<3;j++){
            B(steel,x,.65+j*.94,-8.48,2.69,.088,.72);
            for(let k=0;k<4;k++){
              const t=x-.96+k*.63;
              B(j%2?rust:ink,t,1.067+j*.94,-8.36,.582,.741,.62);
              B(brass,t,1.08+j*.94,-8.042,.294,.089,.025);
            }
          }
        }
        for(let j=0;j<17;j++)B(steel,4.93*a,1.27+j*.131,-4.68,.32,.046,5.96,0,0,.4*a);
        B(lit(0x92c0d1,.52),5.13*a,2.35,-4.68,.066,2.33,5.89);
        P("potted_plant_04",x,0,-7.439,.44,1.62);
      }
    }
    if(id==="architecture"||id==="studio"){
      for(const a of [-1,1]){
        for(let j=0;j<11;j++){
          const x=a*(3.28+j*.123),y=1.05+.031*Math.sin(j*4);
          C(white,x,y,-7.72,.056,2*y,0,.041*Math.sin(j*3));
          C(brass,x,1.13,-7.72,.059,.034);
        }
        B(walnut,a*3.9,.32,-7.76,1.54,.64,.43);
      }
    }
    const width=wide?4.85:2.78,height=wide?2.62:1.71;
    if(folder){
      B(walnut,0,1.94,-8.562,width+.31,height+.37,.17);
      B(pine,0,1.94,-8.448,width+.142,height+.164,.087);
      for(const a of [-1,1]){
        B(brass,a*.92,2.826,-8.36,.092,.23,.041);
        B(iron,a*.92,2.711,-8.331,.07,.087,.025);
      }
    }else screen(0,1.94,-8.53,width,height);
    for(let i=0;i<3;i++){
      const b=-3.32;
      const rear=i===2,local=rear?0:i===0?-2.72:2.72;
      const ht=rear?1.94:1.035;
      if(!rear){
        B(frame,local,.534,-2.73,.041,1.05,.091);
        B(frame,local,ht,-2.73,.66,.032,.5,0,.49);
        B(brass,local,ht-.115,-2.51,.66,.043,.053);
        B(iron,local,.035,-2.72,.33,.068,.31);
      }
      const pos=new V(X(local),rear?ht:1.21,Z(rear?-8.32:b));
      const eye=new V(X(local*.81),1.55,Z(rear?-5.86:-1.27));
      const print=[X(local),rear?ht:ht+.024,Z(rear?-8.386:-2.715),ry,rear?0:-half+.49,
        rear?width:.62,rear?height:.438];
      const bounds=new T.Box3().setFromCenterAndSize(pos,new V(rear?width+1.25:3.56,2.81,rear?1.17:2.38));
      let drawer;
      if(!rear&&(p.collection||["archives","office","exchange","studio","architecture","gallery","travel"].includes(id))){
        // A pull-out print tray attached to the front of the counter.
        const part=new T.Group();detailed.add(part);drawer={part,direction:d};
        B(walnut,local,.618,-2.865,1.39,.617,.341);
        B(iron,local,.722,-2.681,1.287,.327,.035);
        batch(part);
        B(pine,local,.69,-2.89,1.161,.046,.65);
        for(const a of [-1,1]){
          B(pine,local+.58*a,.75,-2.89,.041,.17,.66);
          B(brass,local+.16*a,.736,-2.478,.031,.036,.142);
          B(white,local+a*.247,.722,-2.79,.42,.016,.31,.08*a);
        }
        B(oak,local,.731,-2.541,1.232,.277,.061);
        B(brass,local,.736,-2.412,.378,.04,.04);
        B(white,local,.724,-2.815,.51,.013,.32,.13);
        for(let j=0;j<6;j++)B(ink,local-.047,.732,-2.946+j*.032,.323,.002,.007,.13);
        batch(detailed);
      }
      stations.push({id:id+"-"+i,place:id,name:p.jobs[i],eye,pos,print,bounds,screen:rear&&!folder,drawer});
    }
    batch(null);
  }
  elevations({...kit,lights});
  const player=new V();
  function update(pos,time){
    player.copy(pos);
    for(const {p,detailed} of groups){
      const dz=(pos.z-p.z)*p.side;
      detailed.visible=dz> -9.35&&dz<18&&Math.abs(pos.x-p.x)<16.9;
    }
    for(const m of motors)if(m.detailed.visible)m.o.rotation[m.axis]=time*1.6;
  }
  return {stations,groups,lights,update};
}
