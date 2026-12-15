
"use strict";
const VERSION = "v11";
/* ══════════ estado ══════════ */
const KEY = "emb_comision_lineas_v1";
let DB = { v:1, conductores:[], bajas:[], convs:[], seq:1 };

function cargar(){
  try{ const t = localStorage.getItem(KEY); if(t) DB = JSON.parse(t); }
  catch(e){ console.warn("no se pudo leer el almacenamiento", e); }
  DB.conductores ||= []; DB.bajas ||= []; DB.convs ||= []; DB.seq ||= 1;
}
function guardarBruto(){
  try{ localStorage.setItem(KEY, JSON.stringify(DB)); }
  catch(e){ toast("No se pudo guardar: el almacenamiento del navegador está lleno o bloqueado."); }
}
function guardar(){ guardarBruto(); if(typeof tocado==="function") tocado(); }
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

function toast(m, ms=3200){
  document.querySelectorAll(".toast").forEach(t=>t.remove());   // uno cada vez, sin pisarse
  const d = document.createElement("div"); d.className="toast"; d.textContent=m;
  document.body.appendChild(d); setTimeout(()=>d.remove(), ms);
}

/* ══════════ utilidades ══════════ */
const S = v => (v===null||v===undefined) ? "" : String(v).trim();
const norm = v => S(v).toUpperCase().replace(/\s+/g," ");
const esG0 = l => { const s=norm(l); return s===""||s==="0"||s==="GRUPO 0"; };
const linKey = l => esG0(l) ? "0" : S(l);

