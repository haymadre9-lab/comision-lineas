/* ══════════════════════════════════════════════════════════════
   Sincronización entre aparatos.
   Lo que sube al servidor va cifrado con la contraseña del usuario:
   el servidor guarda un bloque que no puede leer. Ni siquiera sabe
   qué fila mirar, porque el identificador también sale de la contraseña.
   ══════════════════════════════════════════════════════════════ */
const SKEY = "emb_sync_cfg_v1";
let CFG = { url:"", key:"", pass:"", auto:true };
let CLAVE = null;              // clave AES derivada, solo en memoria
let FILA  = "";                // identificador de la fila, derivado también
let sincronizando = false;

function cargarCfg(){
  try{ const t = localStorage.getItem(SKEY); if(t) CFG = Object.assign(CFG, JSON.parse(t)); }catch(e){}
  DB.rev  = DB.rev  || 0;      // nuestra versión
  DB.base = DB.base || 0;      // versión del servidor la última vez que cuadramos
}
function guardarCfg(){ try{ localStorage.setItem(SKEY, JSON.stringify(CFG)); }catch(e){} }
const listo = () => S(CFG.url) && S(CFG.key) && S(CFG.pass);

/* ── criptografía ── */
const bytes = t => new TextEncoder().encode(t);
const b64   = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const deB64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
const hex   = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");

async function prepararClave(){
  const sal = bytes("comision-lineas-emb-v1");
  const base = await crypto.subtle.importKey("raw", bytes(CFG.pass), "PBKDF2", false, ["deriveKey","deriveBits"]);
  CLAVE = await crypto.subtle.deriveKey(
    { name:"PBKDF2", salt:sal, iterations:200000, hash:"SHA-256" },
    base, { name:"AES-GCM", length:256 }, false, ["encrypt","decrypt"]);
  FILA = hex(await crypto.subtle.digest("SHA-256", bytes(CFG.pass + "|fila-emb"))).slice(0,32);
}
async function cifrar(texto){
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name:"AES-GCM", iv }, CLAVE, bytes(texto));
  return b64(iv) + "." + b64(c);
}
async function descifrar(paq){
  const [a,b] = String(paq).split(".");
  const c = await crypto.subtle.decrypt({ name:"AES-GCM", iv:deB64(a) }, CLAVE, deB64(b));
  return new TextDecoder().decode(c);
}

