"use strict";

const DATA = window.FLIGHT_DATA;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- guarda: si los datos no cargaron, avisar en pantalla ---------- 
if (!DATA || !DATA.airports) {
  const box = document.querySelector('.mapwrap') || document.body;
  box.insertAdjacentHTML('beforeend',
    '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;' +
    'padding:32px;text-align:center;color:#FF9B9B;font-family:monospace;font-size:14px;line-height:1.7">' +
    'No se cargaron los datos.<br>Verifica que <b>graph_data.js</b> esté en la misma carpeta que ' +
    '<b>index.html</b> (mismo nombre, en minúsculas) y que se haya subido al repositorio.</div>');
  throw new Error('FLIGHT_DATA no está definido: graph_data.js no se cargó.');
}*/

/* ---------- estructuras del grafo ---------- */
const A = new Map();              // id -> {id, code, city, country, lat, lng}
for (const [id,code,city,country,lat,lng] of DATA.airports){
  A.set(id,{id,code,city,country,lat,lng});
}
const adj = new Map();            // id -> [[vecino, distancia], ...]
for (const a of A.keys()) adj.set(a,[]);
const weight = new Map();         // "u|v" -> distancia (para mostrar tramos)
for (const [u,v,d] of DATA.edges){
  if(!adj.has(u)||!adj.has(v)) continue;
  adj.get(u).push([v,d]);
  adj.get(v).push([u,d]);
  weight.set(u<v?u+'|'+v:v+'|'+u, d);
}
const legKm = (u,v)=> weight.get(u<v?u+'|'+v:v+'|'+u) ?? 0;

/* componentes conexas (para diagnosticar "sin ruta") */
function countComponents(){
  const seen=new Set(); let c=0;
  for(const s of A.keys()){
    if(seen.has(s)) continue; c++;
    const st=[s]; seen.add(s);
    while(st.length){ const n=st.pop(); for(const [m] of adj.get(n)) if(!seen.has(m)){seen.add(m); st.push(m);} }
  }
  return c;
}


//ALGORITMO 1 — DIJKSTRA 

class MinHeap{
  constructor(){this.h=[];}
  get size(){return this.h.length;}
  push(item){const h=this.h; h.push(item); let i=h.length-1;
    while(i>0){const p=(i-1)>>1; if(h[p][0]<=h[i][0])break; [h[p],h[i]]=[h[i],h[p]]; i=p;}}
  pop(){const h=this.h; const top=h[0], last=h.pop();
    if(h.length){h[0]=last; let i=0; const n=h.length;
      while(true){let l=2*i+1,r=2*i+2,s=i;
        if(l<n&&h[l][0]<h[s][0])s=l; if(r<n&&h[r][0]<h[s][0])s=r;
        if(s===i)break; [h[s],h[i]]=[h[i],h[s]]; i=s;}}
    return top;}
}
function dijkstra(inicio, destino){
  if(inicio===destino) return {camino:[inicio], costo:0, expandidos:0};
  const dist=new Map(), prev=new Map();
  dist.set(inicio,0);
  const pq=new MinHeap(); pq.push([0,inicio]);
  let expandidos=0;
  while(pq.size){
    const [c,nodo]=pq.pop();
    if(c>(dist.get(nodo)??Infinity)) continue;   // entrada obsoleta (lazy deletion)
    expandidos++;
    if(nodo===destino) break;
    for(const [vec,w] of adj.get(nodo)){
      const nd=c+w;
      if(nd < (dist.get(vec)??Infinity)){
        dist.set(vec,nd); prev.set(vec,nodo);
        pq.push([nd,vec]);
      }
    }
  }
  if(!dist.has(destino)) return null;            // sin ruta (componentes distintas)
  const camino=[]; let cur=destino;
  while(cur!==undefined){ camino.unshift(cur); cur=prev.get(cur); }
  return {camino, costo:dist.get(destino), expandidos};
}

//ALGORITMO 2 — IDDFS

function dls(inicio, destino, limite, stats){
  const visitados=new Set();
  function rec(nodo, camino, lim){
    if(nodo===destino) return camino;
    if(lim===0) return null;
    visitados.add(nodo); stats.expandidos++;
    for(const [vec] of adj.get(nodo)){
      if(!visitados.has(vec)){
        const r=rec(vec, camino.concat(vec), lim-1);
        if(r!==null) return r;
      }
    }
    visitados.delete(nodo);                       // backtracking: liberar para otras ramas
    return null;
  }
  return rec(inicio,[inicio],limite);
}
function iddfs(inicio, destino, limite){
  const stats={expandidos:0};
  for(let nivel=0; nivel<=limite; nivel++){
    const camino=dls(inicio,destino,nivel,stats);
    if(camino!==null){
      let costo=0; for(let i=0;i<camino.length-1;i++) costo+=legKm(camino[i],camino[i+1]);
      return {camino, costo, escalas:nivel, expandidos:stats.expandidos};
    }
  }
  return null;
}