function aFecha(v){
  if(!v) return null;
  if(v instanceof Date) return isNaN(v) ? null : v;
  if(typeof v === "number"){            // serie de Excel
    const d = new Date(Date.UTC(1899,11,30) + v*86400000);
    return isNaN(d) ? null : d;
  }
  const s = S(v);
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if(m) return new Date(+m[1], +m[2]-1, +m[3]);
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if(m) return new Date(+m[3], +m[2]-1, +m[1]);
  return null;
}
function fFecha(v){
  const d = aFecha(v); if(!d) return "";
  return String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+"/"+d.getFullYear();
}
function iso(v){                                   // sin pasar por UTC: restaría un día
  const d = aFecha(v); if(!d) return "";
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
const ord = v => { const d=aFecha(v); return d ? d.getTime() : 8.64e15; };   // sin fecha = el último

const cond  = m => DB.conductores.find(c => S(c.m) === S(m));
const nomDe = m => { const c=cond(m); return c ? c.nom : ""; };
function nombreLinea(l){
  if(esG0(l)) return "Grupo 0 — rota por todas las líneas";
  const c = DB.conductores.find(x => linKey(x.linea)===linKey(l) && S(x.nomLinea));
  return c ? c.nomLinea : "";
}
const esBaja = m => DB.bajas.some(b => S(b.titular)===S(m));
/* ocupa su plaza como relevo provisional: la letra lleva una R detrás */
const esProvisional = c => !!c && !esG0(c.linea) && /R$/.test(norm(c.letra));
const sinR   = L => { const s=norm(L); return s.endsWith("R") ? s.slice(0,-1) : s; };

/* ══════════ motor de adjudicación ══════════ */
/* Por antigüedad de empresa. A cada uno, la primera de sus líneas pedidas
   que siga con plaza libre. Quien coge línea, ya no opta a las siguientes. */
function resolver(conv){
  const vac = conv.vacantes.map((v,i) => ({ ...v, idx:i, para:null, manual:false }));
  vac.forEach(v => { if(S(v.adjudicada)){ v.para = S(v.adjudicada); v.manual = true; } });

  const sol = conv.solicitudes
    .filter(s => !s.anulada && S(s.m))
    .map(s => ({ ...s, c: cond(s.m) || { m:s.m, nom:"⚠ no está en el padrón" } }))
    .sort((a,b) => ord(a.c.antig) - ord(b.c.antig) || S(a.m).localeCompare(S(b.m)));

  const libres = [];                       // plazas que dejan, para la cascada
  const tomada = new Set(vac.filter(v=>v.para).map(v=>S(v.para)));

  for(const s of sol){
    if(tomada.has(S(s.m))) continue;                    // ya tiene plaza cerrada a mano
    /* sin ficha en el padrón o sin antigüedad no hay forma de ordenarlo:
       queda fuera del reparto en vez de colarse al final de la cola */
    if(!cond(s.m) || !aFecha(s.c.antig)){ s.sinDatos = true; continue; }
    if(s.sinPlaza) continue;            // dejado sin plaza a mano: sigue en el acta
    for(const p of (s.prefs||[])){
      if(!S(p)) continue;
      const v = vac.find(v => !v.para && linKey(v.linea)===linKey(p)
                 && (!s.respeta || !S(s.c.turno) || S(v.turno)===S(s.c.turno)));
      if(v){
        v.para = S(s.m); tomada.add(S(s.m));
        /* Si la plaza que deja la ocupaba como relevo provisional (letra con R),
           no es suya: es del titular de baja. No sale en esta convocatoria. */
        if(esProvisional(s.c)){
          s.dejaProvisional = true;
        } else if(conv.cascada && s.c && !esG0(s.c.linea)){
          libres.push({ linea:s.c.linea, nomLinea:s.c.nomLinea, letra:s.c.letra,
                        turno:s.c.turno, tipo:s.c.tipo, origen:"deja "+S(s.c.nom) });
        }
        break;
      }
    }
  }
  return { vac, sol, libres };
}
/* Con cascada: se repite hasta que deja de aparecer plaza nueva (tope 8 vueltas). */
function adjudicar(conv){
  let r = resolver(conv), vueltas = 0;
  if(conv.cascada){
    while(vueltas++ < 8){
      const nuevas = r.libres.filter(n =>
        !conv.vacantes.some(v => linKey(v.linea)===linKey(n.linea) && norm(v.letra)===norm(n.letra)
                              && S(v.turno)===S(n.turno)));
      if(!nuevas.length) break;
      nuevas.forEach(n => conv.vacantes.push({ ...n, adjudicada:"", auto:true }));
      r = resolver(conv);
    }
  }
  // letra que le toca a cada adjudicado
  r.vac.forEach(v => {
    v.letraFinal = conv.tipo === "prov"
      ? (S(v.letra) ? sinR(v.letra)+"R" : "")
      : S(v.letra);
  });
  r.filas = r.sol.map(s => {
    const v = r.vac.find(v => S(v.para)===S(s.m));
    return {
      m:S(s.m), nom:s.c.nom, antig:s.c.antig, turno:s.c.turno,
      lineaActual:s.c.linea, prefs:(s.prefs||[]).filter(S),
      respeta:!!s.respeta, sinDatos: !!s.sinDatos, dejaProvisional: !!s.dejaProvisional,
      letraActual: s.c.letra,
      linea: v ? v.linea : "", letra: v ? v.letraFinal : "",
      titular: v ? S(v.titular) : "", cerrada: v ? v.manual : false
    };
  });
  return r;
}

/* ══════════ avisos sobre los datos ══════════ */
function avisos(){
  const a = [];
  const sinAntig = DB.conductores.filter(c => !aFecha(c.antig));
  if(sinAntig.length) a.push({t:"warn", n:sinAntig.length,
    txt:"sin fecha de antigüedad — el reparto los manda al final de la cola", ir:"padron", f:"sinantig"});

  const sinLetra = DB.conductores.filter(c => !esG0(c.linea) && !S(c.letra));
  if(sinLetra.length) a.push({t:"warn", n:sinLetra.length,
    txt:"con línea pero sin letra de franqueo", ir:"padron", f:"sinletra"});

  const dup = {}; DB.conductores.forEach(c => dup[S(c.m)] = (dup[S(c.m)]||0)+1);
  const nDup = Object.values(dup).filter(n=>n>1).length;
  if(nDup) a.push({t:"bad", n:nDup, txt:"matrículas repetidas en el padrón", ir:"padron", f:""});

  const huerf = DB.bajas.filter(b => !cond(b.titular));
  if(huerf.length) a.push({t:"bad", n:huerf.length,
    txt:"titulares de baja larga que no están en el padrón — sin ellos no hay letra ni línea",
    ir:"bajas", f:""});

  // pareja de línea: misma letra, mismo tipo, turno contrario
  const pares = {};
  DB.conductores.forEach(c => {
    if(esG0(c.linea) || !S(c.letra) || norm(c.letra)==="Z") return;
    if(["3197","3198"].includes(linKey(c.linea))) return;
    const k = linKey(c.linea)+"|"+sinR(c.letra)+"|"+S(c.tipo);
    (pares[k] ||= []).push(c);
  });
  const solos = Object.values(pares).filter(g => g.length===1).length;
  if(solos) a.push({t:"warn", n:solos, txt:"plazas sin pareja de turno — revisar la letra", ir:"padron", f:""});

  return a;
}

/* ══════════ navegación ══════════ */
let vista = "inicio";
function ir(v, filtro){
  vista = v;
  $$("#tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.v===v)));
  $$("main > section").forEach(s => s.hidden = (s.id !== "v-"+v));
  if(filtro !== undefined && v==="padron"){ $("#fPadron").value = filtro; }
  pinta();
  window.scrollTo({top:0});
}
/* ══════════ pintado ══════════ */
function pinta(){
  try{ pintaTodo(); }
  catch(err){
    console.error(err);
    const caja = document.querySelector("main > section:not([hidden])");
    if(caja) caja.innerHTML = '<div class="card"><div class="warnbox" style="background:var(--red-soft);'+
      'border-color:var(--red);color:var(--red)"><b>Algo ha fallado al pintar esta pantalla.</b><br>'+
      'Casi siempre es que los ficheros de la app son de versiones distintas: vuelve a subir '+
      '<b>app.js</b>, <b>index.html</b> y <b>sw.js</b> juntos, y recarga.<br><br>'+
      'Versión cargada: <b>'+VERSION+'</b><br>Fallo: '+esc(err.message)+'</div></div>';
  }
}
function pintaTodo(){
  const hay = DB.conductores.length > 0;
  $("#sinDatos").hidden = hay; $("#conDatos").hidden = !hay;
  $("#estado").textContent = hay ? (DB.conductores.length + " conductores") : "sin datos";
  $("#estado").className = "pill " + (hay ? "p-ok" : "p-mute");

  if(vista==="inicio" && hay) pintaInicio();
  if(vista==="padron") pintaPadron();
  if(vista==="bajas")  pintaBajas();
  if(vista==="convs")  pintaConvs();
  if(vista==="acta")   pintaActa();
  if(vista==="sync" && typeof pintaSync==="function") pintaSync();
}

function pintaInicio(){
  const lin = new Set(DB.conductores.filter(c=>!esG0(c.linea)).map(c=>linKey(c.linea)));
  $("#kConductores").textContent = DB.conductores.length;
  $("#kLineas").textContent = lin.size;
  $("#kGrupo0").textContent = DB.conductores.filter(c=>esG0(c.linea)).length;
  $("#kBajas").textContent = DB.bajas.length;
  $("#kConvs").textContent = DB.convs.filter(c=>c.estado!=="cerrada").length;

  const box = $("#avisos"), a = avisos();
  box.innerHTML = "";
  if(!a.length){ box.innerHTML = '<div class="okbox">No hay nada pendiente. Los datos están completos.</div>'; return; }
  a.forEach(x => {
    const d = document.createElement("div");
    d.className = x.t==="bad" ? "warnbox" : "warnbox";
    if(x.t==="bad"){ d.style.background="var(--red-soft)"; d.style.borderColor="var(--red)"; d.style.color="var(--red)"; }
    d.style.cursor = "pointer";
    d.innerHTML = '<b class="num">'+x.n+'</b> '+x.txt+' <span style="float:right">›</span>';
    d.onclick = () => ir(x.ir, x.f);
    box.appendChild(d);
  });
}

/* ── padrón ── */
function pintaPadron(){
  const q = norm($("#qPadron").value), f = $("#fPadron").value;
  let lista = DB.conductores.slice().sort((a,b)=> ord(a.antig)-ord(b.antig));
  if(f==="g0")       lista = lista.filter(c=>esG0(c.linea));
  if(f==="sinletra") lista = lista.filter(c=>!esG0(c.linea) && !S(c.letra));
  if(f==="sinantig") lista = lista.filter(c=>!aFecha(c.antig));
  if(f==="baja")     lista = lista.filter(c=>esBaja(c.m));
  if(q) lista = lista.filter(c => [c.m,c.nom,c.linea,c.letra,c.nomLinea,c.zona]
                   .map(norm).some(v=>v.includes(q)));

  $("#cPadron").textContent = lista.length + " de " + DB.conductores.length + " conductores";
  const tb = $("#tPadron tbody"); tb.innerHTML = "";
  lista.slice(0,400).forEach(c => {
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    tr.onclick = () => editaCond(c.m);
    tr.innerHTML =
      '<td class="num"><b>'+esc(c.m)+'</b></td>'+
      '<td>'+esc(c.nom)+(esBaja(c.m)?' <span class="pill p-bad">baja larga</span>':'')+'</td>'+
      '<td class="num">'+(esG0(c.linea)?'<span class="pill p-mute">Grupo 0</span>':esc(c.linea))+'</td>'+
      '<td>'+(S(c.letra)?esc(c.letra):'<span class="pill p-warn">sin letra</span>')+'</td>'+
      '<td class="num">'+esc(c.turno)+'</td><td>'+esc(c.tipo)+'</td>'+
      '<td class="num">'+(aFecha(c.antig)?fFecha(c.antig):'<span class="pill p-warn">sin fecha</span>')+'</td>'+
      '<td class="num">'+esc(c.grVac)+'</td><td>'+esc(c.zona)+'</td>';
    tb.appendChild(tr);
  });
  if(lista.length > 400){
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="9" class="note">… y '+(lista.length-400)+' más. Afina la búsqueda.</td>';
    tb.appendChild(tr);
  }
}
const esc = v => S(v).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ── bajas largas ── */
function pintaBajas(){
  const tb = $("#tBajas tbody"); tb.innerHTML = "";
  if(!DB.bajas.length){
    tb.innerHTML = '<tr><td colspan="8"><div class="empty"><b>No hay bajas largas</b>'+
      '<p>Añade una cuando un titular se ausente y su plaza la cubra otro conductor.</p></div></td></tr>';
    return;
  }
  DB.bajas.forEach((b,i) => {
    const t = cond(b.titular), s = cond(b.suplente);
    const tr = document.createElement("tr");
    tr.innerHTML =
      '<td><b class="num">'+esc(b.titular)+'</b> '+(t?esc(t.nom):'<span class="pill p-bad">no está en el padrón</span>')+'</td>'+
      '<td class="num">'+esc(t?t.linea:"")+'</td><td>'+esc(t?t.letra:"")+'</td>'+
      '<td class="num">'+esc(t?t.turno:"")+'</td><td>'+esc(t?t.tipo:"")+'</td>'+
      '<td>'+(S(b.suplente)? '<b class="num">'+esc(b.suplente)+'</b> '+(s?esc(s.nom):'')
             : '<span class="pill p-warn">sin cubrir</span>')+'</td>'+
      '<td>'+(t&&S(t.letra)?'<span class="pill p-info">'+esc(sinR(t.letra)+"R")+'</span>':'')+'</td>'+
      '<td></td>';
    const td = tr.lastElementChild;
    const bE = document.createElement("button"); bE.className="btn quiet"; bE.textContent="Editar";
    bE.onclick = () => editaBaja(i);
    const bD = document.createElement("button"); bD.className="btn danger"; bD.textContent="Quitar";
    bD.style.marginLeft="6px";
    bD.onclick = () => confirmar("Quitar la baja larga de "+(t?t.nom:b.titular)+"?",
      "El titular vuelve a su plaza y el suplente pierde la letra provisional.",
      ()=>{ DB.bajas.splice(i,1); guardar(); pinta(); toast("Baja larga quitada"); });
    td.append(bE,bD);
    tb.appendChild(tr);
  });
}

/* ── convocatorias ── */
let convAbierta = null;

function pintaConvs(){
  if(convAbierta !== null){ $("#listaConvs").hidden = true; $("#detalleConv").hidden = false; pintaDetalle(); return; }
  $("#listaConvs").hidden = false; $("#detalleConv").hidden = true;
  const box = $("#convsBox"); box.innerHTML = "";
  if(!DB.convs.length){
    box.innerHTML = '<div class="empty"><b>Todavía no hay convocatorias</b>'+
      '<p>Abre una para meter las plazas que salen y las solicitudes.</p></div>';
    return;
  }
  ordenadas().forEach(({ c, i }) => {
    const r = adjudicar(c);
    const dadas = r.vac.filter(v=>v.para).length;
    const arch = c.estado === "cerrada";
    const d = document.createElement("div");
    d.className = "tile convo" + (arch ? " archivada" : "");
    d.onclick = () => { convAbierta = i; pinta(); };
    d.innerHTML =
      '<div class="row"><b style="font-size:17px;flex:1;min-width:0">'+esc(c.nombre)+'</b>'+
      '<span class="pill '+(arch?"p-mute":"p-ok")+'">'+(arch?"archivada":"abierta")+'</span></div>'+
      '<span>'+(c.tipo==="prov"?"Relevos provisionales":"Ordinaria")+' · '+
      c.vacantes.length+' plazas · '+c.solicitudes.filter(s=>!s.anulada).length+' solicitudes · '+
      '<b class="num">'+dadas+'</b> adjudicadas</span>';
    const fila = document.createElement("div");
    fila.className = "row"; fila.style.marginTop = "10px";
    boton(fila, "Editar", "quiet", () => editaConv(i));
    boton(fila, arch ? "Desarchivar" : "Archivar", "quiet", () => {
      c.estado = arch ? "abierta" : "cerrada"; guardar(); pinta();
      toast(arch ? "Vuelve a estar abierta" : "Archivada");
    });
    boton(fila, "Borrar", "danger", () => confirmar("Borrar «"+c.nombre+"»?",
      "Se van sus "+c.vacantes.length+" plazas y sus "+c.solicitudes.length+
      " solicitudes. Esto no se puede deshacer.",
      () => { DB.convs.splice(i,1); guardar(); pinta(); toast("Convocatoria borrada"); }));
    d.appendChild(fila);
    box.appendChild(d);
  });
}
/* la más nueva arriba; las que vienen de antes del cambio, al final */
function ordenadas(){
  return DB.convs.map((c,i) => ({ c, i }))
    .sort((x,y) => (y.c.creada||0) - (x.c.creada||0) || y.i - x.i);
}
function boton(dentro, txt, clase, fn){
  const b = document.createElement("button");
  b.className = "btn " + clase; b.textContent = txt;
  b.onclick = e => { e.stopPropagation(); fn(); };
  dentro.appendChild(b);
}
function editaConv(i){
  const c = DB.convs[i];
  abrirDlg("Convocatoria",
    campo("c_nom","Nombre",c.nombre)+
    campo("c_mes","Mes del acta",c.mes)+
    '<p class="note">El tipo no se puede cambiar: una ordinaria y una de provisionales '+
    'reparten de forma distinta. Si te equivocaste de tipo, bórrala y crea la otra.</p>',
    [{txt:"Cancelar"},{txt:"Guardar", clase:"", fn:()=>{
      const n = v("c_nom"); if(!n){ toast("Ponle un nombre"); return false; }
      c.nombre = n; c.mes = v("c_mes"); guardar(); pinta(); toast("Guardado");
    }}]);
}

function pintaDetalle(){
  const c = DB.convs[convAbierta]; if(!c){ convAbierta=null; return pintaConvs(); }
  const prov = c.tipo === "prov";
  $("#convTitulo").textContent = c.nombre;
  $("#convSub").textContent = prov
    ? "Plazas de titulares de baja larga. Quien las coge entra con la letra del titular y una R detrás, y la pierde cuando el titular vuelve."
    : "Convocatoria ordinaria de líneas.";
  $("#convEstado").textContent = c.estado==="cerrada" ? "archivada" : "abierta";
  $("#convEstado").className = "pill " + (c.estado==="cerrada" ? "p-mute" : "p-ok");
  $("#btnCerrarConv").textContent = c.estado==="cerrada" ? "Desarchivar" : "Archivar";
  $("#convMes").value = S(c.mes);
  $("#convCascada").checked = !!c.cascada;
  $("#convCascada").parentElement.hidden = prov;

  const r = adjudicar(c);

  /* vacantes */
  $("#tVac thead").innerHTML = '<tr><th>Nº</th>'+
    (prov?'<th>Titular de baja</th>':'')+
    '<th>Línea</th><th>Nombre</th><th>Letra</th><th>Turno</th><th>Tipo</th>'+
    '<th>Se la queda</th><th></th></tr>';
  const tv = $("#tVac tbody"); tv.innerHTML = "";
  if(!c.vacantes.length){
    tv.innerHTML = '<tr><td colspan="9"><div class="empty"><b>Sin plazas</b>'+
      '<p>Añade las plazas que salen en esta convocatoria.</p></div></td></tr>';
  }
  r.vac.forEach((v,i) => {
    const tr = document.createElement("tr");
    const quien = v.para ? ('<b class="num">'+esc(v.para)+'</b> '+esc(nomDe(v.para))+
        (v.manual?' <span class="pill p-ok">cerrada</span>':' <span class="pill p-info">por antigüedad</span>'))
      : '<span class="pill p-mute">libre</span>';
    tr.innerHTML = '<td class="num">'+(i+1)+'</td>'+
      (prov? '<td><b class="num">'+esc(v.titular)+'</b> '+
        (cond(v.titular)?esc(nomDe(v.titular)):'<span class="pill p-bad">no está en el padrón</span>')+'</td>' : '')+
      '<td class="num">'+esc(v.linea)+'</td><td>'+esc(v.nomLinea||nombreLinea(v.linea))+'</td>'+
      '<td>'+(S(v.letraFinal)?'<b>'+esc(v.letraFinal)+'</b>':'<span class="pill p-warn">sin letra</span>')+'</td>'+
      '<td class="num">'+esc(v.turno)+'</td><td>'+esc(v.tipo)+
      (v.auto?' <span class="pill p-info">la deja otro</span>':'')+'</td>'+
      '<td>'+quien+'</td><td></td>';
    const td = tr.lastElementChild;
    if(!v.auto){
      const b1 = document.createElement("button"); b1.className="btn quiet"; b1.textContent="Editar";
      b1.onclick = () => editaVac(i);
      const b2 = document.createElement("button"); b2.className="btn danger"; b2.textContent="Quitar";
      b2.style.marginLeft="6px";
      b2.onclick = () => { c.vacantes.splice(i,1); guardar(); pinta(); };
      td.append(b1,b2);
    }
    tv.appendChild(tr);
  });

  /* solicitudes */
  $("#tSol thead").innerHTML = '<tr><th>Matr.</th><th>Nombre</th><th>Antigüedad</th><th>Turno</th>'+
    '<th>Línea actual</th><th>Pide</th>'+(prov?'':'<th>Resp. turno</th>')+'<th>Coge</th><th></th></tr>';
  const ts = $("#tSol tbody"); ts.innerHTML = "";
  if(!c.solicitudes.length){
    ts.innerHTML = '<tr><td colspan="9"><div class="empty"><b>Sin solicitudes</b>'+
      '<p>Añade quién pide plaza y en qué orden de preferencia.</p></div></td></tr>';
  }
  c.solicitudes.forEach((s,i) => {
    const cc = cond(s.m), f = r.filas.find(f=>S(f.m)===S(s.m));
    const tr = document.createElement("tr");
    if(s.anulada) tr.style.opacity = ".45";
    tr.innerHTML =
      '<td class="num"><b>'+esc(s.m)+'</b></td>'+
      '<td>'+(cc?esc(cc.nom):'<span class="pill p-bad">no está en el padrón</span>')+
        (s.anulada?' <span class="pill p-mute">anulada</span>':'')+
        (s.sinPlaza?' <span class="pill p-warn">sin plaza a mano</span>':'')+'</td>'+
      '<td class="num">'+(cc?fFecha(cc.antig):'')+'</td>'+
      '<td class="num">'+(cc?esc(cc.turno):'')+'</td>'+
      '<td class="num">'+(cc? (esG0(cc.linea)?'<span class="pill p-mute">Grupo 0</span>':esc(cc.linea)) :'')+'</td>'+
      '<td>'+esc((s.prefs||[]).filter(S).join(" - "))+'</td>'+
      (prov?'':'<td>'+(s.respeta?'<span class="pill p-info">SÍ</span>':'NO')+'</td>')+
      '<td>'+(f && S(f.linea)
        ? '<b class="num">'+esc(f.linea)+'</b>'+(S(f.letra)?' <span class="pill p-ok">'+esc(f.letra)+'</span>':'')
        : '<span class="pill p-mute">—</span>')+'</td><td></td>';
    const td = tr.lastElementChild;
    const b1 = document.createElement("button"); b1.className="btn quiet"; b1.textContent="Editar";
    b1.onclick = () => editaSol(i);
    const b2 = document.createElement("button"); b2.className="btn danger"; b2.textContent=s.anulada?"Reactivar":"Anular";
    b2.style.marginLeft="6px";
    b2.onclick = () => { s.anulada = !s.anulada; guardar(); pinta(); };
    td.append(b1,b2);
    ts.appendChild(tr);
  });

  /* resultado */
  const box = $("#resultadoBox"); box.innerHTML = "";
  const dadas = r.filas.filter(f=>S(f.linea));
  const fuera = r.filas.filter(f=>!S(f.linea));
  if(!r.filas.length){ box.innerHTML = '<p class="note">Sin solicitudes todavía.</p>'; }
  else {
    let h = '<div class="scroll"><table><thead><tr><th>Nº</th><th>Nombre</th><th>Antigüedad</th>'+
      '<th>Pide</th><th>Coge</th><th>Letra</th></tr></thead><tbody>';
    dadas.forEach(f => {
      h += '<tr><td class="num"><b>'+esc(f.m)+'</b></td><td>'+esc(f.nom)+'</td>'+
        '<td class="num">'+fFecha(f.antig)+'</td><td>'+esc(f.prefs.join(" - "))+'</td>'+
        '<td class="num"><b>'+esc(f.linea)+'</b></td>'+
        '<td>'+(S(f.letra)?'<span class="pill p-ok">'+esc(f.letra)+'</span>'
               :'<span class="pill p-warn">falta la letra del titular</span>')+'</td></tr>';
    });
    h += '</tbody></table></div>';
    if(fuera.length){
      h += '<p class="note" style="margin-top:12px"><b>Se quedan fuera ('+fuera.length+'):</b> '+
        fuera.map(f=>esc(f.nom)+" ("+esc(f.m)+")").join(" · ") + '</p>';
    }
    const prov2 = r.filas.filter(f=>f.dejaProvisional);
    if(prov2.length){
      h = '<div class="warnbox">'+
          prov2.map(f=>'<b>'+esc(f.nom)+'</b> deja la '+esc(f.lineaActual)+' ('+esc(f.letraActual)+')').join(" · ")+
          '. Esa plaza la ocupaba como relevo provisional, así que no es suya: '+
          '<b>no sale en esta convocatoria</b> y queda para la siguiente. '+
          'El titular de baja se queda sin quien le cubra.</div>' + h;
    }
    const malos = r.filas.filter(f=>f.sinDatos);
    if(malos.length){
      h = '<div class="warnbox" style="background:var(--red-soft);border-color:var(--red);color:var(--red)">'+
          '<b>'+malos.length+'</b> fuera del reparto por falta de datos: '+
          malos.map(f=>esc(f.m)).join(", ")+'. Ábrelos en la lista de arriba y pon nombre y antigüedad.'+
          '</div>' + h;
    }
    const auto = r.vac.filter(v=>v.auto);
    if(auto.length){
      h = '<div class="warnbox">Han entrado <b>'+auto.length+'</b> plazas más porque las dejan '+
          'conductores que cogen línea en esta misma convocatoria.</div>' + h;
    }
    box.innerHTML = h;
  }
}
/* ══════════ diálogos ══════════ */
const dlg = $("#dlg");
function abrirDlg(titulo, html, botones){
  $("#dlgT").textContent = titulo;
  $("#dlgB").innerHTML = html;
  const f = $("#dlgF"); f.innerHTML = "";
  botones.forEach(b => {
    const el = document.createElement("button");
    el.className = "btn " + (b.clase||"quiet"); el.textContent = b.txt;
    el.onclick = () => { if(b.fn && b.fn()===false) return; dlg.close(); };
    f.appendChild(el);
  });
  dlg.showModal();
}
$("#dlgX").onclick = () => dlg.close();
function confirmar(titulo, texto, fn){
  abrirDlg(titulo, '<p>'+esc(texto)+'</p>',
    [{txt:"Cancelar"},{txt:"Sí, hacerlo", clase:"danger", fn}]);
}
const campo = (id,lab,val,tipo="text",extra="") =>
  '<label class="fld" style="margin-bottom:10px">'+lab+
  '<input type="'+tipo+'" id="'+id+'" value="'+esc(val)+'" '+extra+'></label>';
const v = id => S(($("#"+id)||{}).value);

/* conductor */
function editaCond(m){
  const c = m ? cond(m) : null;
  const d = c || { m:"",nom:"",zona:"",linea:"",nomLinea:"",letra:"",turno:"",tipo:"",antig:"",grVac:"",os:"",tl:"",nota:"" };
  abrirDlg(c ? "Conductor "+c.m : "Nuevo conductor",
    '<div class="grid" style="grid-template-columns:1fr 1fr">'+
    campo("f_m","Matrícula",d.m) + campo("f_nom","Nombre",d.nom) +
    campo("f_linea","Línea (0 = Grupo 0)",d.linea) + campo("f_letra","Letra de franqueo",d.letra) +
    campo("f_turno","Turno (1 = tarde / 2 = mañana)",d.turno) +
    '<label class="fld" style="margin-bottom:10px">Tipo de plaza<select id="f_tipo">'+
      ["","Fija","Relevo"].map(t=>'<option'+(S(d.tipo)===t?' selected':'')+'>'+t+'</option>').join("")+
    '</select></label>'+
    campo("f_antig","Antigüedad de empresa",iso(d.antig),"date") +
    campo("f_grVac","Grupo de vacaciones",d.grVac) +
    campo("f_zona","Zona",d.zona) + campo("f_os","OS (calendario)",d.os) +
    '</div>'+ campo("f_nota","Nota",d.nota),
    [ ...(c ? [{txt:"Borrar del padrón", clase:"danger", fn:()=>{
          DB.conductores = DB.conductores.filter(x=>S(x.m)!==S(c.m)); guardar(); pinta(); toast("Conductor borrado");
        }}] : []),
      {txt:"Cancelar"},
      {txt:"Guardar", clase:"", fn:()=>{
        const mm = v("f_m"); if(!mm){ toast("Falta la matrícula"); return false; }
        if(!c && cond(mm)){ toast("Esa matrícula ya está en el padrón"); return false; }
        const o = c || {}; DB.conductores.includes(o) || DB.conductores.push(o);
        Object.assign(o, { m:mm, nom:v("f_nom"), linea:v("f_linea"), letra:v("f_letra"),
          turno:v("f_turno"), tipo:v("f_tipo"), antig:v("f_antig"), grVac:v("f_grVac"),
          zona:v("f_zona"), os:v("f_os"), nota:v("f_nota") });
        o.nomLinea = nombreLinea(o.linea) || o.nomLinea || "";
        guardar(); pinta(); toast("Guardado");
      }}]);
}

/* baja larga */
function editaBaja(i){
  const b = i>=0 ? DB.bajas[i] : { titular:"", suplente:"", desde:"" };
  abrirDlg(i>=0 ? "Baja larga" : "Nueva baja larga",
    campo("f_tit","Matrícula del titular de baja",b.titular)+
    campo("f_sup","Matrícula de quien le cubre (puede quedar vacío)",b.suplente)+
    campo("f_desde","Desde",iso(b.desde),"date")+
    '<p class="note">El suplente lleva la letra del titular con una R detrás. Si el titular no está en '+
    'el padrón, la app no puede sacar ni su línea ni su letra.</p>',
    [{txt:"Cancelar"},{txt:"Guardar", clase:"", fn:()=>{
      const t = v("f_tit"); if(!t){ toast("Falta la matrícula del titular"); return false; }
      const o = i>=0 ? b : {}; if(i<0) DB.bajas.push(o);
      Object.assign(o, { titular:t, suplente:v("f_sup"), desde:v("f_desde") });
      guardar(); pinta(); toast("Guardado");
    }}]);
}

/* vacante */
function editaVac(i){
  const c = DB.convs[convAbierta], prov = c.tipo==="prov";
  const x = i>=0 ? c.vacantes[i] : { titular:"",linea:"",nomLinea:"",letra:"",turno:"",tipo:"",adjudicada:"" };
  abrirDlg(i>=0 ? "Plaza" : "Nueva plaza",
    (prov ? campo("f_tit","Matrícula del titular de baja",x.titular)+
      '<p class="note" style="margin:-4px 0 12px">Con la matrícula del titular, la línea, la letra y el turno salen solos.</p>'+
      '<div id="altaRapida" hidden>'+ fichaAlta() +'</div>' : "")+
    '<div class="grid" style="grid-template-columns:1fr 1fr">'+
    campo("f_linea","Línea",x.linea)+campo("f_letra","Letra de franqueo",x.letra)+
    campo("f_turno","Turno",x.turno)+
    '<label class="fld" style="margin-bottom:10px">Tipo<select id="f_tipo">'+
      ["","Fija","Relevo"].map(t=>'<option'+(S(x.tipo)===t?' selected':'')+'>'+t+'</option>').join("")+
    '</select></label></div>'+
    campo("f_adj","Adjudicada a (matrícula) — déjalo vacío y la reparte la antigüedad",x.adjudicada),
    [{txt:"Cancelar"},{txt:"Guardar", clase:"", fn:()=>{
      if(prov && S(v("f_tit")) && !cond(v("f_tit")) && !guardaAlta(v("f_tit"))) return false;
      const o = i>=0 ? x : {}; if(i<0) c.vacantes.push(o);
      Object.assign(o, { linea:v("f_linea"), letra:v("f_letra"), turno:v("f_turno"),
                         tipo:v("f_tipo"), adjudicada:v("f_adj") });
      if(prov){
        o.titular = v("f_tit");
        const t = cond(o.titular);
        if(t){ o.linea = o.linea||S(t.linea); o.letra = o.letra||S(t.letra);
               o.turno = o.turno||S(t.turno); o.tipo = o.tipo||S(t.tipo); }
      }
      o.nomLinea = nombreLinea(o.linea);
      guardar(); pinta(); toast("Guardado");
    }}]);
  if(prov) vigilaMatricula("f_tit");
}

/* solicitud */
function editaSol(i){
  const c = DB.convs[convAbierta], prov = c.tipo==="prov";
  const s = i>=0 ? c.solicitudes[i] : { m:"", prefs:[], respeta:false };
  const p = (s.prefs||[]).filter(S);
  abrirDlg(i>=0 ? "Solicitud" : "Nueva solicitud",
    campo("f_m","Matrícula",s.m)+
    '<div id="altaRapida" hidden>'+ fichaAlta() +'</div>'+
    campo("f_prefs","Líneas que pide, por orden y separadas por guiones",p.join("-"))+
    '<p class="note" style="margin:-4px 0 12px">Por ejemplo: 3122-3336-3129. Coge la primera que siga libre.</p>'+
    (prov ? "" : '<label class="row" style="gap:8px"><input type="checkbox" id="f_resp" '+
      (s.respeta?"checked":"")+' style="width:auto"><span>Respetar turno</span></label>'),
    [{txt:"Cancelar"},{txt:"Guardar", clase:"", fn:()=>{
      const mm = v("f_m"); if(!mm){ toast("Falta la matrícula"); return false; }
      if(!cond(mm) && !guardaAlta(mm)) return false;
      const o = i>=0 ? s : {}; if(i<0) c.solicitudes.push(o);
      Object.assign(o, { m:mm, prefs:v("f_prefs").split(/[-,;\s]+/).map(S).filter(Boolean),
                         respeta: prov ? false : !!($("#f_resp")||{}).checked, anulada: !!o.anulada });
      guardar(); pinta(); toast("Guardado");
    }}]);
  vigilaMatricula("f_m");
}

/* ── alta rápida: cuando la matrícula no está en el padrón ── */
function fichaAlta(){
  return '<div class="warnbox">Esa matrícula no está en el padrón. Sin antigüedad no puedo ordenarla, '+
         'así que rellena al menos el nombre y la fecha: se dará de alta en el padrón al guardar.</div>'+
         '<div class="grid" style="grid-template-columns:1fr 1fr">'+
         campo("a_nom","Nombre","") +
         campo("a_antig","Antigüedad de empresa","","date") +
         campo("a_linea","Línea actual (0 = Grupo 0)","") +
         campo("a_letra","Letra de franqueo","") +
         campo("a_turno","Turno (1 = tarde / 2 = mañana)","") +
         '<label class="fld" style="margin-bottom:10px">Tipo de plaza<select id="a_tipo">'+
           ["","Fija","Relevo"].map(t=>'<option>'+t+'</option>').join("")+
         '</select></label></div>';
}
function vigilaMatricula(id){
  const e = $("#"+id), caja = $("#altaRapida"); if(!e || !caja) return;
  const mira = () => { caja.hidden = !S(e.value) || !!cond(S(e.value)); };
  e.oninput = mira; mira();
}
function guardaAlta(m){
  const nom = v("a_nom"), antig = v("a_antig");
  if(!nom || !antig){ toast("Pon al menos el nombre y la antigüedad"); return false; }
  const o = { m, nom, antig, linea:v("a_linea"), letra:v("a_letra"), turno:v("a_turno"),
              tipo:v("a_tipo"), nomLinea:"", grVac:"", zona:"", os:"", tl:"",
              nota:"Dado de alta desde una convocatoria" };
  o.nomLinea = nombreLinea(o.linea);
  DB.conductores.push(o);
  toast(nom + " añadido al padrón");
  return true;
}

/* ══════════ acta ══════════ */
function pintaActa(){
  const sel = $("#actaSel"), antes = sel.value;
  sel.innerHTML = ordenadas().map(({c,i})=>{
      const n = c.solicitudes.filter(s=>!s.anulada).length;
      return '<option value="'+i+'">'+esc(c.nombre)+
        (c.estado==="cerrada"?" · archivada":"")+' · '+(n?n+" solicitudes":"sin solicitudes")+
        '</option>'; }).join("")
    || '<option value="">— no hay convocatorias —</option>';
  if(antes && antes < DB.convs.length) sel.value = antes;
  const i = +sel.value, c = DB.convs[i];
  const box = $("#actaBox");
  if(!c){ box.innerHTML = '<div class="empty"><b>No hay convocatorias</b><p>Crea una para poder sacar el acta.</p></div>'; return; }

  const vivas = c.solicitudes.filter(s=>!s.anulada).length;
  if(!vivas){
    box.innerHTML = '<div class="empty"><b>«'+esc(c.nombre)+'» no tiene solicitudes</b>'+
      '<p>Por eso el acta sale vacía. Elige otra convocatoria en el desplegable de arriba, '+
      'o métele las solicitudes en la pestaña Convocatorias.</p></div>';
    return;
  }
  box.innerHTML =
    '<div class="note noprint" style="margin-bottom:10px">Pincha una fila para cambiar a mano '+
    'la plaza que le toca. El acta se recalcula sola.</div>' + actaHTML(c);
  box.querySelectorAll("tbody tr").forEach(tr => {
    tr.style.cursor = "pointer";
    tr.title = "Pincha para cambiar la plaza que se le adjudica";
    tr.onclick = () => cambiaAdjudicacion(i, tr.dataset.m);
  });
}

function actaHTML(c){
  const r = adjudicar(c), prov = c.tipo==="prov";
  const filas = r.filas.slice().sort((a,b)=>ord(a.antig)-ord(b.antig));
  return '<h2 style="text-align:center;font-size:23px;margin-bottom:14px;border:2px solid currentColor;padding:10px">'+
      (prov?"ADJUDICACION DE RELEVOS PROVISIONALES ":"ADJUDICACION DE LINEAS ")+esc(norm(c.mes))+'</h2>'+
    '<div class="scroll"><table><thead><tr>'+
      '<th>NUM.</th><th>NOMBRE</th><th>ANTIGÜEDAD</th><th>TURNO</th>'+
      (prov?'':'<th>RESP. TURNO</th>')+
      '<th>LINEA ACTUAL</th><th>LINEAS SOLICITADAS</th><th>LINEA ADJUDICADA</th>'+
      (prov?'<th>LETRA PROVISIONAL</th>':'')+
    '</tr></thead><tbody>'+
    filas.map(f =>
      '<tr data-m="'+esc(f.m)+'"><td class="num">'+esc(f.m)+'</td><td>'+esc(f.nom)+'</td>'+
      '<td class="num">'+fFecha(f.antig)+'</td><td class="num">'+esc(f.turno)+'</td>'+
      (prov?'':'<td>'+(f.respeta?"SI":"")+'</td>')+
      '<td class="num">'+(esG0(f.lineaActual)?"Grupo 0":esc(f.lineaActual))+'</td>'+
      '<td>'+esc(f.prefs.join(" - "))+'</td>'+
      '<td class="num"><b>'+esc(f.linea)+'</b></td>'+
      (prov?'<td><b>'+esc(f.letra)+'</b></td>':'')+'</tr>').join("")+
    '</tbody></table></div>';
}

/* cambiar a mano la plaza de un conductor: se guarda en la convocatoria,
   así el acta y los datos siguen diciendo lo mismo */
function cambiaAdjudicacion(iConv, m){
  const c = DB.convs[iConv]; if(!c || !m) return;
  const r = adjudicar(c);
  const suya = r.vac.find(v => S(v.para)===S(m));
  const libres = r.vac.map((v,j) => ({ v, j }))
    .filter(x => !x.v.para || S(x.v.para)===S(m));
  abrirDlg("Plaza de "+esc(nomDe(m)||m),
    '<label class="fld">Qué plaza se le adjudica<select id="ad_v">'+
      '<option value=""'+(((c.solicitudes.find(s=>S(s.m)===S(m))||{}).sinPlaza)?" selected":"")+
        '>— ninguna: se queda sin plaza —</option>'+
      libres.map(x => '<option value="'+x.j+'"'+(x.v===suya?" selected":"")+'>'+
        esc(x.v.linea)+' · '+esc(x.v.letraFinal||x.v.letra||"sin letra")+
        ' · turno '+esc(x.v.turno)+' · '+esc(x.v.tipo||"")+'</option>').join("")+
    '</select></label>'+
    '<p class="note">Solo salen las plazas de esta convocatoria que están libres, más la suya. '+
    'Lo que elijas queda fijado a mano y el reparto por antigüedad ya no lo toca. '+
    'Si le dejas sin plaza sigue saliendo en el acta, pero sin línea.</p>'+
    (suya ? '<p class="note">Ahora tiene la <b>'+esc(suya.linea)+'</b> '+
      (suya.manual ? 'fijada a mano.' : 'por antigüedad.')+'</p>' : ''),
    [{txt:"Cancelar"},
     ...(suya && suya.manual ? [{txt:"Soltar y dejar que lo reparta la antigüedad", fn:()=>{
        c.vacantes.forEach(v => { if(S(v.adjudicada)===S(m)) v.adjudicada = ""; });
        guardar(); pinta(); toast("Vuelve a repartirlo la antigüedad");
     }}] : []),
     {txt:"Guardar", clase:"", fn:()=>{
        const j = v("ad_v");
        c.vacantes.forEach(v => { if(S(v.adjudicada)===S(m)) v.adjudicada = ""; });
        const sol = c.solicitudes.find(s => S(s.m)===S(m));
        if(j === ""){
          /* queda fuera del reparto pero sigue saliendo en el acta: si solo se
             le quitara la adjudicación, la antigüedad se la devolvería al momento */
          if(sol) sol.sinPlaza = true;
          toast("Se queda sin plaza");
        } else if(c.vacantes[+j]){
          c.vacantes[+j].adjudicada = S(m);
          if(sol) sol.sinPlaza = false;
          toast("Guardado");
        }
        guardar(); pinta();
     }}]);
}

/* ══════════ Excel: leer ══════════ */
/* Las cabeceras del Excel traen tildes y coletillas ("Turno (1=tarde / 2=mañana)"),
   así que se reconocen sin tildes y por trozo, de lo más concreto a lo más general. */
const clave = v => norm(v).normalize("NFD").replace(/[̀-ͯ]/g,"");
const H = [
  [/NOMBRE DE LA LINEA|NOMBRE LINEA/, "nomLinea"],
  [/RESPETA TURNO/,                   "respeta"],
  [/MATRICULA/,                       "m"],
  [/^NOMBRE/,                         "nom"],
  [/^LINEA|^LÍNEA/,                   "linea"],
  [/LETRA/,                           "letra"],
  [/TURNO/,                           "turno"],
  [/TIPO/,                            "tipo"],
  [/ANTIG/,                           "antig"],
  [/VACACIONES|VACAC/,                "grVac"],
  [/ZONA/,                            "zona"],
  [/CALENDARIO|^OS$/,                 "os"],
  [/^TL/,                             "tl"],
  [/NOTA/,                            "nota"]
];
const campoDe = c => { for(const [re,k] of H) if(re.test(c)) return k; return null; };

const mesHoy = () => new Date().toLocaleDateString("es-ES",{month:"long",year:"numeric"}).toUpperCase();
function hojaFilas(wb, nombre){
  const sh = wb.Sheets[nombre]; if(!sh) return null;
  return XLSX.utils.sheet_to_json(sh, { header:1, raw:false, cellDates:true, defval:"" });
}
function buscaCabecera(filas, claves){
  for(let i=0;i<Math.min(filas.length,120);i++){
    const f = (filas[i]||[]).map(x=>clave(x));
    if(claves.every(k => f.some(c => c.includes(k)))) return i;
  }
  return -1;
}
function leeExcel(buf){
  const wb = XLSX.read(buf, { type:"array", cellDates:true });
  const out = { conductores:[], bajas:[], convs:[], hojas:Object.keys(wb.Sheets) };

  /* padrón: hoja Datos */
  const dat = hojaFilas(wb, "Datos");
  if(dat){
    const h = buscaCabecera(dat, ["MATRICULA","NOMBRE"]);
    if(h >= 0){
      const cab = (dat[h]||[]).map(x=>clave(x));
      const col = {}; cab.forEach((c,j) => { const k = campoDe(c); if(k && col[k]===undefined) col[k]=j; });
      for(let i=h+1;i<dat.length;i++){
        const f = dat[i] || [];
        const m = S(f[col.m]); if(!m) continue;
        out.conductores.push({
          m, nom:S(f[col.nom]), zona:S(f[col.zona]), linea:S(f[col.linea]),
          nomLinea:S(f[col.nomLinea]), letra:S(f[col.letra]), turno:S(f[col.turno]),
          tipo:S(f[col.tipo]), antig:iso(f[col.antig]), grVac:S(f[col.grVac]),
          os:S(f[col.os]), tl:S(f[col.tl]), nota:S(f[col.nota])
        });
      }
    }
  }
  /* bajas largas: hoja Provisionales */
  const pr = hojaFilas(wb, "Provisionales");
  if(pr){
    const h = buscaCabecera(pr, ["MATR"]);
    if(h >= 0) for(let i=h+1;i<pr.length;i++){
      const t = S((pr[i]||[])[1]); if(!t || isNaN(+t)) continue;
      out.bajas.push({ titular:t, suplente:"", desde:"" });
    }
  }
  /* convocatoria de provisionales */
  const cp = hojaFilas(wb, "Conv_Provisionales");
  if(cp) out.convs.push(leeConv(cp, "prov"));
  /* convocatoria ordinaria */
  const co = hojaFilas(wb, "Convocatoria"), so = hojaFilas(wb, "Solicitudes");
  if(co) out.convs.push(leeConvOrd(co, so));
  return out;
}
function leeConv(f, tipo){
  const c = { nombre:"Relevos provisionales (del Excel)", tipo, estado:"abierta", mes:mesHoy(), cascada:false,
              vacantes:[], solicitudes:[] };
  const hs = buscaCabecera(f, ["MATR","1ª"]);
  const hv = buscaCabecera(f, ["MATR", "LETRA PROVISIONAL"]);
  const fin = hs > hv ? hs : f.length;
  if(hv >= 0) for(let i=hv+1;i<fin;i++){
    const r = f[i]||[]; const t = S(r[1]); if(!t || isNaN(+t)) continue;
    c.vacantes.push({ titular:t, linea:S(r[3]), nomLinea:S(r[4]), letra:S(r[5]),
                      turno:S(r[6]), tipo:S(r[7]), adjudicada:S(r[9]) });
  }
  /* el bloque de abajo («orden por línea») repite matrículas: hay que parar antes */
  let tope = f.length;
  for(let i=hs+1;i<f.length;i++)
    if(/ORDEN POR LINEA|LINEA PEDIDA/.test(clave((f[i]||[])[0]))){ tope = i; break; }
  const vistos = new Set();
  if(hs >= 0) for(let i=hs+1;i<tope;i++){
    const r = f[i]||[]; const m = S(r[0]); if(!m || isNaN(+m) || vistos.has(m)) continue;
    vistos.add(m);
    c.solicitudes.push({ m, prefs:[r[7],r[8],r[9],r[10]].map(S).filter(Boolean),
                         respeta:false, anulada: clave(r[12])==="SI" });
  }
  return c;
}
function leeConvOrd(f, s){
  const c = { nombre:"Convocatoria ordinaria (del Excel)", tipo:"ord", estado:"abierta", mes:mesHoy(),
              cascada:true, vacantes:[], solicitudes:[] };
  const hv = buscaCabecera(f, ["LINEA","LETRA"]);
  if(hv >= 0) for(let i=hv+1;i<f.length;i++){
    const r = f[i]||[]; const l = S(r[1]); if(!l) continue;
    const adj = S(r[6]);
    c.vacantes.push({ linea:l, nomLinea:S(r[2]), letra:S(r[3]), turno:S(r[4]), tipo:S(r[5]),
                      adjudicada: (norm(adj)==="LIBRE"||isNaN(+adj)) ? "" : adj });
  }
  if(s){
    const hs = buscaCabecera(s, ["MATR","1ª"]);
    if(hs >= 0){
      const cab = (s[hs]||[]).map(x=>clave(x));
      const p1 = cab.findIndex(x=>x==="1ª"||x==="1A"||x==="1");
      const resp = cab.findIndex(x=>x.includes("RESPETA"));
      for(let i=hs+1;i<s.length;i++){
        const r = s[i]||[]; const m = S(r[0]); if(!m || isNaN(+m)) continue;
        c.solicitudes.push({ m, prefs: p1>=0 ? r.slice(p1,p1+8).map(S).filter(Boolean) : [],
                             respeta: resp>=0 && norm(r[resp])==="SI", anulada:false });
      }
    }
  }
  return c;
}

/* ══════════ Excel: diferencias y fusión ══════════ */
function diferencias(nuevo){
  const d = { altas:[], cambios:[], convs:nuevo.convs.length, bajas:0 };
  nuevo.conductores.forEach(n => {
    const a = cond(n.m);
    if(!a){ d.altas.push(n); return; }
    const camb = [];
    ["nom","linea","letra","turno","tipo","antig","grVac","zona"].forEach(k => {
      if(S(n[k]) && norm(n[k]) !== norm(a[k])) camb.push({ k, de:S(a[k]), a:S(n[k]) });
    });
    if(camb.length) d.cambios.push({ m:n.m, nom:a.nom, camb, n });
  });
  nuevo.bajas.forEach(b => { if(!DB.bajas.some(x=>S(x.titular)===S(b.titular))) d.bajas++; });
  return d;
}
const ETIQ = { nom:"nombre", linea:"línea", letra:"letra", turno:"turno", tipo:"tipo",
               antig:"antigüedad", grVac:"grupo vacaciones", zona:"zona" };

function pideConfirmarImport(nuevo){
  const d = diferencias(nuevo);
  if(!d.altas.length && !d.cambios.length && !d.convs && !d.bajas){
    abrirDlg("No cambia nada", '<p>El Excel coincide con lo que ya tienes. No he tocado nada.</p>',
      [{txt:"Vale"}]); return;
  }
  let h = '<p>Esto es lo que cambiaría. Nada se guarda hasta que lo aceptes.</p><div class="tiles">'+
    '<div class="tile"><b class="num">'+d.altas.length+'</b><span>conductores nuevos</span></div>'+
    '<div class="tile"><b class="num">'+d.cambios.length+'</b><span>con datos distintos</span></div>'+
    '<div class="tile"><b class="num">'+d.bajas+'</b><span>bajas largas nuevas</span></div>'+
    '<div class="tile"><b class="num">'+d.convs+'</b><span>convocatorias</span></div></div>';
  if(d.cambios.length){
    h += '<h3 style="margin:16px 0 8px;font-size:16px">Datos que cambian</h3><div class="scroll">'+
      '<table><thead><tr><th>Matr.</th><th>Nombre</th><th>Campo</th><th>Ahora</th><th>Pasaría a</th></tr></thead><tbody>';
    d.cambios.slice(0,120).forEach(c => c.camb.forEach((x,j) =>
      h += '<tr><td class="num">'+(j?"":esc(c.m))+'</td><td>'+(j?"":esc(c.nom))+'</td>'+
           '<td>'+ (ETIQ[x.k]||x.k) +'</td><td class="diff-del">'+(esc(x.de)||"—")+'</td>'+
           '<td class="diff-add"><b>'+esc(x.a)+'</b></td></tr>'));
    h += '</tbody></table></div>';
    if(d.cambios.length > 120) h += '<p class="note">… y más. Se aplican todos si aceptas.</p>';
  }
  if(d.altas.length){
    h += '<h3 style="margin:16px 0 8px;font-size:16px">Conductores nuevos</h3><p class="note">'+
      d.altas.slice(0,60).map(a=>esc(a.m)+" "+esc(a.nom)).join(" · ")+'</p>';
  }
  abrirDlg("Qué cambia al cargar este Excel", h, [
    {txt:"No cambiar nada"},
    {txt:"Solo añadir lo nuevo", fn:()=>aplicaImport(nuevo,false)},
    {txt:"Aplicar todo", clase:"", fn:()=>aplicaImport(nuevo,true)}
  ]);
}
function aplicaImport(nuevo, pisar){
  nuevo.conductores.forEach(n => {
    const a = cond(n.m);
    if(!a){ DB.conductores.push(n); return; }
    if(pisar) ["nom","linea","nomLinea","letra","turno","tipo","antig","grVac","zona","os","tl","nota"]
      .forEach(k => { if(S(n[k])) a[k] = n[k]; });
  });
  nuevo.bajas.forEach(b => { if(!DB.bajas.some(x=>S(x.titular)===S(b.titular))) DB.bajas.push(b); });
  nuevo.convs.forEach(c => {
    if(!c.vacantes.length && !c.solicitudes.length) return;
    const y = DB.convs.find(x => x.nombre === c.nombre);
    if(y && pisar) Object.assign(y, c); else if(!y) DB.convs.push(c);
  });
  guardar(); pinta();
  toast("Excel cargado: " + DB.conductores.length + " conductores");
}

/* ══════════ Excel: generar ══════════ */
function baja(x){ const d=new Blob([x.buf],{type:x.tipo}); const u=URL.createObjectURL(d);
  const a=document.createElement("a"); a.href=u; a.download=x.nombre; document.body.appendChild(a);
  a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u), 4000); }