/* ── llamadas a Supabase ── */
async function api(ruta, opts={}){
  /* Las claves nuevas de Supabase (sb_publishable_…) no son JWT y no valen
     en el header Authorization: van solo en apikey. Las antiguas (eyJ…) sí. */
  const cab = { apikey:CFG.key, "Content-Type":"application/json" };
  if(/^eyJ/.test(CFG.key)) cab.Authorization = "Bearer " + CFG.key;
  const r = await fetch(CFG.url.replace(/\/+$/,"") + "/rest/v1/" + ruta, {
    ...opts, headers: { ...cab, ...(opts.headers||{}) }
  });
  if(!r.ok) throw new Error("El servidor ha respondido " + r.status + ": " + (await r.text()).slice(0,180));
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function bajarRemoto(){
  const f = await api("comision_sync?id=eq."+FILA+"&select=blob,rev,aparato,updated_at");
  if(!f || !f.length) return null;
  let d;
  try{ d = JSON.parse(await descifrar(f[0].blob)); }
  catch(err){ const e = new Error("contraseña"); e.clave = true; throw e; }
  return { datos:d, rev:f[0].rev, aparato:f[0].aparato, cuando:f[0].updated_at };
}
async function subir(rev){
  const copia = { ...DB }; delete copia.base;
  const cuerpo = { id:FILA, blob: await cifrar(JSON.stringify(copia)), rev,
                   aparato: nombreAparato(), updated_at: new Date().toISOString() };
  await api("comision_sync", { method:"POST", body:JSON.stringify(cuerpo),
    headers:{ Prefer:"resolution=merge-duplicates" } });
}
function nombreAparato(){
  let n = ""; try{ n = localStorage.getItem(SKEY+"_nombre") || ""; }catch(e){}
  if(!n){ n = /Android|iPhone|iPad/i.test(navigator.userAgent) ? "móvil" : "ordenador";
          try{ localStorage.setItem(SKEY+"_nombre", n); }catch(e){} }
  return n;
}

/* ── sincronizar ── */
async function sincroniza(manual){
  if(!listo() || sincronizando) return;
  sincronizando = true; marcaSync("sincronizando…", "p-info");
  try{
    if(!CLAVE) await prepararClave();
    const rem = await bajarRemoto();

    if(!rem){
      /* No hay nada guardado con esta contraseña. Si este aparato está vacío,
         casi seguro que la contraseña no es la misma que en el otro: subir ahora
         crearía un segundo juego de datos sin que se note. */
      if(!DB.conductores.length){
        marcaSync("sin datos", "p-warn");
        abrirDlg("No hay nada guardado con esa contraseña",
          '<p>Este aparato está vacío y en el servidor no hay nada a tu nombre.</p>'+
          '<p><b>Lo más probable es que la contraseña no sea exactamente la misma</b> que pusiste '+
          'en el otro aparato. Tiene que coincidir letra por letra, mayúsculas incluidas.</p>'+
          '<p class="note">Si de verdad es la primera vez que usas la sincronización, carga antes '+
          'tu Excel y vuelve a darle a «Sincronizar ahora».</p>',
          [{txt:"Vale"}]);
        return;
      }
      DB.rev = (DB.rev||0) + 1; await subir(DB.rev); DB.base = DB.rev;
      guardarBruto(); marcaSync("al día", "p-ok");
      abrirDlg("Primera subida con esta contraseña",
        '<p>He subido los '+DB.conductores.length+' conductores de este aparato. En el servidor '+
        'no había nada guardado con esta contraseña.</p>'+
        '<p>Si esperabas encontrar lo del otro aparato, <b>la contraseña no coincide</b>: '+
        'corrígela aquí y vuelve a sincronizar.</p>', [{txt:"Entendido"}]);
      return;
    }
    const cambiamosNosotros = (DB.rev||0) > (DB.base||0);
    const cambiaronAllí     = rem.rev > (DB.base||0);

    if(cambiaronAllí && !cambiamosNosotros){    // traer
      const r = DB.rev;
      DB = Object.assign(rem.datos, { rev:rem.rev, base:rem.rev });
      guardarBruto(); pinta(); marcaSync("al día", "p-ok");
      toast("Traído lo del " + (rem.aparato||"otro aparato"));
    } else if(cambiamosNosotros && !cambiaronAllí){   // subir
      await subir(DB.rev); DB.base = DB.rev; guardarBruto(); marcaSync("al día", "p-ok");
      if(manual) toast("Subido");
    } else if(cambiamosNosotros && cambiaronAllí){    // los dos: decide el usuario
      marcaSync("hay dos versiones", "p-warn");
      conflicto(rem);
    } else {
      marcaSync("al día", "p-ok");
      if(manual) toast("No había nada que sincronizar");
    }
  }catch(e){
    console.error(e);
    if(e.clave){
      marcaSync("contraseña mal", "p-bad");
      abrirDlg("La contraseña no abre lo que hay guardado",
        '<p>He encontrado tus datos en el servidor, pero no puedo descifrarlos con esa contraseña.</p>'+
        '<p>Corrígela aquí mismo y dale otra vez a «Guardar y probar». '+
        'Nada de este aparato se ha tocado.</p>', [{txt:"Vale"}]);
      return;
    }
    marcaSync("no conecta", "p-bad");
    if(manual) abrirDlg("No he podido sincronizar",
      '<p>'+esc(e.message)+'</p><p class="note">Si pone 404, falta crear la tabla. Si pone 401 o 403, '+
      'la clave no vale o la tabla no deja escribir. Si no dice nada, mira la conexión.</p>', [{txt:"Vale"}]);
  }finally{ sincronizando = false; }
}

function conflicto(rem){
  const mío = DB.conductores.length, suyo = (rem.datos.conductores||[]).length;
  const míosC = DB.convs.length,     suyosC = (rem.datos.convs||[]).length;
  abrirDlg("Has cambiado cosas en los dos sitios",
    '<p>Este aparato y el otro han cambiado desde la última vez que cuadraron. '+
    'No las mezclo por mi cuenta: elige con cuál te quedas.</p>'+
    '<div class="tiles" style="margin-top:12px">'+
    '<div class="tile"><b>Lo de aquí</b><span>'+mío+' conductores · '+míosC+' convocatorias<br>'+
      'cambios sin subir</span></div>'+
    '<div class="tile"><b>Lo del '+esc(rem.aparato||"otro aparato")+'</b><span>'+suyo+' conductores · '+
      suyosC+' convocatorias<br>'+esc(new Date(rem.cuando).toLocaleString("es-ES"))+'</span></div></div>'+
    '<p class="note" style="margin-top:12px">Antes de decidir puedes bajarte una copia de seguridad '+
    'desde «Excel y copias».</p>',
    [{txt:"Ahora no"},
     {txt:"Traer lo del otro", fn:()=>{
        DB = Object.assign(rem.datos, { rev:rem.rev, base:rem.rev });
        guardarBruto(); pinta(); marcaSync("al día","p-ok"); toast("Traído");
     }},
     {txt:"Quedarme con lo de aquí", clase:"", fn:async()=>{
        DB.rev = rem.rev + 1; await subir(DB.rev); DB.base = DB.rev;
        guardarBruto(); marcaSync("al día","p-ok"); toast("Subido lo de este aparato");
     }}]);
}

/* cada cambio local sube el contador y, si procede, dispara la subida */
let temporiz = null;
function tocado(){
  DB.rev = (DB.rev||0) + 1; guardarBruto();
  if(!listo() || !CFG.auto) return;
  marcaSync("sin guardar fuera", "p-warn");
  clearTimeout(temporiz); temporiz = setTimeout(()=>sincroniza(false), 2500);
}
function marcaSync(txt, cls){
  const e = $("#syncEstado"); if(!e) return;
  e.textContent = txt; e.className = "pill " + cls; e.hidden = !listo();
}

/* ── pantalla ── */
function pintaSync(){
  $("#syUrl").value = CFG.url; $("#syKey").value = CFG.key;
  $("#syPass").value = CFG.pass; $("#syAuto").checked = CFG.auto !== false;
  $("#syNombre").value = nombreAparato();
  $("#sySql").textContent = SQL;
  $("#syAviso").hidden = listo();
}
const SQL = `create table if not exists comision_sync (
  id          text primary key,
  blob        text not null,
  rev         bigint not null default 0,
  aparato     text,
  updated_at  timestamptz not null default now()
);
alter table comision_sync enable row level security;
create policy "acceso con clave anonima" on comision_sync
  for all using (true) with check (true);`;

/* ── botones ── */
addEventListener("DOMContentLoaded", enganchaSync);
if(document.readyState !== "loading") enganchaSync();
function enganchaSync(){
  const b = $("#btnSyncGuardar"); if(!b || b.dataset.listo) return; b.dataset.listo = "1";
  b.onclick = async () => {
    CFG = { url:v("syUrl").replace(/\/+$/,""), key:v("syKey"), pass:$("#syPass").value,
            auto:$("#syAuto").checked };
    try{ localStorage.setItem(SKEY+"_nombre", v("syNombre") || nombreAparato()); }catch(e){}
    if(!listo()){ toast("Faltan la dirección, la clave o la contraseña"); return; }
    guardarCfg(); CLAVE = null; $("#syAviso").hidden = true;
    await sincroniza(true);
  };
  $("#btnSyncAhora").onclick = () => listo() ? sincroniza(true) : toast("Primero guarda los datos del servidor");
  $("#btnSyncOlvida").onclick = () => confirmar("Olvidar la sincronización aquí?",
    "Este aparato deja de subir y bajar. Lo que ya está en el servidor no se toca, y los datos de aquí tampoco.",
    () => { CFG = { url:"", key:"", pass:"", auto:true }; CLAVE = null; guardarCfg();
            pintaSync(); marcaSync("", "p-mute"); toast("Olvidado"); });
  $("#btnCopiaSql").onclick = () => {
    navigator.clipboard.writeText(SQL).then(()=>toast("Copiado"))
      .catch(()=>{ const r = document.createRange(); r.selectNode($("#sySql"));
        getSelection().removeAllRanges(); getSelection().addRange(r); toast("Seleccionado: cópialo"); });
  };
}