//Visualizacion (render)
const BW=1000, BH=500;
const projX = lng => (lng+180)/360*BW;
const projY = lat => (90-lat)/180*BH;

const cvs=document.getElementById('map'), ctx=cvs.getContext('2d');
let DPR=Math.min(window.devicePixelRatio||1,2);
let view={scale:1, ox:0, oy:0};
let highlight=null;     // {camino, color}
let anim={t:0, raf:null};
let selOrigin=null, selDest=null;

function resize(){
  const r=cvs.getBoundingClientRect();
  cvs.width=r.width*DPR; cvs.height=r.height*DPR;
  ctx.setTransform(DPR,0,0,DPR,0,0);
  draw();
}
function fitView(){
  const r=cvs.getBoundingClientRect();
  const s=Math.min(r.width/BW, r.height/BH)*0.92;
  view.scale=s;
  view.ox=(r.width - BW*s)/2;
  view.oy=(r.height - BH*s)/2;
}
const sx = px => px*view.scale + view.ox;
const sy = py => py*view.scale + view.oy;

function draw(){
  const r=cvs.getBoundingClientRect();
  ctx.clearRect(0,0,r.width,r.height);

  /* graticule */
  ctx.lineWidth=1;
  for(let lng=-180; lng<=180; lng+=30){
    const x=sx(projX(lng));
    ctx.strokeStyle = (lng===0)?'#243150':'#141d33';
    ctx.beginPath(); ctx.moveTo(x, sy(0)); ctx.lineTo(x, sy(BH)); ctx.stroke();
  }
  for(let lat=-90; lat<=90; lat+=30){
    const y=sy(projY(lat));
    ctx.strokeStyle = (lat===0)?'#243150':'#141d33';
    ctx.beginPath(); ctx.moveTo(sx(0),y); ctx.lineTo(sx(BW),y); ctx.stroke();
  }

  /* base edges */
  ctx.strokeStyle='rgba(42,54,86,.28)'; ctx.lineWidth=0.6;
  ctx.beginPath();
  for(const [u,v] of DATA.edges){
    const a=A.get(u), b=A.get(v); if(!a||!b) continue;
    ctx.moveTo(sx(projX(a.lng)), sy(projY(a.lat)));
    ctx.lineTo(sx(projX(b.lng)), sy(projY(b.lat)));
  }
  ctx.stroke();

  /* base nodes */
  const nr=Math.max(1.1, 1.4*Math.min(view.scale,2.2));
  ctx.fillStyle='rgba(126,143,184,.65)';
  for(const a of A.values()){
    ctx.beginPath(); ctx.arc(sx(projX(a.lng)), sy(projY(a.lat)), nr, 0, 6.283); ctx.fill();
  }

  /* highlighted route */
  if(highlight){
    const {camino,color}=highlight;
    const glow = color==='amber' ? '255,182,39' : '45,226,200';
    const segTotal=camino.length-1;
    const shown = reduceMotion ? segTotal : Math.min(segTotal, anim.t);
    ctx.lineCap='round'; ctx.lineJoin='round';
    // halo
    ctx.strokeStyle=`rgba(${glow},.18)`; ctx.lineWidth=7;
    drawPath(camino, shown);
    // core
    ctx.strokeStyle=`rgba(${glow},1)`; ctx.lineWidth=2.4;
    drawPath(camino, shown);
    // nodes along path
    for(let i=0;i<=Math.floor(shown);i++){
      const a=A.get(camino[i]); if(!a) continue;
      const X=sx(projX(a.lng)), Y=sy(projY(a.lat));
      const end = i===0 || i===segTotal;
      ctx.beginPath(); ctx.arc(X,Y, end?5.5:3.4, 0, 6.283);
      ctx.fillStyle = end ? `rgb(${glow})` : '#EAF0FF';
      ctx.shadowColor=`rgb(${glow})`; ctx.shadowBlur=end?14:6; ctx.fill(); ctx.shadowBlur=0;
    }
  }

  /* selected endpoints (rings) */
  drawRing(selOrigin,'255,182,39');
  drawRing(selDest,'45,226,200');
}
function drawPath(camino, shown){
  ctx.beginPath();
  const whole=Math.floor(shown), frac=shown-whole;
  for(let i=0;i<camino.length-1;i++){
    const a=A.get(camino[i]), b=A.get(camino[i+1]); if(!a||!b) continue;
    const x1=sx(projX(a.lng)), y1=sy(projY(a.lat));
    let x2=sx(projX(b.lng)), y2=sy(projY(b.lat));
    if(i>whole) break;
    if(i===whole && frac<1){ x2=x1+(x2-x1)*frac; y2=y1+(y2-y1)*frac; }
    ctx.moveTo(x1,y1); ctx.lineTo(x2,y2);
  }
  ctx.stroke();
}
function drawRing(id,glow){
  if(id==null||!A.has(id)) return;
  const a=A.get(id); const X=sx(projX(a.lng)), Y=sy(projY(a.lat));
  ctx.strokeStyle=`rgba(${glow},.9)`; ctx.lineWidth=1.6;
  ctx.beginPath(); ctx.arc(X,Y,8,0,6.283); ctx.stroke();
}
function animateRoute(){
  if(anim.raf) cancelAnimationFrame(anim.raf);
  if(reduceMotion){ draw(); return; }
  anim.t=0;
  const total=highlight.camino.length-1;
  const speed=Math.max(.12, Math.min(.5, 14/total));
  const step=()=>{ anim.t+=speed; draw();
    if(anim.t<total){ anim.raf=requestAnimationFrame(step); } };
  step();
}


