/* Single-scattering water, integrated along the actual camera ray to scene
 * depth. The participating medium shares the aquarium's metre coordinates. */
import {PostProcessing,Vector2,LinearMipmapLinearFilter,HalfFloatType} from './vendor/three.webgpu.js';
import {waterAbsorption,waterScattering} from './aquarium-water.js?v=90';
import {waterMin,waterMax} from './aquarium-space.js?v=90';
import {Fn,Loop,pass,rtt,screenUV,uniform,
  getViewPosition,vec2,vec3,vec4,float,min,max,exp,pow,select,sin,screenSize} from './vendor/three.tsl.js';

export function waterOptics(renderer,scene,camera,waves,clock,habitat){
  const scenePass=pass(scene,camera);
  // Full-screen passes use their own orthographic camera. Bind the actual
  // aquarium camera explicitly, including its changing orbit and projection.
  const origin=uniform(camera.position),cameraFrame=uniform(camera.matrixWorld),projectionInverse=uniform(camera.projectionMatrixInverse);
  const image=scenePass.getTextureNode('output'),depth=scenePass.getTextureNode('depth');
  // WebGPU multisampled attachments cannot carry mip levels. Downsample
  // the resolved frame separately so fine bones still get silhouette AA.
  const glow=waves?rtt(image,1,1,{type:HalfFloatType,depthBuffer:false,
    generateMipmaps:true,minFilter:LinearMipmapLinearFilter}):null;
  function resize(){
    glow?.setSize(Math.max(1,Math.floor(renderer.domElement.width/2)),Math.max(1,Math.floor(renderer.domElement.height/2)));
  }
  resize();
  const absorption=vec3(...waterAbsorption),scattering=vec3(...waterScattering);
  const extinction=absorption.add(scattering);
  const boxMin=vec3(...waterMin),boxMax=vec3(...waterMax);
  const lights=[
    {position:vec3(.1,1.70,.4),radiance:vec3(8,7.44,6.56)},
    {position:vec3(1,1.60,-.8),radiance:vec3(2.5,3.6,4.0)},
  ];
  const inverseDirection=Fn(([direction])=>select(direction.greaterThanEqual(0),vec3(1),vec3(-1)).div(max(direction.abs(),vec3(.00001))));
  const tap=uniform(new Vector2()),tapTime=uniform(-10);
  const output=Fn(()=>{
    let color=image,glint=vec3(0);
    if(waves){
      // A tap disturbs just the glass-facing layer. Distances are measured
      // in viewport heights so the ring stays circular after resizing.
      const aspect=vec2(screenSize.x.div(screenSize.y),1);
      const delta=screenUV.sub(tap).mul(aspect),radius=delta.length();
      const age=clock.sub(tapTime),front=radius.sub(age.mul(.43));
      const amplitude=sin(front.mul(145)).mul(exp(front.mul(front).mul(-280).sub(age.mul(1.9)))).mul(.007);
      glint=vec3(.42,.86,.94).mul(amplitude.abs()).mul(1.9);
      color=image.sample(screenUV.add(delta.div(max(radius,.001)).div(aspect).mul(amplitude)));
    }
    const view=getViewPosition(screenUV,depth.r,projectionInverse);
    const destination=cameraFrame.mul(vec4(view,1)).xyz;
    const direction=destination.sub(origin).normalize();
    const inverse=inverseDirection(direction);
    const t0=boxMin.sub(origin).mul(inverse),t1=boxMax.sub(origin).mul(inverse);
    const entry=min(t0,t1),exit=max(t0,t1);
    const begin=max(max(entry.x,entry.y),max(entry.z,0));
    const finish=min(min(exit.x,exit.y),min(exit.z,destination.sub(origin).length()));
    const length=max(finish.sub(begin),0);
    const samples=waves?8:12,step=length.div(samples);
    const integral=vec3(0).toVar();
    Loop(samples,({i})=>{
      const travelled=float(i).add(.5).mul(step);
      const sample=origin.add(direction.mul(begin.add(travelled)));
      if(waves){
        // Integrate refracted sunlight up to the visible geometry, so
        // nearer fish occlude the shafts and distant ones recede into haze.
        const incoming=waves.shaft(sample).mul(.28).add(vec3(.001,.004,.010));
        integral.addAssign(incoming.mul(exp(extinction.mul(travelled).negate())).mul(step));
        return;
      }
      for(const light of lights){
        const towards=light.position.sub(sample),distance=towards.length(),incident=towards.div(distance);
        const lightInverse=inverseDirection(incident);
        const boundary=max(boxMin.sub(sample).mul(lightInverse),boxMax.sub(sample).mul(lightInverse));
        const lightPath=max(min(min(boundary.x,boundary.y),min(boundary.z,distance)),0);
        // Henyey-Greenstein phase function (g=.4): light scatters more strongly
        // forward, so the back rim reveals the volume without a painted beam.
        const cosine=incident.dot(direction);
        const phase=float(.84/(4*Math.PI)).div(pow(float(1.16).sub(cosine.mul(.8)),1.5));
        const incoming=light.radiance.div(distance.mul(distance).add(.25)).mul(exp(extinction.mul(lightPath).negate()));
        const outgoing=exp(extinction.mul(travelled).negate());
        integral.addAssign(scattering.mul(incoming).mul(phase).mul(outgoing).mul(step));
      }
    });
    if(waves){
      integral.mulAssign(habitat.scatter);
      // Two scales of optical scatter from the luminous mesh. Filter
      // before thresholding to avoid copying individual lines into the halo.
      const near=glow.sample(screenUV).level(1.5).rgb;
      const far=vec3(0).toVar();
      for(const [x,y] of [[-10,-10],[10,-10],[-10,10],[10,10]]){
        far.addAssign(glow.sample(screenUV.add(vec2(x,y).div(screenSize))).level(3.45).rgb.mul(.25));
      }
      const halo=near.mul(.115).add(far.mul(.155)).add(glow.sample(screenUV).level(4.8).rgb.mul(.095));
      integral.addAssign(halo.mul(habitat.wire));
    }
    return vec4(color.rgb.add(integral).add(glint),color.a);
  })();
  const processing=new PostProcessing(renderer,output);
  // r179's PostProcessing has no dispose method. Its quad material is owned
  // by this instance; the shared full-screen geometry belongs to Three.js.
  return {
    resize,
    tap(point){tap.value.set(point.x,point.y);tapTime.value=clock.value;},
    prepare:()=>processing.renderAsync(),
    render:()=>processing.render(),
    dispose:()=>{glow?.renderTarget.dispose();glow?._quadMesh.material.dispose();scenePass.dispose();processing._quadMesh.material.dispose();},
  };
}
