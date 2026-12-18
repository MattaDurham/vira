/* Individual cruise, stroke and breathing rhythms for Midnight koi. */
const {sin,cos,exp}=Math;

export const profiles=[
  {name:'Pearl',neck:218,end:779,count:36,depth:1,fin:1.17,fork:139},
  {name:'Mist',neck:207,end:807,count:36,depth:.9,fin:.95,fork:116},
  {name:'Moon',neck:229,end:793,count:36,depth:1.07,fin:1.03,fork:131},
  {name:'Reed',neck:201,end:748,count:36,depth:.94,fin:1.32,fork:151},
];

// Stroke bands stay disjoint even under load. A pair can briefly pass
// through the same pose, but can't hold the same tail cadence.
export const tracks=[
  {length:1.53, y:1.095,z:.12,  radius:.53,skew: .17,start: .43, travel:.168,stroke:3.43,phase:.33, rise:.451,breath: .83},
  {length:1.42, y:1.52, z:-.16, radius:.61,skew:-.23,start:3.79, travel:.227,stroke:4.95,phase:2.54,rise:.607,breath:1.07},
  {length:1.11, y:.628, z:-.25, radius:.49,skew:-.08,start:-.671,travel:.198,stroke:4.14,phase:5.28,rise:.513,breath: .94},
  {length:.956, y:.238, z:-.035,radius:.44,skew: .26,start:2.41, travel:.269,stroke:5.91,phase:1.36,rise:.72, breath:1.21},
];

export function createSwim(i){
  const {start,travel,stroke,phase,rise,breath}=tracks[i];
  let age=0,cycle=i*1.69+.43,depthPhase=i*2.32,secondary=start*2.1;
  let reaction=0,delay=0;
  // Each glide has a different duration and strength. Vary the tempo
  // continuously so a faster burst never snaps the joints to a new phase.
  return {
    angle:start,phase,breathing:i*.69,
    tap(distance){
      reaction=exp(-distance*distance*4.5);
      delay=.036+i*.019+distance*.31;
    },
    advance(dt,turn,arc){
      age+=dt;
      delay-=dt;
      const alarm=delay<0?reaction*(1-exp(delay*9)):0;
      if(delay<0)reaction*=exp(-dt*(1.41+.21*i));
      const drift=sin(age*(.217+.026*i)+start);
      cycle+=dt*(.78+i*.139)*(.98+.23*drift+.11*sin(age*.373+secondary));
      const burst=Math.max(0,sin(cycle)+.26*sin(secondary+.47*cycle));
      const effort=.23+burst*(.58+.12*drift)+alarm*.75;
      this.angle+=dt*travel*(.74+.36*effort+.105*drift)*arc;
      this.phase+=dt*stroke*(1+.043*Math.tanh(2*effort+turn-1.5)+.028*drift);
      this.breathing+=dt*breath*(.91+effort*.16);
      this.power=.055+.68*effort+.25*turn;
      depthPhase+=dt*rise*(.87+.22*effort+.17*drift);
      secondary+=dt*(.64+.123*i+.09*sin(cycle*.39));
      this.bob=(i===0?.074:.049)*sin(depthPhase)+.019*sin(secondary);
      this.pitch=.102*cos(depthPhase)+.062*cos(secondary);
      this.roll=.062*sin(secondary+.32*cycle);
    },
  };
}
