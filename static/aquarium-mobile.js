/* Standalone mobile screensaver. Only this page loads the rig and atlas. */
import {swimmer,drawKoi,headBrush} from './aquarium-mobile-rig.js';
import {skullStyle} from './aquarium-skull-style.js';

const $=id=>document.getElementById(id);
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
const fish=[0,1,2,3].map(swimmer),atlas=new Image(),head=headBrush();
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const {max,min,cos,sin,exp}=Math;
const motes=Array.from({length:108},()=>[Math.random(),Math.random(),Math.random()]);
let width,height,ratio,ready=false,visible=!document.hidden,playing=!reduced.matches;
let speed,detail,transparency,focus=null,zoom=0,time=0,frame=0,last=0,fade;
let cadence=1000/30,deadline=0,slowFrames=0;

function resize(){
  width=max(1,canvas.clientWidth);
  height=max(1,canvas.clientHeight);
  // Bound the backing store even at 3x density, in either orientation.
  ratio=min(devicePixelRatio||1,2,Math.sqrt(850000/(width*height)));
  const w=Math.floor(width*ratio),h=Math.floor(height*ratio);
  if(canvas.width!==w||canvas.height!==h){
    canvas.width=1;canvas.height=h;canvas.width=w;
  }
  paint(0);
}

// Light shafts, short glints along the underside of the surface and drifting
// suspended particles. The deep water gradient lives in CSS under the canvas.
function surface(){
  // Cache the small wave field once. Two drifting reflections keep the
  // waterline moving without generating a full-screen texture each frame.
  const sheet=document.createElement('canvas');
  const w=sheet.width=640,h=sheet.height=108;
  const brush=sheet.getContext('2d'),pixels=brush.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const d=1/(.48+y/h),u=(x-w*.5)*.046*d,v=45*d;
    const ripple=sin(u+sin(v*.72)+.44*sin(u*3+v))+
      cos(v*.84+sin(u*.8+v*.27)+.32*cos(2*v-u))+.48*cos(2.4*u+v);
    const p=(y*w+x)*4;
    pixels.data[p]=119;pixels.data[p+1]=221;pixels.data[p+2]=248;
    pixels.data[p+3]=110*exp(-ripple*ripple*38)*(1-y/h)**2;
  }
  brush.putImageData(pixels,0,0);
  return sheet;
}
const glints=surface();
function water(){
  const beam=ctx.createLinearGradient(0,0,0,height*.72);
  beam.addColorStop(0,'#67edff');beam.addColorStop(1,'#4cbde200');
  ctx.fillStyle=beam;
  for(let j=0;j<18;j++){
    const x=(.38+.42*sin(j*27)+.028*sin(time*.13+j))*width;
    const dx=(x-width*.38)*1.32;
    const b=width*(.008+.038*(1+cos(j*4)));
    ctx.globalAlpha=.006+.008*(1+sin(time*.31+j));
    ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+b,0);
    ctx.lineTo(x+dx+2*b,height*.72);ctx.lineTo(x+dx,height*.72);ctx.fill();
  }
  const sea=min(height*.184,width*.24);
  ctx.globalAlpha=.42;
  ctx.drawImage(glints,width*(-.19+.12*sin(time*.076)),0,width*1.38,sea);
  ctx.globalAlpha=.24;
  ctx.drawImage(glints,width*(-.26+.17*cos(time*.107)),0,width*1.5,sea*.71);
  ctx.fillStyle='#b6f5ff';
  for(const [x,y,r] of motes){
    ctx.globalAlpha=(.12+.37*r)*(.75+.25*sin(time*.81+x*142));
    ctx.beginPath();
    ctx.arc((x*width+18*sin(r*38+time*.14)+width)%width,
      ((y+time*(.002+.004*r))%1)*height,.32+.92*r**4,0,Math.PI*2);
    ctx.fill();
  }
}

function paint(dt){
  if(!ready||!visible)return;
  time+=dt*speed;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,width,height);
  water();
  for(const koi of fish)koi.advance(dt*speed,width,height);
  fish.sort((a,b)=>a.z-b.z);
  for(const koi of fish){
    const tracked=koi===focus;
    const alpha=(1-transparency)*(tracked?1:(.83+.14*koi.z)*(1-zoom));
    if(alpha<.002)continue;
    const scale=tracked?koi.scale+(min(width*.91,height*1.68)/1000-koi.scale)*zoom:koi.scale;
    const dx=tracked?(width*.5-koi.cx)*zoom:0,dy=tracked?(height*.5-koi.cy)*zoom:0;
    const x=koi.x+dx+(koi.x-koi.cx)*(scale/koi.scale-1);
    const y=koi.y+dy+(koi.y-koi.cy)*(scale/koi.scale-1);
    ctx.save();ctx.translate(x,y);ctx.rotate(koi.pitch);ctx.scale(scale,scale);
    ctx.save();ctx.translate(koi.joints[14].x,0);ctx.scale(1.86,1);
    const halo=ctx.createRadialGradient(0,0,0,0,0,260);
    halo.addColorStop(0,'#65eaff');halo.addColorStop(1,'#46bbee00');
    ctx.globalAlpha=alpha*.21;ctx.fillStyle=halo;
    ctx.fillRect(-260,-260,520,520);ctx.restore();
    drawKoi(ctx,koi,head,atlas,detail,alpha);
    ctx.restore();
  }
}

