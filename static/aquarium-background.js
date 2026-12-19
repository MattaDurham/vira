/* The aquarium runs in its own document; the desktop retains focus, gestures
 * and every window. This adapter owns only the frame and its message bridge. */
import {skullStyle} from './aquarium-skull-style.js';
export function create({node,specimens=false,styleHost,canInteract,onMessage,look='natural',habitat,motion=false}){
  const document=node.ownerDocument,window=document.defaultView,origin=window.location.origin;
  const page=specimens?'/aquarium-specimens.html':'/aquarium-benchmark.html';
  let clearStyle,contextControls,dismissing=false;
  if(specimens&&styleHost){
    const shortcut=document.createElement('div');
    shortcut.id='midnight-koi-controls';
    const picker=skullStyle(styleHost,undefined,'picker');
    const menu=skullStyle(shortcut,undefined,'desktop');
    contextControls=()=>{menu.show();return shortcut;};
    // A click outside the menu dismisses it without releasing the camera.
    const beforeDismiss=()=>{dismissing=shortcut.isConnected;};
    document.addEventListener('pointerdown',beforeDismiss,true);
    clearStyle=()=>{
      document.removeEventListener('pointerdown',beforeDismiss,true);
      picker.dispose();menu.dispose();shortcut.remove();
    };
  }
  const frame=document.createElement('iframe');
  frame.className='aquarium-background-frame';frame.title='Aquarium desktop background';
  frame.tabIndex=-1;frame.setAttribute('aria-hidden','true');frame.style.opacity='1';
  // Chrome may deprioritize loading in a fully transparent frame. Keep it
  // paintable and cover its startup document with the desktop's static plate.
  const cover=document.createElement('div');cover.className='aquarium-background-cover';
  cover.setAttribute('aria-hidden','true');cover.style.backgroundImage='inherit';
  // The opaque tank covers the desk's still photo, which decodes to about
  // 33 MB, so the photo is let go while the tank runs and put back when it ends.
  const still=node.style.backgroundImage;
  let closed=false,ready=false,configurable=false,attention=false;
  let requestedMotion=motion===true,currentLook=look==='wireframe'?'wireframe':'natural';
  // Shader compilation may wait for animation callbacks, which browsers
  // suspend in hidden tabs. Keep the same one-minute budget in visible time.
  let remaining=60000,visibleSince=null,timeout=null,timeoutEpoch=0;
  const stages={'module-loading':'loading the renderer','module-ready':'starting the renderer',data:'loading swim data',
    renderer:'starting the GPU',textures:'loading materials',model:'loading the koi',rig:'preparing the rig',
    compile:'compiling shaders',optics:'preparing water light','first-frame':'drawing the first frame',ready:'ready'};
  let lastStage='',lastEngine='unknown',lastHidden=false;
  const progressDetail=()=>lastStage?` (${stages[lastStage]}${lastEngine==='unknown'?'':lastEngine==='webgpu'?'; WebGPU':'; WebGL 2'}${lastHidden?'; hidden':''})`:'';
  const stopDeadline=()=>{
    window.clearTimeout(timeout);timeout=null;timeoutEpoch++;
    if(visibleSince!==null){remaining=Math.max(0,remaining-(window.performance.now()-visibleSince));visibleSince=null;}
  };
  const deadline=()=>{
    stopDeadline();
    if(closed||ready||document.hidden)return;
    if(remaining<=0){fail('The aquarium did not finish loading'+progressDetail());return;}
    visibleSince=window.performance.now();const epoch=timeoutEpoch;
    timeout=window.setTimeout(()=>{
      // clearTimeout cannot retract a callback that is already queued. A
      // previous visible interval must never expire a later resumed interval.
      if(closed||ready||epoch!==timeoutEpoch||document.hidden)return;
      deadline();
    },remaining);
  };
  const moving=()=>requestedMotion&&!document.hidden;
  const send=(action,fields={})=>{
    if(!closed&&(ready||(configurable&&action==='configure')))frame.contentWindow?.postMessage({type:'vira-aquarium',action,...fields},origin);
  };
  const clear=()=>{if(attention){send('pointer',{x:null,y:null});attention=false;}};
  const validHabitat=value=>['auto','river','deep','midnight'].includes(value);
  let currentHabitat=validHabitat(habitat)?habitat:undefined;
  const configure=()=>{if(!moving())clear();send('configure',{motion:moving(),look:currentLook,...(currentHabitat?{habitat:currentHabitat}:{})});};
  const point=event=>{
    if(!canInteract?.(event.target)||event.target.closest?.('button,a,input,textarea,select,[contenteditable],#background-picker,#midnight-koi-controls,.ctx-menu,.ctx-pop,#reminder-stickies'))return null;
    const bounds=frame.getBoundingClientRect();
    const x=(event.clientX-bounds.left)/bounds.width,y=(event.clientY-bounds.top)/bounds.height;
    return Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<=1&&y>=0&&y<=1?{x,y}:null;
  };
  const pointer=event=>{
    const position=ready&&moving()?point(event):null;
    if(position){send('pointer',position);attention=true;}else clear();
  };
  const tap=event=>{
    if(dismissing||!ready||!moving()||event.button!==0||event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const position=point(event);if(position)send('tap',position);
    // Keep the desktop click and double-click gestures intact.
  };
  const receive=event=>{
    if(closed||event.source!==frame.contentWindow||event.origin!==origin)return;
    const data=event.data;
    if(!data||typeof data!=='object'||Array.isArray(data)||data.type!=='vira-aquarium')return;
    if(data.action==='ready'){
      if(ready)return;
      ready=true;stopDeadline();cover.remove();node.style.backgroundImage='none';dispose.message='';configure();onMessage?.('');
    }else if(data.action==='progress'&&!ready&&typeof data.stage==='string'&&Object.hasOwn(stages,data.stage)&&
      ['unknown','webgpu','webgl2'].includes(data.engine)&&typeof data.hidden==='boolean'){
      // Once the child listener is installed it can queue the saved look
      // for shader compilation. Pointer and tap input still require ready.
      if(data.stage==='data'&&!configurable){configurable=true;configure();}
      lastStage=data.stage;lastEngine=data.engine;lastHidden=data.hidden;
      dispose.message='Loading aquarium'+progressDetail()+'...';onMessage?.(dispose.message);
    }else if(data.action==='error'&&typeof data.message==='string'&&data.message.length<=240){
      fail(data.message);
    }
  };
  const fail=reason=>{
    if(closed)return;
    const detail=reason.replace(/[\x00-\x1f\x7f]/g,' ').trim();
    dispose();dispose.look=dispose.habitat=null;
    dispose.message='Aquarium unavailable'+(detail?': '+detail:'')+'. Choose the background again to retry.';
    onMessage?.(dispose.message);
  };
  const failedNavigation=()=>fail('The aquarium could not load');
  const visibility=()=>{deadline();configure();};
  const dispose=()=>{
    if(closed)return;
    clear();clearStyle?.();closed=true;stopDeadline();
    if(ready)node.style.backgroundImage=still;
    window.removeEventListener('message',receive);window.removeEventListener('blur',clear);
    document.removeEventListener('visibilitychange',visibility);document.removeEventListener('pointermove',pointer);
    document.removeEventListener('pointerleave',clear);document.removeEventListener('click',tap);
    frame.removeEventListener('error',failedNavigation);frame.remove();cover.remove();
  };
  dispose.covering=()=>ready&&!closed;
  dispose.contextControls=()=>!closed&&contextControls?.();
  dispose.motion=enabled=>{if(closed||typeof enabled!=='boolean')return;requestedMotion=enabled;configure();};
  dispose.look=value=>{if(closed||!['natural','wireframe'].includes(value))return;currentLook=value;configure();};
  dispose.habitat=value=>{if(closed||!validHabitat(value))return;currentHabitat=value;configure();};
  dispose.explore=()=>window.open(page,'_blank','noopener');
  dispose.message='Loading aquarium...';
  window.addEventListener('message',receive);window.addEventListener('blur',clear);
  document.addEventListener('visibilitychange',visibility);document.addEventListener('pointermove',pointer);
  document.addEventListener('pointerleave',clear);document.addEventListener('click',tap);
  frame.addEventListener('error',failedNavigation);
  deadline();
  frame.src=page+'?background=1';node.appendChild(frame);node.appendChild(cover);
  return dispose;
}
