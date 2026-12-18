/* A local preference shared by the preview, the background iframe and the
 * desktop picker. This never changes the swimming state or rebuilds a rig. */
const key='vira-midnight-koi-detail';
// Storage events reach the other documents, but skip the one doing the write.
const controls=new Set();
const names=['Wireframe','Filigree','Pearl','Ivory','Anatomy'];
function read(){
  try{
    const raw=localStorage.getItem(key);
    if(raw!==null&&/^\d+$/.test(raw)&&Number(raw)<=100)return Number(raw);
  }catch{} // Storage can be unavailable in a private browser.
  return 50;
}

export function skullStyle(host,paint=()=>{},mode='screen'){
  const picker=mode==='picker',desktop=mode==='desktop';
  let open=!desktop;
  if(mode==='screen'&&host){
    try{open=localStorage.getItem(key+'-open')!=='false';}catch{}
  }
  const root=host&&(host.shadowRoot||host.attachShadow({mode:'open'}));
  if(root){
    root.innerHTML=`<style>
      :host{font:12px/1.4 system-ui,sans-serif;color:#dfedf3;--a:#9ae9ee}
      section{padding:12px 14px 10px;background:rgba(5,22,34,.86);border:1px solid #a4d5e831;
        border-radius:15px;box-shadow:0 4px 28px #0002;backdrop-filter:blur(14px)}
      section:not(.compact){box-sizing:border-box;width:min(416px,calc(100vw - 24px))}
      header,.toggle,nav{display:flex;align-items:center;justify-content:space-between}
      header,.toggle{gap:10px;padding:4px 6px 8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#aac4ce}
      .value{font-variant-numeric:tabular-nums;letter-spacing:.04em;color:var(--a);margin-left:auto}
      button{border:0;background:none;font:inherit;color:#abc0cb;cursor:pointer;padding:5px 0;border-radius:5px}
      button.toggle{width:100%;font-size:11px;letter-spacing:.12em}
      .toggle svg{flex-shrink:0}
      .toggle .arrow{margin-left:2px}
      button:hover,button[aria-pressed=true]{color:#fff}
      button[aria-pressed=true]{color:var(--a);text-shadow:0 0 10px #6edcec7a}
      button:focus-visible,input:focus-visible{outline:2px solid var(--a);outline-offset:3px}
      nav button{flex:1;text-align:center;font-size:clamp(10px,2.85vw,12px)}
      input{display:block;width:84%;margin:2px auto 0;appearance:none;background:transparent;cursor:pointer;height:18px}
      input::-webkit-slider-runnable-track{height:3px;border-radius:3px;background:linear-gradient(90deg,#49b8eb,#98eddc,#ffdd9e)}
      input::-moz-range-track{height:3px;border-radius:3px;background:linear-gradient(90deg,#49b8eb,#98eddc,#ffdd9e)}
      input::-webkit-slider-thumb{appearance:none;width:13px;height:13px;border-radius:50%;background:white;
        margin-top:-5px;box-shadow:0 0 0 2px #10404d,0 0 11px #97ffff9c}
      input::-moz-range-thumb{background:white;border-radius:50%;width:12px;height:12px}
      .compact{margin:0 0 14px;border-radius:10px}
      section.fold:not(.compact){width:max-content;padding:0;border-radius:20px;background:rgba(5,22,34,.76)}
      .fold .toggle{padding:10px 14px;border-radius:20px}
      .fold .arrow{transform:rotate(180deg)}
      .fold input,.fold nav{display:none}
    </style><section class="${picker?'compact':''}">
      ${picker?'<header>Skull detail<span class="value"></span></header>':`
      <button class="toggle" type="button" aria-label="Skull detail" aria-controls="detail presets">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M1 5h3m4 0h7M1 11h7m4 0h3"/><circle cx="6" cy="5" r="2"/><circle cx="10" cy="11" r="2"/>
        </svg>
        Skull detail<span class="value"></span>
        <svg class="arrow" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
      </button>`}
      <input id="detail" type="range" aria-label="Skull detail" min="0" max="100" step="1">
      <nav id="presets" aria-label="Skull presets">${names.map(name=>'<button type="button">'+name+'</button>').join('')}</nav>
    </section>`;
    if(!picker){
      expand(open);
      root.querySelector('.toggle').onclick=()=>expand(!open);
      root.addEventListener('keydown',escape);
    }
    root.querySelector('input').oninput=e=>set(Number(e.target.value));
    root.querySelectorAll('nav button').forEach((b,i)=>{b.onclick=()=>set(i*25);});
  }
  function expand(next){
    if(next!==open&&!desktop){
      try{localStorage.setItem(key+'-open',String(next));}catch{}
    }
    open=next;
    host.toggleAttribute('data-open',open);
    root.querySelector('section').classList.toggle('fold',!open);
    root.querySelector('.toggle').setAttribute('aria-expanded',String(open));
  }
  function escape(event){
    if(event.key!=='Escape'||!open)return;
    event.stopPropagation();
    expand(false);
    root.querySelector('.toggle').focus();
  }
  function dismiss(event){
    if(open&&event.target!==host)expand(false);
  }
  function update(value){
    if(root){
      root.querySelector('input').value=String(value);
      root.querySelector('.value').textContent=value+'%';
      root.querySelectorAll('nav button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i*25===value)));
    }
    paint(value/100);
  }
  function set(next){
    try{localStorage.setItem(key,String(next));}catch{}
    for(const update of controls)update(next);
  }
  function sync(event){
    if(event.key===key||event.key===null)update(read());
  }
  if(desktop)document.addEventListener('pointerdown',dismiss,true);
  controls.add(update);
  window.addEventListener('storage',sync);
  update(read());
  return ()=>{
    controls.delete(update);
    if(desktop)document.removeEventListener('pointerdown',dismiss,true);
    window.removeEventListener('storage',sync);
    if(root){root.removeEventListener('keydown',escape);root.replaceChildren();}
  };
}
