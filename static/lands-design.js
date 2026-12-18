/* Shared millimetre model for the project editor and the physical model table. */
import * as T from "./vendor/three.module.js";

const colors={pine:0xf2ce86,oak:0xad7547,walnut:0x653829,steel:0x929ba9,glass:0x7bb7cc,concrete:0xb2b3ad};
export const materials=Object.keys(colors);
export function build(members,selected=-1){
  const root=new T.Group(),parts=new T.Group();
  root.add(parts);
  for(const [i,p] of members.entries()){
    const glass=p.material==="glass",steel=p.material==="steel";
    const m=new T.MeshStandardMaterial({color:colors[p.material],roughness:steel||glass?.19:.61,
      metalness:steel?.72:0,transparent:glass,opacity:glass?.48:1});
    const mesh=new T.Mesh(new T.BoxGeometry(...p.dimensions),m);
    mesh.position.fromArray(p.center);
    mesh.rotation.set(...p.rotation.map(T.MathUtils.degToRad));
    if(selected===i){
      mesh.add(new T.LineSegments(new T.EdgesGeometry(mesh.geometry),new T.LineBasicMaterial({color:0xffdf88})));
    }
    parts.add(mesh);
  }
  if(members.length){
    const box=new T.Box3().setFromObject(parts);
    parts.position.copy(box.getCenter(new T.Vector3())).negate();
    root.scale.setScalar(1/box.getSize(new T.Vector3()).length());
  }
  return root;
}
export function release(obj){
  obj?.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  obj?.removeFromParent();
}
export function modelView(canvas){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(37,1,.01,20);
  const sun=new T.DirectionalLight(0xffddab,2.6);
  sun.position.set(-3,4,2);
  scene.add(sun,new T.HemisphereLight(0xdfefff,0x918d91,1.92));
  let obj,yaw=.64,tilt=.43,zoom=1,drag;
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
    camera.position.set(Math.sin(yaw)*Math.cos(tilt),Math.sin(tilt),Math.cos(yaw)*Math.cos(tilt))
      .multiplyScalar(1.74*zoom/Math.min(1,camera.aspect));
    camera.lookAt(0,0,0);renderer.render(scene,camera);
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,tilt];};
  canvas.onpointermove=e=>{
    if(!drag)return;
    yaw=drag[2]-(e.clientX-drag[0])*.012;tilt=T.MathUtils.clamp(drag[3]+(e.clientY-drag[1])*.012,-1.54,1.54);
    draw();
  };
  canvas.onpointerup=canvas.onpointercancel=()=>drag=null;
  canvas.onwheel=e=>{e.preventDefault();zoom=T.MathUtils.clamp(zoom+Math.sign(e.deltaY)*.1,.38,3);draw();};
  const observer=new ResizeObserver(draw);observer.observe(canvas);
  return {
    show(members,index){release(obj);obj=build(members,index);scene.add(obj);draw();},
    stop(){observer.disconnect();release(obj);renderer.dispose();renderer.forceContextLoss();}
  };
}