function exportaExcel(soloActa){
  const wb = XLSX.utils.book_new();
  const hoja = (nombre, aoa) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), nombre);

  if(!soloActa){
    hoja("Datos", [["Zona","Línea","Nombre de la línea","Letra franqueo","Turno","Tipo","Matrícula",
      "Nombre","Antig. empresa","Gr. vacaciones","OS","TL","Nota"],
      ...DB.conductores.slice().sort((a,b)=>ord(a.antig)-ord(b.antig)).map(c =>
        [c.zona, esG0(c.linea)?"Grupo 0":c.linea, c.nomLinea||nombreLinea(c.linea), c.letra, c.turno,
         c.tipo, c.m, c.nom, fFecha(c.antig), c.grVac, c.os, c.tl, c.nota])]);

    hoja("Provisionales", [["Matrícula de baja","Titular","Línea","Letra","Turno","Tipo",
      "Le cubre","Nombre","Letra provisional"],
      ...DB.bajas.map(b => { const t=cond(b.titular)||{};
        return [b.titular, t.nom||"", t.linea||"", t.letra||"", t.turno||"", t.tipo||"",
                b.suplente, nomDe(b.suplente), t.letra?sinR(t.letra)+"R":""]; })]);
  }

  DB.convs.forEach((c,i) => {
    const r = adjudicar(c), prov = c.tipo==="prov";
    const nom = (soloActa?"Acta ":"") + (c.nombre.slice(0,24) || ("Conv "+(i+1)));
    if(!soloActa){
      hoja(("Plazas "+(i+1)).slice(0,31), [
        [prov?"Titular de baja":"", "Línea","Nombre de la línea","Letra","Turno","Tipo","Se la queda","Nombre"],
        ...r.vac.map(v => [prov?v.titular:"", v.linea, v.nomLinea||nombreLinea(v.linea),
                           v.letraFinal, v.turno, v.tipo, v.para||"", nomDe(v.para)])]);
    }
    hoja(nom.slice(0,31), [
      [(prov?"ADJUDICACION DE RELEVOS PROVISIONALES ":"ADJUDICACION DE LINEAS ")+norm(c.mes)],
      [],
      ["NUM.","NOMBRE","ANTIGÜEDAD","TURNO", ...(prov?[]:["RESP. TURNO"]),
       "LINEA ACTUAL","LINEAS SOLICITADAS","LINEA ADJUDICADA", ...(prov?["LETRA PROVISIONAL"]:[])],
      ...r.filas.slice().sort((a,b)=>ord(a.antig)-ord(b.antig)).map(f =>
        [f.m, f.nom, fFecha(f.antig), f.turno, ...(prov?[]:[f.respeta?"SI":""]),
         esG0(f.lineaActual)?"Grupo 0":f.lineaActual, f.prefs.join(" - "), f.linea,
         ...(prov?[f.letra]:[])])]);
  });

  const buf = XLSX.write(wb, { bookType:"xlsx", type:"array" });
  const hoy = new Date().toISOString().slice(0,10);
  baja({ buf, nombre:(soloActa?"Acta_":"Comision_Lineas_")+hoy+".xlsx",
         tipo:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  toast("Excel generado");
}

/* ══════════ arranque ══════════ */
$("#tabs").onclick = e => { const b = e.target.closest("button[data-v]"); if(b) ir(b.dataset.v); };
$("#btnTema").onclick = () => {
  const r = document.documentElement;
  const oscuro = r.getAttribute("data-theme")==="dark" ||
    (!r.getAttribute("data-theme") && matchMedia("(prefers-color-scheme:dark)").matches);
  r.setAttribute("data-theme", oscuro ? "light" : "dark");
  try{ localStorage.setItem(KEY+"_tema", r.getAttribute("data-theme")); }catch(e){}
};
$("#qPadron").oninput = pintaPadron;
$("#fPadron").onchange = pintaPadron;
$("#btnNuevoCond").onclick = () => editaCond(null);
$("#btnNuevaBaja").onclick = () => editaBaja(-1);
$("#btnCargaInicio").onclick = () => { ir("fichero"); setTimeout(()=>$("#fileXls").click(), 120); };

$("#btnNuevaConvO").onclick = () => nuevaConv("ord");
$("#btnNuevaConvP").onclick = () => nuevaConv("prov");
function nuevaConv(tipo){
  const yaHay = DB.convs.filter(c => c.tipo===tipo && c.estado!=="cerrada");
  if(yaHay.length){
    const n = ordenadas().find(x => x.c === yaHay[yaHay.length-1]);
    abrirDlg("Ya tienes una abierta",
      '<p>Hay '+(yaHay.length>1 ? yaHay.length+' convocatorias abiertas' : 'una convocatoria abierta')+
      ' de ese tipo: <b>'+esc(yaHay[yaHay.length-1].nombre)+'</b>, con '+
      yaHay[yaHay.length-1].vacantes.length+' plazas y '+
      yaHay[yaHay.length-1].solicitudes.length+' solicitudes.</p>'+
      '<p>Casi siempre lo que quieres es seguir en esa. Si creas otra, las solicitudes '+
      'quedan repartidas entre dos y ninguna de las dos reparte bien.</p>',
      [{txt:"Cancelar"},
       {txt:"Abrir la que ya tengo", clase:"", fn:()=>{ convAbierta = n.i; pinta(); }},
       {txt:"Crear otra igual", clase:"danger", fn:()=>creaConv(tipo)}]);
    return;
  }
  creaConv(tipo);
}
function creaConv(tipo){
  const mes = new Date().toLocaleDateString("es-ES",{month:"long",year:"numeric"}).toUpperCase();
  DB.convs.push({ nombre:(tipo==="prov"?"Relevos provisionales ":"Líneas ")+mes, tipo,
    estado:"abierta", mes, creada: Date.now(), cascada: tipo!=="prov",
    vacantes:[], solicitudes:[] });
  guardar(); convAbierta = DB.convs.length-1; pinta();
}
$("#btnVolverConvs").onclick = () => { convAbierta = null; pinta(); };
$("#btnNuevaVac").onclick = () => editaVac(-1);
$("#btnNuevaSol").onclick = () => editaSol(-1);
$("#convMes").oninput = () => { DB.convs[convAbierta].mes = $("#convMes").value; guardar(); };
$("#convCascada").onchange = () => {
  const c = DB.convs[convAbierta];
  c.cascada = $("#convCascada").checked;
  if(!c.cascada) c.vacantes = c.vacantes.filter(v=>!v.auto);
  guardar(); pinta();
};
$("#btnCerrarConv").onclick = () => {
  const c = DB.convs[convAbierta];
  c.estado = c.estado==="cerrada" ? "abierta" : "cerrada";
  guardar(); pinta();
};
$("#actaSel").onchange = pintaActa;
$("#btnImprimir").onclick = () => window.print();
$("#btnActaXls").onclick = () => exportaExcel(true);
$("#btnExportXls").onclick = () => exportaExcel(false);
$("#btnExportJson").onclick = () => baja({ buf:new TextEncoder().encode(JSON.stringify(DB,null,1)),
  nombre:"comision_lineas_copia_"+new Date().toISOString().slice(0,10)+".json", tipo:"application/json" });
$("#btnImportJson").onclick = () => $("#fileJson").click();
$("#fileJson").onchange = e => {
  const f = e.target.files[0]; if(!f) return;
  f.text().then(t => {
    try{
      const d = JSON.parse(t);
      if(!d.conductores) throw 0;
      confirmar("Restaurar esta copia?", "Sustituye todo lo que tienes ahora en este dispositivo.",
        ()=>{ DB = d; guardar(); pinta(); toast("Copia restaurada"); });
    }catch(err){ toast("Ese fichero no es una copia válida"); }
    e.target.value = "";
  });
};
$("#fileXls").onchange = e => {
  const f = e.target.files[0]; if(!f) return;
  f.arrayBuffer().then(b => {
    let n; try{ n = leeExcel(b); }
    catch(err){ console.error(err); toast("No he podido leer ese Excel"); e.target.value=""; return; }
    if(!n.conductores.length && !n.convs.length){
      abrirDlg("No reconozco ese Excel",
        '<p>No he encontrado las hojas que espero. Hojas que trae el fichero:</p><p class="note">'+
        esc(n.hojas.join(", "))+'</p><p>Necesito al menos una hoja <b>Datos</b> con una fila de cabecera '+
        'que tenga MATRÍCULA y NOMBRE.</p>', [{txt:"Vale"}]);
    } else pideConfirmarImport(n);
    e.target.value = "";
  });
};
$("#btnBorrar").onclick = () => confirmar("Borrar todos los datos?",
  "Se van el padrón, las bajas largas y las convocatorias de este dispositivo. Antes, hazte una copia.",
  ()=>{ DB = { v:1, conductores:[], bajas:[], convs:[], seq:1 }; guardar(); convAbierta=null; ir("inicio");
        toast("Todo borrado"); });

try{ const t = localStorage.getItem(KEY+"_tema"); if(t) document.documentElement.setAttribute("data-theme", t); }catch(e){}
cargar();
const _sub=document.querySelector(".brand small");
if(_sub) _sub.textContent += "  ·  " + VERSION;
if(typeof cargarCfg==="function"){ cargarCfg(); if(listo()) marcaSync("…","p-mute"); }
ir("inicio");
if(typeof sincroniza==="function" && listo()) setTimeout(()=>sincroniza(false), 900);
if("serviceWorker" in navigator) addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
