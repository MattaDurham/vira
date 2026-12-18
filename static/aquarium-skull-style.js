/* A local preference shared by the preview, the background iframe and the
 * desktop picker. This never changes the swimming state or rebuilds a rig. */
const key='vira-midnight-koi-detail';
const names=['Wireframe','Filigree','Pearl','Ivory','Anatomy'];
function read(){
  try{
    const raw=localStorage.getItem(key);
    if(raw!==null&&/^\d+$/.test(raw)&&Number(raw)<=100)return Number(raw);
  }catch{} // Storage can be unavailable in a private browser.
  return 50;
}

export function skullStyle(host,paint=()=>{},compact=false){
  let value=read();
  const root=host&&(host.shadowRoot||host.attachShadow({mode:'open'}));
  if(root){
    root.innerHTML=`<style>
      :host{font:12px/1.4 system-ui,sans-serif;color:#dfedf3;--a:#9ae9ee}
      section{padding:12px 14px 10px;background:rgba(5,22,34,.86);border:1px solid #a4d5e831;
        border-radius:15px;box-shadow:0 4px 28px #0002;backdrop-filter:blur(14px)}
      header,nav{display:flex;align-items:center;justify-content:space-between}
      header{padding:0 5px 4px 7px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#aac4ce}
      output{font-variant-numeric:tabular-nums;letter-spacing:.04em;color:var(--a);margin-left:auto}
      button{border:0;background:none;font:inherit;color:#abc0cb;cursor:pointer;padding:5px 0;border-radius:5px}
      header button{display:flex;padding:4px 6px 4px 12px}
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
      .compact header button,.fold input,.fold nav,.fold output{display:none}
      .fold{margin:auto;width:max-content;padding:5px 8px;opacity:.8}
      .fold header{padding:0 0 0 6px}.fold svg{transform:rotate(180deg)}
    </style><section class="${compact?'compact':''}">
      <header>Skull detail<output></output><button type="button" aria-label="Toggle skull controls" aria-expanded="true">
        <svg width="14" height="14" viewBox="0 0 16 16"><path d="M2 5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
      </button></header>
      <input type="range" aria-label="Skull detail" min="0" max="100" step="1">
      <nav aria-label="Skull presets">${names.map(name=>'<button type="button">'+name+'</button>').join('')}</nav>
    </section>`;
    const toggle=root.querySelector('header button');
    toggle.onclick=()=>{
      const folded=root.querySelector('section').classList.toggle('fold');
      toggle.setAttribute('aria-expanded',String(!folded));
    };
    root.querySelector('input').oninput=e=>set(Number(e.target.value));
    root.querySelectorAll('nav button').forEach((b,i)=>{b.onclick=()=>set(i*25);});
  }
  function update(){
    if(root){
      root.querySelector('input').value=String(value);
      root.querySelector('output').textContent=value+'%';
      root.querySelectorAll('nav button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i*25===value)));
    }
    paint(value/100);
  }
  function set(next){
    value=next;
    try{localStorage.setItem(key,String(value));}catch{}
    update();
  }
  function sync(event){
    if(event.key!==key&&event.key!==null)return;
    value=read();update();
  }
  window.addEventListener('storage',sync);update();
  return ()=>{window.removeEventListener('storage',sync);root?.replaceChildren();};
}
