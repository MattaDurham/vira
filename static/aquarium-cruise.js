/* Cruising and banking for desktop koi with a travelling bend down the spine. */
import {createSwimmer,createFinTaskController,finPhaseRate,waterFlow} from './aquarium-motion.js?v=92';
import {tankCenterZ} from './aquarium-space.js?v=90';

const limit=(x,m=1)=>Math.max(-m,Math.min(m,x));
const ease=(x,target,rate,dt)=>x+(target-x)*-Math.expm1(-rate*dt);
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));

export function createCruiser(random,{home,turnControllerFactory}){
  const base=createSwimmer(random,{turnControllerFactory}),{fish:f}=base;
  const fins=createFinTaskController(),offset=home.phase,tempo=1+offset*.09;
  let others,cursor,interest,alarm,away,pace,remaining;
  function reset(){
    base.reset();
    Object.assign(f,home,fins.reset(),{speed:.2,forwardSpeed:.2,stroke:.7,muscle1:.7,muscle2:.7,muscle3:.7});
    const horizontal=f.speed*Math.cos(f.pitch);
    f.vx=-horizontal*Math.cos(f.yaw);f.vz=horizontal*Math.sin(f.yaw);
    others=[];cursor=null;interest=alarm=away=0;pace=.24;remaining=2+offset;
  }
  reset();

  function tick(dt){
    f.age+=dt;
    const t=f.age*tempo;
    interest*=Math.exp(-dt*.58);alarm*=Math.exp(-dt*2.3);
    if((remaining-=dt)<=0){pace=.16+.15*random();remaining=3+random()*6;}

    // Follow a slowly changing current around the pool. Sample ahead of
    // the centre of mass to initiate a bend before reaching the bank.
    const radius=1.03+.16*Math.sin(.28*t+offset);
    const depth=.47+.08*Math.sin(.36*t+offset*2);
    const u=(f.x+.49*f.vx)/radius,v=(f.z+.49*f.vz-tankCenterZ)/depth;
    const radial=limit(1-u*u-v*v)*1.45;
    let x=radius*(-v+radial*u),z=depth*(u+radial*v);
    let level=home.y+.115*Math.sin(.48*t+offset)+.055*Math.sin(.84*t);
    if(cursor){
      x+=interest*limit(cursor.x-f.x)*.8;
      z+=interest*limit(cursor.z-f.z)*.44;
      level+=interest*limit(cursor.y-level,.32);
    }
    for(const other of others){
      const dx=f.x-other.x+.7*(f.vx-other.vx),dz=f.z-other.z+.7*(f.vz-other.vz);
      const dy=f.y-other.y;
      const weight=Math.max(0,1-(dx*dx*.64+dz*dz+dy*dy*2.4)/.58);
      x+=dx*weight;z+=dz*weight;level+=Math.sign(dy)*weight*.21;
    }
    const error=wrap(Math.atan2(z,-x)-f.yaw+alarm*away);
    const turn=limit(error*2.7,1.07+.18*alarm);
    const rate=ease(f.yawRate,turn,4.4,dt);
    f.yawAcceleration=(rate-f.yawRate)/dt;f.yawRate=rate;
    f.pitchRate=ease(f.pitchRate,(limit((level-f.y)*1.12,.31)-f.pitch)*2.6,4,dt);
    f.bankRate=ease(f.bankRate,(-rate*.20-f.bank)*3.2,5,dt);
    f.yaw=wrap(f.yaw+rate*dt);f.pitch+=f.pitchRate*dt;f.bank+=f.bankRate*dt;
    // Transport changes of heading down the flexible trunk. Subtract the
    // unwrapped head increment first so the tail keeps its world heading.
    for(const [prefix,speed] of [['yawLag',rate],['pitchLag',f.pitchRate],['bankLag',f.bankRate]]){
      let previous=0;
      for(let i=1;i<=3;i++){
        const key=prefix+i;
        previous=f[key]=ease(f[key]-speed*dt,previous,5.1-i*.76,dt);
      }
    }
    const bend=Math.abs(rate);
    const effort=limit(.61+.34*Math.sin(1.61*t+offset+.56*Math.sin(t*.6))+.24*bend+.55*alarm);
    f.stroke=ease(f.stroke,effort,5,dt);
    f.drive=ease(f.drive,pace+.17*alarm,3,dt);
    f.muscle1=ease(f.muscle1,f.stroke,11,dt);
    f.muscle2=ease(f.muscle2,f.muscle1,10,dt);
    f.muscle3=ease(f.muscle3,f.muscle2,9,dt);
    f.phase+=dt*2*Math.PI*(.36+.58*f.stroke+.32*alarm)*tempo;
    f.finPhase+=finPhaseRate(f)*dt;
    f.finSteer=rate;f.pitchFin=f.pitchRate*.56;f.maneuver=rate;
    f.brake=ease(f.brake,limit(bend*.57),3,dt);
    Object.assign(f,fins.sample({age:f.age,turn:rate,yawError:error,steeringMode:'trim',yawRate:rate,stopping:f.brake,mode:'swim'}));

    // Acceleration follows the loaded tail. Gliding retains momentum while
    // lateral velocity decays faster than forward speed.
    const power=f.muscle3*(1+.13*Math.sin(2*f.phase-1));
    const thrust=f.drive*(.46+.87*power)/(1+.38*bend);
    f.forwardSpeed=ease(f.forwardSpeed,thrust,alarm*4+1.55,dt);
    const horizontal=f.forwardSpeed*Math.cos(f.pitch),flow=waterFlow(f,f.age);
    f.vx=ease(f.vx,-horizontal*Math.cos(f.yaw)+flow.x,7,dt);
    f.vy=ease(f.vy,f.forwardSpeed*Math.sin(f.pitch)+flow.y,6,dt);
    f.vz=ease(f.vz,horizontal*Math.sin(f.yaw)+flow.z,7,dt);
    f.speed=Math.hypot(f.vx,f.vy,f.vz);
    f.x+=dt*f.vx;f.y+=dt*f.vy;f.z+=dt*f.vz;
  }
  return {fish:f,reset,contain:base.contain,footprint:base.footprint,
    neighbors(snapshot){others=snapshot;},
    follow(point){cursor=point;interest=point?1:0;},
    flick(point){
      if(!point)return;
      const dx=f.x-point.x,dz=f.z-point.z;
      alarm=1/(1+.9*Math.hypot(dx,f.y-point.y));
      away=limit(wrap(Math.atan2(dz,-dx)-f.yaw),1.3);
    },
    step(seconds,onTick){
      if(!Number.isFinite(seconds)||seconds<=0)return;
      const elapsed=Math.min(seconds,.25),count=Math.ceil(elapsed*120-1e-9);
      for(let i=0;i<count;i++){tick(elapsed/count);onTick?.(f);}
    },
    get behavior(){return {...base.behavior,intent:alarm>.1?'escape':interest>.1?'curious':'cruise',gait:f.stroke<.42?'coast':'stroke'};},
  };
}