//Interacciones: zoom / pan / hover / clic

let drag=null;
cvs.addEventListener('mousedown',e=>{drag={x:e.clientX,y:e.clientY,ox:view.ox,oy:view.oy,moved:false}; cvs.classList.add('dragging');});
window.addEventListener('mouseup',e=>{
  if(drag && !drag.moved) handleClick(e);
  drag=null; cvs.classList.remove('dragging');
});
window.addEventListener('mousemove',e=>{
  if(drag){ const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
    if(Math.abs(dx)+Math.abs(dy)>3) drag.moved=true;
    view.ox=drag.ox+dx; view.oy=drag.oy+dy; draw(); hideTip();
  } else hover(e);
});
cvs.addEventListener('wheel',e=>{
  e.preventDefault();
  const r=cvs.getBoundingClientRect(), mx=e.clientX-r.left, my=e.clientY-r.top;
  const f=e.deltaY<0?1.12:1/1.12;
  const ns=Math.max(0.3, Math.min(14, view.scale*f));
  const k=ns/view.scale;
  view.ox=mx-(mx-view.ox)*k; view.oy=my-(my-view.oy)*k; view.scale=ns;
  draw();
},{passive:false});

const tip=document.getElementById('tip'), tipCode=document.getElementById('tipCode'), tipPlace=document.getElementById('tipPlace');
function nearest(e){
  const r=cvs.getBoundingClientRect(), mx=e.clientX-r.left, my=e.clientY-r.top;
  let best=null, bd=12*12;
  for(const a of A.values()){
    const dx=sx(projX(a.lng))-mx, dy=sy(projY(a.lat))-my, d=dx*dx+dy*dy;
    if(d<bd){bd=d; best=a;}
  }
  return best;
}
function hover(e){
  const a=nearest(e);
  if(a){ const r=cvs.getBoundingClientRect();
    tip.style.left=(sx(projX(a.lng)))+'px'; tip.style.top=(sy(projY(a.lat)))+'px';
    tipCode.textContent=a.code; tipPlace.textContent=`${a.city}, ${a.country}`;
    tip.style.opacity=1; cvs.style.cursor='pointer';
  } else hideTip();
}
function hideTip(){tip.style.opacity=0; if(!drag) cvs.style.cursor='grab';}
function handleClick(e){
  const a=nearest(e); if(!a) return;
  if(selOrigin==null || (selOrigin!=null && selDest!=null)){
    selOrigin=a.id; selDest=null; origin.value=label(a); dest.value='';
  } else {
    selDest=a.id; dest.value=label(a);
  }
  draw();
}

//Resultados
const origin=document.getElementById('origin'), dest=document.getElementById('dest');
const limitInput=document.getElementById('limit'), runBtn=document.getElementById('run');
const board=document.getElementById('board');
let algo='dijkstra';
const label = a => `${a.code} · ${a.city}, ${a.country}`;
const byLabel=new Map(); for(const a of A.values()) byLabel.set(label(a).toLowerCase(), a.id);

// datalist
const dl=document.getElementById('aplist');
const frag=document.createDocumentFragment();
for(const a of A.values()){ const o=document.createElement('option'); o.value=label(a); frag.appendChild(o); }
dl.appendChild(frag);

function resolveId(text){
  text=text.trim(); if(!text) return null;
  const exact=byLabel.get(text.toLowerCase()); if(exact!=null) return exact;
  const low=text.toLowerCase();
  for(const a of A.values()){
    if(a.code.toLowerCase()===low || (''+a.id)===text) return a.id;
  }
  for(const [lbl,id] of byLabel){ if(lbl.includes(low)) return id; }
  return null;
}