function tick(now){
  frame=requestAnimationFrame(tick);
  if(now+1<deadline)return;
  const dt=last?min(.09,(now-last)/1000):0;
  last=now;
  deadline=max(now-cadence*.5,deadline)+cadence;
  if(focus)zoom+=((following?1:0)-zoom)*(1-exp(-dt*5));
  if(zoom<.002&&!following){focus=null;zoom=0;}
  const start=performance.now();
  paint(dt);
  // Back off after sustained load, not a single expensive rotation.
  slowFrames=max(0,slowFrames+(performance.now()-start>24?1:-1));
  if(slowFrames>=4)cadence=50;
}
function schedule(){
  cancelAnimationFrame(frame);
  last=deadline=0;
  if(visible&&playing&&ready)frame=requestAnimationFrame(tick);
}
function reveal(show=true){
  clearTimeout(fade);
  document.body.classList.toggle('quiet',!show);
  if(show&&playing&&$('options').hidden)fade=setTimeout(()=>reveal(false),4200);
}
function controls(open){
  $('options').hidden=!open;
  $('adjust').setAttribute('aria-expanded',String(open));
  $('hint').hidden=open;
  reveal();
}
function play(on){
  playing=on;
  $('play').setAttribute('aria-label',on?'Pause':'Play');
  $('play').querySelector('path').setAttribute('d',on?'M8 5v14M16 5v14':'M7 5L18 12 7 19Z');
  schedule();wake();reveal();
}
let following=false;
function follow(koi){
  following=!!koi;
  if(koi)focus=koi;
  if(!playing||reduced.matches){zoom=+following;focus=koi;paint(0);}
  $('label').textContent=koi?koi.profile.name:'Midnight koi';
  $('hint').textContent=koi?'Tap to return to all four':'Tap a koi to follow';
  reveal();
}
$('play').onclick=()=>play(!playing);
$('adjust').onclick=()=>controls($('options').hidden);
canvas.onclick=e=>{
  if(!$('options').hidden)return controls(false);
  if(following)return follow(null);
  for(let i=fish.length-1;i>=0;i--){
    if(fish[i].hit(e.clientX,e.clientY))return follow(fish[i]);
  }
  reveal(document.body.classList.contains('quiet'));
};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(!$('options').hidden)controls(false);
    else if(following)follow(null);
    else reveal();
  }
});
document.querySelector('nav').onfocusin=()=>reveal();
if(location.protocol==='file:')$('exit').hidden=true;
else if(document.referrer.startsWith(location.origin+'/')&&history.length>1){
  $('exit').onclick=e=>{e.preventDefault();history.back();};
}

let lock=null,keepAwake=false;
async function wake(){
  if(!keepAwake||!visible||!playing){
    const previous=lock;
    lock=null;
    if(previous)previous.release().catch(()=>{});
  }else if(!lock){
    try{
      const token=await navigator.wakeLock.request('screen');
      if(!visible||!playing||!keepAwake||lock){await token.release();return;}
      lock=token;
      token.onrelease=()=>{
        if(lock===token){
          lock=null;
          if(!document.hidden)keepAwake=false;
          $('awake').setAttribute('aria-pressed','false');
        }
      };
    }catch{
      keepAwake=false;
      $('hint').textContent='Keep awake unavailable';
    }
  }
  $('awake').setAttribute('aria-pressed',String(!!lock));
}
$('awake').hidden=!navigator.wakeLock;
$('awake').onclick=()=>{
  keepAwake=!keepAwake;
  if(!playing&&keepAwake)play(true);
  else wake();
  $('hint').textContent=keepAwake?'Keeping the screen awake':'Using normal screen timeout';
  reveal();
};
function visibility(show){
  if(visible===show)return;
  visible=show;
  if(show)resize();
  schedule();wake();
}
document.addEventListener('visibilitychange',()=>visibility(!document.hidden));
addEventListener('pagehide',()=>visibility(false));
addEventListener('pageshow',()=>visibility(!document.hidden));
addEventListener('resize',resize);
canvas.addEventListener('contextrestored',resize);
skullStyle($('options'),(d,s,t)=>{
  detail=d;speed=s;transparency=t;
  if(!playing)paint(0);
},'picker');
atlas.onload=()=>{ready=true;resize();play(playing);};
atlas.onerror=()=>{$('hint').textContent='Could not load the koi. Reload to try again.';reveal();clearTimeout(fade);};
atlas.src='./aquarium/mobile-heads.webp';
