/* Local koi controls shared by the full-screen view, desktop menu,
 * background iframe and picker without rebuilding the rig. */
const key='vira-midnight-koi-detail';
const settings={
  detail:{key,min:0,max:100,initial:50},
  transparency:{key:'vira-midnight-koi-transparency',min:0,max:90,initial:0},
  speed:{key:'vira-midnight-koi-speed',min:10,max:150,initial:60},
};
// Storage events reach the other documents, but skip the one doing the write.
const controls=new Set();
const names=['Wireframe','Filigree','Pearl','Ivory','Anatomy'];
function read({key,min,max,initial}){
  try{
    const raw=localStorage.getItem(key);
    if(raw!==null&&/^\d+$/.test(raw)&&Number(raw)>=min&&Number(raw)<=max)return Number(raw);
  }catch{} // Storage can be unavailable in a private browser.
  return initial;
}

export function skullStyle(host,paint=()=>{},mode='screen'){
  const picker=mode==='picker',desktop=mode==='desktop';
  const values=Object.fromEntries(Object.entries(settings).map(([name,setting])=>[name,read(setting)]));
  let open=true;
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
      .adjustments{display:grid;grid-template-columns:auto minmax(60px,1fr) 44px;
        align-items:center;gap:10px 13px;padding:12px 6px 4px;margin-top:6px;border-top:1px solid #a4d5e823}
      .adjustments label{color:#c0d5df;font-size:12px}
      .adjustments input{width:100%;margin:0}
      .adjustments input::-webkit-slider-runnable-track{background:#426274}
      .adjustments input::-moz-range-track{background:#426274}
      .adjustments span{color:var(--a);text-align:right;font-variant-numeric:tabular-nums}
      .compact{margin:0 0 14px;border-radius:10px}
      section.fold:not(.compact){width:max-content;padding:0;border-radius:20px;background:rgba(5,22,34,.76)}
      .fold .toggle{padding:10px 14px;border-radius:20px}
      .fold .arrow{transform:rotate(180deg)}
      .fold input,.fold nav,.fold .adjustments{display:none}
      :host([data-touch]) .compact{margin:0;border-radius:19px;background:#061a28eb}
      :host([data-touch]) button{min-height:40px}
      :host([data-touch]) input{height:38px}
      :host([data-touch]) input::-webkit-slider-thumb{width:21px;height:21px;margin-top:-9px}
      :host([data-touch]) .adjustments{row-gap:4px;padding-top:7px}
      @media (pointer:fine){.screen.fold{display:none}}
      @media (max-height:460px){section.screen{max-height:calc(100dvh - 24px);overflow:auto}}
    </style><section class="${picker?'compact':desktop?'desktop':'screen'}">
      ${picker?'<header>Skull detail<span class="value"></span></header>':`
      <button class="toggle" type="button" aria-label="Toggle koi controls" aria-controls="detail presets adjustments" title="${desktop?'Toggle koi controls':'Right-click the water or press H to toggle controls'}">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M1 5h3m4 0h7M1 11h7m4 0h3"/><circle cx="6" cy="5" r="2"/><circle cx="10" cy="11" r="2"/>
        </svg>
        Skull detail<span class="value"></span>
        <svg class="arrow" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
      </button>`}
      <input id="detail" type="range" aria-label="Skull detail" min="0" max="100" step="1">
      <nav id="presets" aria-label="Skull presets">${names.map(name=>'<button type="button">'+name+'</button>').join('')}</nav>
      <div class="adjustments" id="adjustments">
        <label for="transparency">Transparency</label>
        <input type="range" id="transparency" min="0" max="90" step="1">
        <span class="transparency"></span>
        <label for="speed">Swim speed</label>
        <input type="range" id="speed" min="10" max="150" step="5">
        <span class="speed"></span>
      </div>
    </section>`;
    if(!picker){
      expand(open);
      root.querySelector('.toggle').onclick=()=>expand(!open);
      root.addEventListener('keydown',escape);
    }
    for(const name of Object.keys(settings)){
      root.querySelector('#'+name).oninput=e=>set(name,Number(e.target.value));
    }
    root.querySelectorAll('nav button').forEach((b,i)=>{b.onclick=()=>set('detail',i*25);});
  }
  function expand(next){
    if(next!==open&&!desktop){
      try{localStorage.setItem(key+'-open',String(next));}catch{}
    }
    open=next;
    root.querySelector('section').classList.toggle('fold',!open);
    root.querySelector('.toggle').setAttribute('aria-expanded',String(open));
  }
  function escape(event){
    if(event.key!=='Escape'||!open)return;
    event.stopPropagation();
    expand(false);
    root.querySelector('.toggle').focus();
  }
  function update(name,next){
    if(name)values[name]=next;
    const {detail,speed,transparency}=values;
    if(root){
      for(const field of Object.keys(settings)){
        root.querySelector('#'+field).value=String(values[field]);
      }
      root.querySelector('.value').textContent=detail+'%';
      root.querySelector('.transparency').textContent=transparency+'%';
      root.querySelector('.speed').textContent=(speed/100).toFixed(2)+'×';
      root.querySelector('#speed').setAttribute('aria-valuetext',speed+'% of normal speed');
      root.querySelectorAll('nav button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i*25===detail)));
    }
    paint(detail/100,speed/100,transparency/100);
  }
  function set(name,next){
    try{localStorage.setItem(settings[name].key,String(next));}catch{}
    for(const update of controls)update(name,next);
  }
  function sync(event){
    for(const [name,setting] of Object.entries(settings)){
      if(event.key===setting.key||event.key===null)update(name,read(setting));
    }
  }
  controls.add(update);
  window.addEventListener('storage',sync);
  update();
  return {
    toggle:()=>expand(!open),
    show:()=>expand(true),
    dispose(){
      controls.delete(update);
      window.removeEventListener('storage',sync);
      if(root){root.removeEventListener('keydown',escape);root.replaceChildren();}
    },
  };
}
