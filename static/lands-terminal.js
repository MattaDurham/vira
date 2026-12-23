/* A left forearm, glove and wrist computer in camera space. The search form
   shares the screen's projected size, including after a viewport resize. */
import * as T from "./vendor/three.module.js";
import {casting} from "./lands-miniatures.js";
import {deskPosition} from "./lands-archive.js";

const cloth=0x365357,rib=0x20353a,leather=0x633f2b,palm=0x392c24,metal=0xb87c43,
  steel=0x4a6264,rubber=0x101a1b,ivory=0xe5c792;
function forearm({box:b,ball:s,drum:c}){
  const axis=(color,x,y,z,r,h,tip=r)=>c(color,x,y,z,r,h,tip,0,0,-Math.PI/2);
  axis(cloth,-1.94,-.04,-.365,.46,3.76,.265);
  for(let i=0;i<7;i++)axis(i%2?cloth:rib,-.91-i*.042,-.04,-.315,.373+i*.003,.046);
  for(let i=0;i<3;i++)axis(rib,-1.55+.14*i,-.04,-.315,.412-i*.012,.055);
  axis(leather,.05,-.031,-.35,.288,1.65,.232);
  // Thumb comes off the near edge, fingers curl towards the palm.
  s(leather,1.042,.005,-.32,.448,.314,.195);
  s(palm,1.025,-.153,-.334,.344,.186,.178);
  for(let i=0;i<4;i++){
    const y=.248-i*.15,length=[.21,.259,.244,.202][i],x=1.316-.043*Math.abs(1.5-i);
    s(leather,x,y,-.281,.155,.091,.099);
    s(leather,x+length*.76,y,-.312,length,.082,.083,0,.36);
    s(palm,x+length*1.43,y,-.439,.133,.076,.078,0,1.14);
    s(palm,x+length*1.31,y,-.554,.099,.074,.066,0,-.93);
    b(metal,x+.058,y,-.192,.08,.096,.017);
  }
  s(leather,1.039,-.296,-.267,.227,.114,.113,0,0,-.54);
  s(palm,1.272,-.37,-.306,.163,.096,.094,0,.47,.14);
  for(const a of [-1,1]){
    axis(rubber,.51*a,0,-.31,.347,.212);
    axis(metal,.53*a,0,-.31,.352,.033);
    b(steel,.54*a,0,-.154,.218,.8,.205);
  }
  b(rubber,0,0,-.12,1.39,.971,.195);
  b(metal,0,0,-.062,1.33,.918,.115);
  b(rib,0,0,-.022,1.245,.862,.08);
  b(rubber,0,0,.02,1.043,.683,.024);
  for(const a of [-1,1]){
    for(const y of [-.369,.369]){
      c(ivory,a*.562,y,.021,.031,.02,.031,Math.PI/2);
      b(palm,a*.562,y,.033,.037,.007,.002,0,0,a*.55);
    }
    for(let j=0;j<6;j++)b(steel,a*.569,.21-j*.083,.02,.059,.032,.021);
  }
  for(let i=0;i<4;i++)b(i?metal:0x66edad,-.185+i*.123,-.381,.024,.084,.025,.019);
  for(let i=0;i<3;i++)b(i===1?0xc55528:metal,.699,.203-i*.21,-.067,.076,.136,.121);
}

export function terminalView(scene,camera,reduced){
  let arm,display,mode,progress=0;
  function begin(form,desk,pos){
    mode=desk?"desk":"wrist";display=form;progress=reduced?1:0;
    if(desk){
      const [x,z]=deskPosition(desk.id),[a,b]=desk.point(x,z+1.21);
      pos.set(a,1.61,b);
      return desk.side===1?0:Math.PI;
    }
    if(!arm){
      arm=new T.Mesh(casting(forearm),new T.MeshStandardMaterial({
        vertexColors:true,roughness:.64,metalness:.12,emissive:0x120e0b
      }));
      // Keep the device in front of a nearby counter without losing the
      // depth ordering between the glove, sleeve, case and metalwork.
      arm.material.onBeforeCompile=shader=>{
        shader.vertexShader=shader.vertexShader.replace("#include <project_vertex>",
          "#include <project_vertex>\n gl_Position.z = gl_Position.z*.046 - gl_Position.w*.95;");
      };
      arm.renderOrder=990;arm.frustumCulled=false;
      scene.add(arm);
    }
    arm.visible=true;
  }
  function end(){
    if(arm)arm.visible=false;
    if(display)display.style.removeProperty("transform");
    mode=display=null;
  }
  function update(dt,w,h){
    if(!display)return;
    progress=Math.min(1,progress+dt*3.9);
    const wrist=mode==="wrist",rise=1-T.MathUtils.smootherstep(progress,0,1);
    const width=Math.min(w*(wrist?Math.min(.75,Math.max(.327,290/w)):.8),h*(wrist?.7:1.16),wrist?540:820);
    const dy=wrist?rise*h*.82:0;
    const dx=wrist&&w>800?-w*.035:0;
    display.style.width=width+"px";
    display.style.transform="translate(calc(-50% + "+dx+"px),calc(-50% + "+dy+"px))";
    if(!wrist){
      camera.fov=2*Math.atan(h/(2*width*1.195))*180/Math.PI;
    }else{
      const scale=2*Math.tan(camera.fov*Math.PI/360)*.46/h;
      arm.quaternion.copy(camera.quaternion);
      arm.position.set(dx*scale,-dy*scale,-.46-.032*width*scale).applyQuaternion(camera.quaternion).add(camera.position);
      arm.scale.setScalar(width*scale);
      arm.rotateZ(-.37*rise);
    }
    return progress<1;
  }
  return {begin,end,update,get active(){return !!mode;}};
}