document.querySelectorAll('.seg button').forEach(b=>b.addEventListener('click',()=>{
  document.querySelectorAll('.seg button').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); algo=b.dataset.algo;
  document.getElementById('iddfsExtra').classList.toggle('show', algo==='iddfs');
  runBtn.classList.toggle('cyan', algo==='iddfs');
}));
document.getElementById('swap').addEventListener('click',()=>{
  [origin.value,dest.value]=[dest.value,origin.value];
  [selOrigin,selDest]=[selDest,selOrigin]; draw();
});
document.getElementById('recenter').addEventListener('click',()=>{fitView(); draw();});
origin.addEventListener('change',()=>{const id=resolveId(origin.value); selOrigin=id; draw();});
dest.addEventListener('change',()=>{const id=resolveId(dest.value); selDest=id; draw();});
runBtn.addEventListener('click',run);

function run(){
  const oId=resolveId(origin.value), dId=resolveId(dest.value);
  if(oId==null||dId==null){
    board.innerHTML=`<p class="errmsg">Selecciona un <b>origen</b> y un <b>destino</b> válidos (de la lista o haciendo clic en el mapa).</p>`;
    return;
  }
  selOrigin=oId; selDest=dId;
  const t0=performance.now();
  let res, color, escalas;
  if(algo==='dijkstra'){
    res=dijkstra(oId,dId); color='amber';
  }else{
    const lim=Math.max(1,Math.min(20,parseInt(limitInput.value)||6));
    res=iddfs(oId,dId,lim); color='cyan';
  }
  const ms=performance.now()-t0;

  if(!res){
    highlight=null; draw();
    const msg = algo==='iddfs'
      ? `No se encontró ruta dentro de <b>${limitInput.value}</b> escalas. Prueba aumentando el límite — o estos aeropuertos pertenecen a redes distintas.`
      : `No existe ninguna ruta entre estos aeropuertos: pertenecen a <b>redes (componentes) desconectadas</b> del grafo.`;
    board.innerHTML=`<p class="errmsg">${msg}</p>`;
    return;
  }
  highlight={camino:res.camino, color};
  renderBoard(res, color, ms);
  animateRoute();
}

function renderBoard(res, color, ms){
  const camino=res.camino;
  const vuelos=camino.length-1;
  const hl = color==='amber' ? 'hl-amber' : 'hl-cyan';
  const primaryMetric = color==='amber'
    ? `<div class="metric ${hl}"><div class="v">${fmt(res.costo)}<small>km</small></div><div class="k">Distancia total</div></div>
       <div class="metric"><div class="v">${vuelos}</div><div class="k">Vuelos · ${vuelos-1} escalas</div></div>`
    : `<div class="metric ${hl}"><div class="v">${vuelos}</div><div class="k">Vuelos · ${res.escalas} escalas</div></div>
       <div class="metric"><div class="v">${fmt(res.costo)}<small>km</small></div><div class="k">Distancia resultante</div></div>`;

  let legs='';
  camino.forEach((id,i)=>{
    const a=A.get(id);
    const isEnd = i===0 || i===camino.length-1;
    const cls = i===0 ? 'is-end' : (i===camino.length-1 ? 'is-end dest' : '');
    const seq = i===0 ? '◉' : (i===camino.length-1 ? '◎' : i);
    const next = i<camino.length-1 ? `<span class="dist"><b>${fmt(legKm(id,camino[i+1]))}</b> km →</span>` : `<span class="dist">llegada</span>`;
    legs += `<div class="leg ${cls}">
      <span class="seq">${seq}</span>
      <span class="who"><span class="code">${a.code}</span><span class="place">${a.city}, ${a.country}</span></span>
      ${next}</div>`;
  });

  board.innerHTML=`
    <div class="metrics">
      ${primaryMetric}
      <div class="metric"><div class="v">${fmt(res.expandidos)}</div><div class="k">Nodos expandidos</div></div>
      <div class="metric"><div class="v">${ms.toFixed(ms<10?2:1)}<small>ms</small></div><div class="k">Tiempo de cómputo</div></div>
    </div>
    <div class="route-title"><span>Itinerario</span><span class="mono">${camino.length} paradas</span></div>
    ${legs}`;
}
const fmt = n => Math.round(n).toLocaleString('es-PE');


document.getElementById('stAirports').textContent=A.size.toLocaleString('es-PE');
document.getElementById('stEdges').textContent=DATA.edges.length.toLocaleString('es-PE');
document.getElementById('stComp').textContent=countComponents();

window.addEventListener('resize',()=>{DPR=Math.min(window.devicePixelRatio||1,2); resize();});
fitView(); resize();

// demo inicial con un par conectado, para mostrar la animación al cargar
(function seedDemo(){
  const a=A.get(577), b=A.get(2420);
  if(a&&b){ origin.value=label(a); dest.value=label(b); selOrigin=577; selDest=2420;
    setTimeout(run, 450);
  }
})();