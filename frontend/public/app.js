'use strict';

/* =====================================================================
   RutaMaya · Frontend (JavaScript sin frameworks)
   Consume los endpoints de /api y muestra respuestas y bloqueos de triggers.
   ===================================================================== */

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function parseTs(s) {
  const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? { y: +m[1], mo: +m[2], d: +m[3], h: m[4], mi: m[5], ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) } : null;
}
const fmtHora = (s) => { const t = parseTs(s); return t ? `${t.h}:${t.mi}` : '—'; };
const fmtFecha = (s) => { const t = parseTs(s); return t ? `${t.d} ${MESES[t.mo - 1]} ${t.y}` : '—'; };
const fmtFH = (s) => { const t = parseTs(s); return t ? `${t.d} ${MESES[t.mo - 1]} · ${t.h}:${t.mi}` : '—'; };
const toLocalInput = (s) => (s ? String(s).slice(0, 16).replace(' ', 'T') : '');
function duracion(a, b) {
  const x = parseTs(a), y = parseTs(b);
  if (!x || !y) return '';
  const min = Math.round((y.ms - x.ms) / 60000);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}
/** " +22 min" en rojo, " −5 min" en verde o " a tiempo" según real vs. programado. */
function desfase(prog, real) {
  const p = parseTs(prog), r = parseTs(real);
  if (!p || !r) return '';
  const m = Math.round((r.ms - p.ms) / 60000);
  if (m === 0) return ' <span class="early sm">a tiempo</span>';
  return m > 0 ? ` <span class="late sm">+${m} min</span>` : ` <span class="early sm">−${-m} min</span>`;
}
/** Celda del itinerario: hora programada y, debajo, la real con su desfase. */
function celdaHora(prog, real) {
  if (!prog) return '<span class="muted">—</span>';
  return `${fmtFH(prog)}<div class="sm">${real ? `Real ${fmtHora(real)}${desfase(prog, real)}` : '<span class="muted">real: pendiente</span>'}</div>`;
}
/** Primer evento real pendiente, respetando la secuencia salida → llegada → salida … */
function siguienteEvento(itinerario) {
  const ultima = itinerario[itinerario.length - 1]?.orden;
  for (const i of itinerario) {
    if (i.orden > 1 && !i.hora_llegada_real) return { orden: i.orden, evento: 'LLEGADA', ciudad: i.ciudad, prog: i.hora_llegada_prog };
    if (i.orden < ultima && !i.hora_salida_real) return { orden: i.orden, evento: 'SALIDA', ciudad: i.ciudad, prog: i.hora_salida_prog };
  }
  return null;
}
const badge = (estado) => `<span class="badge ${esc(estado)}">${esc(String(estado || '').replace(/_/g, ' '))}</span>`;
const svcPill = (nombre) => `<span class="pill svc-${esc(String(nombre).split(' ')[0])}">${esc(nombre)}</span>`;
const formData = (form) => Object.fromEntries(new FormData(form).entries());

// ---------------------------------------------------------------------
// Estado global
// ---------------------------------------------------------------------
const S = {
  cat: null,
  compra: null,          // corrida elegida + tramo + asientos + selección
  boleto: null,          // boleto abierto en "Mis boletos"
  cambio: null,          // estado del formulario de cambio de asiento
  corridaId: null,       // corrida abierta en "Operación"
  equipajeId: null,
  logCount: 0,
};

// ---------------------------------------------------------------------
// Cliente de la API + registro de respuestas
// ---------------------------------------------------------------------
async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let status = 0;
  let data = null;
  try {
    const r = await fetch(`/api${path}`, opts);
    status = r.status;
    data = await r.json().catch(() => null);
  } catch {
    data = { ok: false, origen: 'red', error: 'No se pudo conectar con la API.' };
  }
  const ok = status >= 200 && status < 300;
  if (method !== 'GET' || !ok) logResp(method, path, status, data, body);
  return { ok, status, data };
}

function logResp(method, path, status, data, body) {
  S.logCount += 1;
  $('#logCount').textContent = S.logCount;
  const ok = status >= 200 && status < 300;
  const esTrigger = data && data.origen === 'trigger';
  const el = document.createElement('div');
  el.className = `log ${ok ? '' : 'err'} ${esTrigger ? 'trigger' : ''}`;
  const tag = esTrigger
    ? '<span class="tag">BLOQUEADO POR TRIGGER</span>'
    : ok && data && data.trigger ? `<span class="tag ok">${esc(data.trigger)}</span>` : '';
  el.innerHTML = `
    <div class="log-top"><span class="method ${esc(method)}">${esc(method)}</span>${tag}<span class="code">${status || 'ERR'}</span></div>
    <div class="path">/api${esc(path)}</div>
    <div class="msg">${esc((data && (data.mensaje || data.error)) || (ok ? 'OK' : 'Error'))}</div>
    <details><summary>Ver JSON</summary>${body !== undefined ? `<pre>// petición\n${esc(JSON.stringify(body, null, 2))}</pre>` : ''}<pre>${esc(JSON.stringify(data, null, 2))}</pre></details>`;
  $('#logList').prepend(el);
}

function toast(tipo, titulo, msg) {
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.innerHTML = `<div><b>${esc(titulo)}</b>${esc(msg)}</div>`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), tipo === 'err' ? 7000 : 4500);
}

/** Muestra el resultado de una operación de escritura como toast. */
function notificar(res, exitoTitulo = 'Listo') {
  if (res.ok) toast('ok', exitoTitulo, res.data?.mensaje || 'Operación realizada.');
  else {
    const titulo = res.data?.origen === 'trigger' ? 'Bloqueado por trigger' : `Error ${res.status || ''}`;
    toast('err', titulo, res.data?.error || 'Ocurrió un error.');
  }
  return res.ok;
}

function confirmar(titulo, html, textoBoton = 'Confirmar', peligro = false) {
  return new Promise((resolve) => {
    const dlg = $('#modal');
    $('#modalBody').innerHTML = `<h3>${esc(titulo)}</h3><div>${html}</div>
      <div class="modal-actions"><button class="btn ghost" data-r="0">Volver</button>
      <button class="btn ${peligro ? 'danger' : 'primary'}" data-r="1">${esc(textoBoton)}</button></div>`;
    $$('[data-r]', dlg).forEach((b) => b.addEventListener('click', () => { dlg.close(); resolve(b.dataset.r === '1'); }));
    dlg.showModal();
  });
}

/** Diálogo con un campo de fecha y hora; resuelve el valor o null si se cancela. */
function pedirHora(titulo, texto, valorDefault) {
  return new Promise((resolve) => {
    const dlg = $('#modal');
    $('#modalBody').innerHTML = `<h3>${esc(titulo)}</h3><p class="muted sm">${esc(texto)}</p>
      <form class="form" id="formPedirHora"><input type="datetime-local" name="hora" required value="${toLocalInput(valorDefault)}">
      <div class="modal-actions"><button type="button" class="btn ghost" data-r="0">Volver</button><button class="btn primary">Registrar</button></div></form>`;
    let valor = null;
    $('[data-r="0"]', dlg).addEventListener('click', () => dlg.close());
    $('#formPedirHora').addEventListener('submit', (e) => { e.preventDefault(); valor = formData(e.target).hora; dlg.close(); });
    dlg.addEventListener('close', () => resolve(valor), { once: true });
    dlg.showModal();
  });
}

function mostrarModal(html) {
  const dlg = $('#modal');
  $('#modalBody').innerHTML = `${html}<div class="modal-actions"><button class="btn primary" data-close>Entendido</button></div>`;
  $('[data-close]', dlg).addEventListener('click', () => dlg.close());
  dlg.showModal();
}

// ---------------------------------------------------------------------
// Catálogos
// ---------------------------------------------------------------------
const ruta = (id) => S.cat.rutas.find((r) => r.id_ruta === id);
const rutaPorCodigo = (c) => S.cat.rutas.find((r) => r.codigo === c);
const nombreEscala = (r, orden) => r?.escalas.find((e) => e.orden === orden)?.ciudad || `Escala ${orden}`;

async function cargarCatalogos() {
  const res = await api('GET', '/catalogos');
  if (!res.ok) { toast('err', 'Sin conexión', 'No se pudieron cargar los catálogos.'); return; }
  S.cat = res.data;

  // Comprar: orígenes = terminales que aparecen antes del final en alguna ruta
  const origenes = new Map();
  S.cat.rutas.forEach((r) => {
    const max = Math.max(...r.escalas.map((e) => e.orden));
    r.escalas.filter((e) => e.orden < max).forEach((e) => origenes.set(e.id_terminal, e.ciudad));
  });
  $('#selOrigen').innerHTML = [...origenes].sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, c]) => `<option value="${id}">${esc(c)}</option>`).join('');
  $('#selOrigen').value = S.cat.terminales.find((t) => t.ciudad === 'Mérida')?.id_terminal || $('#selOrigen').value;
  llenarDestinos();

  $('#selDescuento').innerHTML = S.cat.descuentos.map((d) =>
    `<option value="${esc(d.codigo)}" data-pct="${d.porcentaje}">${esc(d.nombre)}${d.porcentaje > 0 ? ` (−${d.porcentaje}%)` : ''}</option>`).join('');

  // Operación
  $('#selRutaNueva').innerHTML = S.cat.rutas.map((r) => `<option value="${r.id_ruta}">${esc(r.codigo)} · ${esc(r.nombre)}</option>`).join('');
  $('#selServicioNuevo').innerHTML = S.cat.tipos_servicio.map((t) => `<option value="${t.id_tipo_servicio}">${esc(t.nombre)}</option>`).join('');
  llenarBusesNuevo();
  previewRuta();
  const manana = new Date(Date.now() + 86400000);
  $('#inpSalidaNueva').value = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}T08:00`;
}

function llenarDestinos() {
  const o = Number($('#selOrigen').value);
  const destinos = new Map();
  S.cat.rutas.forEach((r) => {
    const eo = r.escalas.find((e) => e.id_terminal === o);
    if (eo) r.escalas.filter((e) => e.orden > eo.orden).forEach((e) => destinos.set(e.id_terminal, e.ciudad));
  });
  const prev = Number($('#selDestino').value);
  $('#selDestino').innerHTML = [...destinos].map(([id, c]) => `<option value="${id}">${esc(c)}</option>`).join('');
  if (destinos.has(prev)) $('#selDestino').value = prev;
}

function llenarBusesNuevo() {
  const ts = Number($('#selServicioNuevo').value);
  $('#selBusNuevo').innerHTML = S.cat.autobuses.filter((b) => b.id_tipo_servicio === ts).map((b) =>
    `<option value="${b.id_autobus}">${esc(b.numero_economico)} · ${esc(b.marca)} ${esc(b.modelo)} · ${b.capacidad} asientos${b.estado_mantenimiento !== 'OPERATIVO' ? ` (${esc(b.estado_mantenimiento)})` : ''}</option>`).join('');
}

function previewRuta() {
  const r = ruta(Number($('#selRutaNueva').value));
  if (!r) return;
  const last = r.escalas[r.escalas.length - 1];
  $('#rutaPreview').innerHTML = `<ul class="stops">${r.escalas.map((e) =>
    `<li class="in ${e.orden < last.orden ? 'seg' : ''}">${esc(e.ciudad)}<small>${e.distancia_km_acumulada} km · +${Math.floor(e.minutos_desde_origen / 60)}h${String(e.minutos_desde_origen % 60).padStart(2, '0')}</small></li>`).join('')}</ul>`;
}

// ---------------------------------------------------------------------
// Navegación por pestañas
// ---------------------------------------------------------------------
function irA(tab) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  if (tab === 'operacion') cargarCorridas();
  if (tab === 'equipaje') cargarEquipaje();
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------------
// Mapa de asientos (componente reutilizable)
// ---------------------------------------------------------------------
/**
 * @param asientos lista de {numero, fila, ocupado, tramos_vendidos}
 * @param opts { seleccion, actual, forzar, onPick, nombreTramo }
 */
function renderSeatMap(cont, asientos, opts) {
  const porFila = asientos.filter((a) => a.fila === 1).length || 4;
  const filas = {};
  asientos.forEach((a) => { (filas[a.fila] ||= []).push(a); });
  const filaHtml = (lista) => {
    const izq = 2;
    return lista.map((a, i) => {
      const esActual = opts.actual === a.numero;
      const ocupado = a.ocupado && !esActual;
      const parcial = !a.ocupado && a.tramos_vendidos.length > 0;
      const cls = ['seat', ocupado ? 'ocupado' : '', parcial ? 'parcial' : '', opts.seleccion === a.numero ? 'sel' : '',
        esActual ? 'actual' : '', ocupado && opts.forzar ? 'forzable' : ''].join(' ');
      const vendidos = a.tramos_vendidos.map((t) => `${opts.nombreTramo(t.origen)}→${opts.nombreTramo(t.destino)}`).join(', ');
      const title = `Asiento ${a.numero} · ${a.ubicacion.toLowerCase()}${vendidos ? ` · vendido: ${vendidos}` : ' · libre en toda la ruta'}${esActual ? ' · (tu asiento actual)' : ''}`;
      const seat = `<button type="button" class="${cls}" data-n="${a.numero}" title="${esc(title)}" ${ocupado && !opts.forzar ? 'disabled' : ''}>${a.numero}</button>`;
      return i === izq - 1 ? `${seat}<span class="aisle"></span>` : seat;
    }).join('');
  };
  cont.innerHTML = `<div class="seatmap-wrap"><div class="bus">
      <div class="bus-front"><span class="wheel" title="Conductor"></span><span>FRENTE · ${porFila === 3 ? '2+1' : '2+2'}</span></div>
      ${Object.keys(filas).sort((a, b) => a - b).map((f) => `<div class="seat-row">${filaHtml(filas[f])}</div>`).join('')}
    </div></div>`;
  $$('.seat', cont).forEach((b) => b.addEventListener('click', () => opts.onPick(Number(b.dataset.n))));
}

// ---------------------------------------------------------------------
// 1) COMPRAR BOLETOS
// ---------------------------------------------------------------------
function pasoCompra(n) {
  [1, 2, 3].forEach((i) => {
    $(`#buyStep${i}`).hidden = i !== n;
    const st = $(`.step[data-step="${i}"]`);
    st.classList.toggle('active', i === n);
    st.classList.toggle('done', i < n);
  });
}

async function buscarCorridas(e) {
  e?.preventDefault();
  const o = $('#selOrigen').value, d = $('#selDestino').value, f = $('#inpFecha').value;
  if (!o || !d) return;
  pasoCompra(1);
  const cont = $('#resultados');
  cont.innerHTML = '<div class="empty">Buscando corridas…</div>';
  const res = await api('GET', `/corridas/buscar?origen=${o}&destino=${d}${f ? `&fecha=${f}` : ''}`);
  if (!res.ok) { cont.innerHTML = `<div class="empty">${esc(res.data?.error)}</div>`; return; }
  if (!res.data.length) {
    cont.innerHTML = `<div class="empty">No hay corridas programadas para ese tramo${f ? ' en esa fecha' : ''}.<br>
      <span class="sm">Prográmalas en la pestaña <a href="#" data-go="operacion">Operación</a>.</span></div>`;
    $('[data-go]', cont)?.addEventListener('click', (ev) => { ev.preventDefault(); irA('operacion'); });
    return;
  }
  cont.innerHTML = res.data.map((c, i) => `
    <div class="trip">
      <div class="times">
        <div class="t">${fmtHora(c.salida_origen)}<small>${esc(nombreEscala(rutaPorCodigo(c.ruta_codigo), c.orden_origen))} · ${fmtFecha(c.salida_origen)}</small></div>
        <div class="line"><span class="dur">${duracion(c.salida_origen, c.llegada_destino)}</span></div>
        <div class="t">${fmtHora(c.llegada_destino)}<small>${esc(nombreEscala(rutaPorCodigo(c.ruta_codigo), c.orden_destino))} · ${fmtFecha(c.llegada_destino)}</small></div>
      </div>
      <div>${svcPill(c.tipo_servicio)}<div class="sm muted" style="margin-top:.3rem">Corrida #${c.id_corrida} · ${esc(c.ruta_codigo)}<br>Unidad ${esc(c.numero_economico)}</div></div>
      <div><b>${c.asientos_disponibles}</b> <span class="muted sm">de ${c.capacidad} asientos libres en tu tramo</span></div>
      <div style="text-align:right"><div class="price">${money(c.precio)}</div>
        <button class="btn primary" data-i="${i}" ${c.asientos_disponibles < 1 ? 'disabled' : ''}>${c.asientos_disponibles < 1 ? 'Agotado' : 'Elegir'}</button></div>
    </div>`).join('');
  $$('button[data-i]', cont).forEach((b) => b.addEventListener('click', () => elegirCorrida(res.data[Number(b.dataset.i)])));
}

async function elegirCorrida(c) {
  S.compra = { ...c, ruta: rutaPorCodigo(c.ruta_codigo), seleccion: null, asientos: [] };
  pasoCompra(2);
  $('#formPasajero').reset();
  await refrescarAsientosCompra();
}

async function refrescarAsientosCompra() {
  const c = S.compra;
  const res = await api('GET', `/corridas/${c.id_corrida}/asientos?origen=${c.orden_origen}&destino=${c.orden_destino}`);
  if (!res.ok) return;
  c.asientos = res.data.asientos;
  c.precio = res.data.precio;
  if (c.seleccion && !$('#chkModoPrueba').checked && c.asientos.find((a) => a.numero === c.seleccion)?.ocupado) c.seleccion = null;
  pintarCompra();
}

function pintarCompra() {
  const c = S.compra;
  renderSeatMap($('#seatMapCompra'), c.asientos, {
    seleccion: c.seleccion,
    forzar: $('#chkModoPrueba').checked,
    nombreTramo: (o) => nombreEscala(c.ruta, o),
    onPick: (n) => { c.seleccion = c.seleccion === n ? null : n; pintarCompra(); },
  });
  const r = c.ruta;
  $('#resumenViaje').innerHTML = `
    <ul class="stops">${r.escalas.map((e) => {
      const dentro = e.orden >= c.orden_origen && e.orden <= c.orden_destino;
      return `<li class="${dentro ? 'in' : ''} ${dentro && e.orden < c.orden_destino ? 'seg' : ''}">${esc(e.ciudad)}${
        e.orden === c.orden_origen ? `<small>sale ${fmtFH(c.salida_origen)}</small>` : ''}${
        e.orden === c.orden_destino ? `<small>llega ${fmtFH(c.llegada_destino)}</small>` : ''}</li>`;
    }).join('')}</ul>
    <dl class="kv">
      <dt>Corrida</dt><dd>#${c.id_corrida} · ${esc(c.ruta_codigo)}</dd>
      <dt>Servicio</dt><dd>${esc(c.tipo_servicio)} · unidad ${esc(c.numero_economico)}</dd>
      <dt>Tramo</dt><dd>Escala ${c.orden_origen} → ${c.orden_destino}</dd>
      <dt>Asiento</dt><dd>${c.seleccion ? `<b>${c.seleccion}</b>` : '<span class="muted">sin seleccionar</span>'}</dd>
    </dl><br>`;
  actualizarTotal();
}

function actualizarTotal() {
  const c = S.compra;
  if (!c) return;
  const pct = Number($('#selDescuento').selectedOptions[0]?.dataset.pct || 0);
  const desc = Math.round(c.precio * pct) / 100;
  $('#totalCompra').innerHTML = `<div><div class="sm muted">Tarifa ${money(c.precio)}${pct ? ` · descuento −${money(desc)}` : ''}</div>Total a pagar</div><div class="big">${money(c.precio - desc)}</div>`;
  const btn = $('#btnComprar');
  btn.disabled = !c.seleccion;
  btn.textContent = c.seleccion ? `Comprar asiento ${c.seleccion}` : 'Selecciona un asiento';
}

async function comprar(e) {
  e.preventDefault();
  const c = S.compra;
  if (!c?.seleccion) return;
  const f = formData(e.target);
  const btn = $('#btnComprar');
  btn.disabled = true;
  const res = await api('POST', '/boletos', {
    id_corrida: c.id_corrida,
    numero_asiento: c.seleccion,
    orden_origen: c.orden_origen,
    orden_destino: c.orden_destino,
    pasajero: { nombre: f.nombre, apellidos: f.apellidos, email: f.email, telefono: f.telefono },
    codigo_descuento: f.codigo_descuento,
    metodo_pago: f.metodo_pago,
  });
  btn.disabled = false;
  if (!notificar(res, 'Boleto vendido')) { await refrescarAsientosCompra(); return; }
  pasoCompra(3);
  pintarBoletoComprado(res.data.boleto);
}

function ticketHtml(b) {
  return `
    <div class="ticket">
      <div class="main">
        <div class="card-h"><span class="muted sm">BOLETO DE PASAJERO · RutaMaya</span>${badge(b.estado)}</div>
        <div class="route">
          <div class="city">${esc(b.origen.replace('Terminal ', ''))}<small>${fmtFH(b.salida_origen)}</small></div>
          <div class="arrow"></div>
          <div class="city">${esc(b.destino.replace('Terminal ', ''))}<small>${fmtFH(b.llegada_destino)}</small></div>
        </div>
        <dl class="kv">
          <dt>Pasajero</dt><dd>${esc(b.nombre)} ${esc(b.apellidos)}</dd>
          <dt>Ruta</dt><dd>${esc(b.ruta_nombre)}</dd>
          <dt>Servicio</dt><dd>${esc(b.tipo_servicio)} · corrida #${b.id_corrida} · unidad ${esc(b.numero_economico)}</dd>
          <dt>Tramo</dt><dd>Escala ${b.orden_escala_origen} → ${b.orden_escala_destino}</dd>
          <dt>Tarifa</dt><dd>${money(b.precio_base)}${b.monto_descuento > 0 ? ` − ${money(b.monto_descuento)} (${esc(b.descuento)})` : ''} = <b>${money(b.precio_final)}</b></dd>
        </dl>
      </div>
      <div class="stub">
        <div><div class="sm" style="opacity:.75">FOLIO</div><div class="folio">${esc(b.folio)}</div></div>
        <div><div class="sm" style="opacity:.75">ASIENTO</div><div class="seatbig">${b.asiento}</div><div class="sm">${esc(String(b.ubicacion).toLowerCase())}</div></div>
      </div>
    </div>`;
}

function pintarBoletoComprado(b) {
  $('#ticketComprado').innerHTML = `
    <div class="ok-banner">✓ Compra realizada. Guarda tu folio ${esc(b.folio)} para consultar o modificar tu viaje.</div>
    ${ticketHtml(b)}
    <div class="card" style="max-width:860px;margin:1rem auto 0">
      <div class="card-h"><h3>Documentar equipaje en bodega <span class="ep">POST /api/boletos/${b.id_boleto}/equipaje</span></h3></div>
      ${formEquipajeHtml()}
      <div id="piezasCompra"></div>
    </div>
    <div class="actions" style="max-width:860px;margin:1rem auto;justify-content:flex-end">
      <button class="btn ghost" id="btnVerMisBoletos">Ver en Mis boletos</button>
      <button class="btn primary" id="btnNuevaCompra">Comprar otro boleto</button>
    </div>`;
  conectarFormEquipaje($('#ticketComprado'), b.id_boleto, (pieza) => {
    $('#piezasCompra').insertAdjacentHTML('beforeend',
      `<div class="subform">🧳 <b>${esc(pieza.codigo_talon)}</b> · ${esc(pieza.descripcion)} · ${pieza.peso_kg} kg ${badge(pieza.estado)}</div>`);
  });
  $('#btnVerMisBoletos').addEventListener('click', () => { irA('misboletos'); $('#inpFolio').value = b.folio; abrirBoleto(b.folio); });
  $('#btnNuevaCompra').addEventListener('click', () => { pasoCompra(1); buscarCorridas(); });
}

function formEquipajeHtml() {
  return `<form class="form fEquipaje">
      <div class="row-3" style="grid-template-columns:2fr 1fr auto;align-items:end">
        <label>Descripción de la pieza<input name="descripcion" required maxlength="200" placeholder="Maleta rígida azul"></label>
        <label>Peso (kg)<input name="peso_kg" type="number" step="0.1" min="0.1" max="50" required value="15"></label>
        <button class="btn accent">Documentar</button>
      </div>
    </form>`;
}

function conectarFormEquipaje(scope, idBoleto, onOk) {
  $('.fEquipaje', scope).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const res = await api('POST', `/boletos/${idBoleto}/equipaje`, { descripcion: f.descripcion, peso_kg: Number(f.peso_kg) });
    if (notificar(res, 'Equipaje documentado')) { e.target.reset(); onOk(res.data.equipaje); }
  });
}

// ---------------------------------------------------------------------
// 2) MIS BOLETOS
// ---------------------------------------------------------------------
async function abrirBoleto(ref) {
  const cont = $('#detalleBoleto');
  const res = await api('GET', `/boletos/${encodeURIComponent(ref)}`);
  if (!res.ok) { cont.innerHTML = `<div class="empty">${esc(res.data?.error || 'No encontrado')}</div>`; return; }
  S.boleto = res.data;
  const b = S.boleto;
  const activo = ['EMITIDO', 'CONFIRMADO'].includes(b.estado) && b.estado_corrida === 'PROGRAMADA';
  const r = ruta(b.id_ruta);
  const opcionesEscala = (sel, desde, hasta) => r.escalas.filter((e) => e.orden >= desde && e.orden <= hasta)
    .map((e) => `<option value="${e.orden}" ${e.orden === sel ? 'selected' : ''}>${e.orden}. ${esc(e.ciudad)}</option>`).join('');
  const ultima = r.escalas[r.escalas.length - 1].orden;

  cont.innerHTML = `
    ${ticketHtml(b)}
    <div class="detail-grid" style="margin-top:1rem">
      ${activo ? `
      <div class="card span-2">
        <div class="card-h">
          <h3>Cambiar asiento o tramo <span class="ep">PATCH /api/boletos/${b.id_boleto}/cambiar-asiento</span></h3>
          <label class="switch"><input type="checkbox" id="chkPruebaCambio"> <span>Modo prueba de trigger</span></label>
        </div>
        <div class="grid-2">
          <div id="seatMapCambio"></div>
          <form class="form" id="formCambio">
            <div class="row-2">
              <label>Sube en<select name="orden_origen" id="selCambioO">${opcionesEscala(b.orden_escala_origen, 1, ultima - 1)}</select></label>
              <label>Baja en<select name="orden_destino" id="selCambioD">${opcionesEscala(b.orden_escala_destino, 2, ultima)}</select></label>
            </div>
            <p class="sm muted">Tu asiento actual (${b.asiento}) aparece con borde punteado. Elige uno nuevo en el mapa o cambia sólo el tramo; si la tarifa cambia, se cobra o reembolsa la diferencia.</p>
            <dl class="kv"><dt>Nuevo asiento</dt><dd id="nuevoAsiento">${b.asiento}</dd><dt>Nueva tarifa</dt><dd id="nuevaTarifa">—</dd></dl>
            <button class="btn primary block">Aplicar cambio</button>
          </form>
        </div>
      </div>
      <div class="card span-2">
        <div class="card-h">
          <h3>Cambiar horario (otra corrida) <span class="ep">PATCH /api/boletos/${b.id_boleto}/cambiar-corrida</span></h3>
          <label class="switch"><input type="checkbox" id="chkPruebaHorario"> <span>Modo prueba de trigger</span></label>
        </div>
        <p class="sm muted">Corridas programadas que también van de ${esc(b.origen.replace('Terminal ', ''))} a ${esc(b.destino.replace('Terminal ', ''))}. Se conserva tu descuento; si la tarifa cambia, se cobra o reembolsa la diferencia y tu equipaje documentado se mueve contigo.</p>
        <div id="altCorridas" class="alt-list"><div class="muted sm">Buscando corridas…</div></div>
        <div class="grid-2" id="altDetalle" hidden style="margin-top:1rem">
          <div id="seatMapHorario"></div>
          <form class="form" id="formHorario">
            <dl class="kv" id="altResumen"></dl>
            <button class="btn primary block" id="btnHorario" disabled>Elige un asiento</button>
          </form>
        </div>
      </div>` : ''}
      <div class="card">
        <h3>Equipaje documentado</h3>
        ${b.equipaje.length ? `<table class="table"><tr><th>Talón</th><th>Descripción</th><th class="num">Kg</th><th>Estado</th></tr>${b.equipaje.map((e) =>
          `<tr><td><code>${esc(e.codigo_talon)}</code></td><td>${esc(e.descripcion)}</td><td class="num">${e.peso_kg}</td><td>${badge(e.estado)}</td></tr>`).join('')}</table>`
          : '<p class="muted sm">Sin piezas documentadas.</p>'}
        ${activo ? `<div class="subform"><b class="sm">Documentar nueva pieza</b> <span class="ep">POST /api/boletos/${b.id_boleto}/equipaje</span>${formEquipajeHtml()}</div>` : ''}
      </div>
      <div class="card">
        <h3>Pagos y reembolsos</h3>
        <table class="table"><tr><th>Fecha</th><th>Tipo</th><th>Método</th><th class="num">Monto</th></tr>${b.pagos.map((p) =>
          `<tr><td>${fmtFH(p.fecha_pago)}</td><td>${badge(p.tipo)}</td><td>${esc(p.metodo)}</td><td class="num">${money(p.monto)}</td></tr>`).join('')}</table>
        <h3 style="margin-top:1rem">Historial del boleto</h3>
        <ul class="timeline">${b.historial.map((h) => `<li><b>${esc(h.tipo_cambio.replace(/_/g, ' '))}</b>
          ${h.tipo_cambio === 'CAMBIO_HORARIO' ? ` · corrida #${h.id_corrida_anterior} → #${h.id_corrida_nueva}, asiento ${h.numero_asiento_anterior} → ${h.numero_asiento_nuevo}` : ''}
          ${h.tipo_cambio === 'CAMBIO_ASIENTO' ? ` · asiento ${h.numero_asiento_anterior} → ${h.numero_asiento_nuevo}` : ''}
          ${h.tramo_anterior && h.tramo_anterior !== h.tramo_nuevo ? ` · tramo ${esc(h.tramo_anterior)} → ${esc(h.tramo_nuevo)}` : ''}
          ${h.estado_anterior && h.estado_anterior !== h.estado_nuevo ? ` · ${esc(h.estado_anterior)} → ${esc(h.estado_nuevo)}` : ''}
          <time>${fmtFH(h.fecha_cambio)}</time></li>`).join('')}</ul>
        ${activo ? `<button class="btn danger block" id="btnCancelarBoleto" style="margin-top:.5rem">Cancelar boleto (reembolso parcial)</button>` : ''}
      </div>
    </div>`;

  if (activo) {
    S.cambio = { seleccion: b.asiento };
    const recargar = () => cargarMapaCambio();
    $('#selCambioO').addEventListener('change', recargar);
    $('#selCambioD').addEventListener('change', recargar);
    $('#chkPruebaCambio').addEventListener('change', () => pintarMapaCambio());
    $('#formCambio').addEventListener('submit', aplicarCambio);
    $('#btnCancelarBoleto').addEventListener('click', cancelarBoleto);
    conectarFormEquipaje(cont, b.id_boleto, () => abrirBoleto(b.id_boleto));
    cargarMapaCambio();
    S.horario = { opciones: [], elegida: null, asientos: [], seleccion: null };
    $('#chkPruebaHorario').addEventListener('change', () => S.horario.elegida && pintarMapaHorario());
    $('#formHorario').addEventListener('submit', aplicarHorario);
    cargarAlternativas();
  }
}

// ---- Cambio de horario (mover el boleto a otra corrida) ----
async function cargarAlternativas() {
  const b = S.boleto;
  const res = await api('GET', `/corridas/buscar?origen=${b.id_terminal_origen}&destino=${b.id_terminal_destino}`);
  const cont = $('#altCorridas');
  if (!res.ok || !cont) return;
  S.horario.opciones = res.data.filter((c) => c.id_corrida !== b.id_corrida);
  if (!S.horario.opciones.length) {
    cont.innerHTML = '<div class="muted sm">No hay otras corridas programadas para este origen y destino. Prográmalas en Operación.</div>';
    return;
  }
  const pct = Number(b.porcentaje_descuento || 0);
  cont.innerHTML = S.horario.opciones.map((c, i) => {
    const nuevo = c.precio - Math.round(c.precio * pct) / 100;
    const dif = nuevo - b.precio_final;
    return `<button type="button" class="alt" data-i="${i}">
      <b>${fmtFH(c.salida_origen)}</b> → ${fmtHora(c.llegada_destino)}
      <span class="sm muted">#${c.id_corrida} · ${esc(c.tipo_servicio)} · ${c.asientos_disponibles} libres</span>
      <span class="sm">${money(nuevo)}${dif ? ` <span class="diff">(${dif > 0 ? '+' : '−'}${money(Math.abs(dif))})</span>` : ''}</span>
    </button>`;
  }).join('');
  $$('.alt', cont).forEach((el) => el.addEventListener('click', () => elegirAlternativa(Number(el.dataset.i))));
}

async function elegirAlternativa(i) {
  const c = S.horario.opciones[i];
  $$('#altCorridas .alt').forEach((el) => el.classList.toggle('sel', Number(el.dataset.i) === i));
  const res = await api('GET', `/corridas/${c.id_corrida}/asientos?origen=${c.orden_origen}&destino=${c.orden_destino}`);
  if (!res.ok) return;
  Object.assign(S.horario, { elegida: c, asientos: res.data.asientos, seleccion: null });
  $('#altDetalle').hidden = false;
  pintarMapaHorario();
}

function pintarMapaHorario() {
  const h = S.horario, c = h.elegida, b = S.boleto;
  renderSeatMap($('#seatMapHorario'), h.asientos, {
    seleccion: h.seleccion,
    forzar: $('#chkPruebaHorario').checked,
    nombreTramo: (o) => nombreEscala(rutaPorCodigo(c.ruta_codigo), o),
    onPick: (n) => { h.seleccion = n; pintarMapaHorario(); },
  });
  const pct = Number(b.porcentaje_descuento || 0);
  $('#altResumen').innerHTML = `
    <dt>Corrida actual</dt><dd>#${b.id_corrida} · ${fmtFH(b.salida_origen)} · asiento ${b.asiento}</dd>
    <dt>Corrida nueva</dt><dd>#${c.id_corrida} · ${fmtFH(c.salida_origen)} · ${esc(c.tipo_servicio)}</dd>
    <dt>Nuevo asiento</dt><dd>${h.seleccion ? `<b>${h.seleccion}</b>` : '<span class="muted">sin seleccionar</span>'}</dd>
    <dt>Nueva tarifa</dt><dd>${money(c.precio - Math.round(c.precio * pct) / 100)}</dd>`;
  $('#btnHorario').disabled = !h.seleccion;
  $('#btnHorario').textContent = h.seleccion ? `Cambiar a la corrida #${c.id_corrida}, asiento ${h.seleccion}` : 'Elige un asiento';
}

async function aplicarHorario(e) {
  e.preventDefault();
  const h = S.horario, b = S.boleto;
  if (!h.elegida || !h.seleccion) return;
  const res = await api('PATCH', `/boletos/${b.id_boleto}/cambiar-corrida`, { id_corrida_nueva: h.elegida.id_corrida, numero_asiento: h.seleccion });
  if (notificar(res, 'Horario cambiado')) abrirBoleto(b.id_boleto);
  else { const i = h.opciones.indexOf(h.elegida); if (i >= 0) elegirAlternativa(i); }
}

async function cargarMapaCambio() {
  const b = S.boleto;
  const o = Number($('#selCambioO').value), d = Number($('#selCambioD').value);
  if (d <= o) { $('#seatMapCambio').innerHTML = '<div class="empty">El destino debe ser posterior al origen.</div>'; return; }
  const res = await api('GET', `/corridas/${b.id_corrida}/asientos?origen=${o}&destino=${d}`);
  if (!res.ok) return;
  // El propio boleto no cuenta como ocupación para su asiento actual
  S.cambio.asientos = res.data.asientos.map((a) => (a.numero === b.asiento
    ? { ...a, tramos_vendidos: a.tramos_vendidos.filter((t) => !(t.origen === b.orden_escala_origen && t.destino === b.orden_escala_destino)) }
    : a));
  const pct = Number(b.porcentaje_descuento || 0);
  const nuevo = res.data.precio - Math.round(res.data.precio * pct) / 100;
  const dif = nuevo - b.precio_final;
  $('#nuevaTarifa').innerHTML = `${money(nuevo)} ${dif ? `<span class="diff">(${dif > 0 ? '+' : '−'}${money(Math.abs(dif))})</span>` : ''}`;
  pintarMapaCambio();
}

function pintarMapaCambio() {
  const b = S.boleto;
  renderSeatMap($('#seatMapCambio'), S.cambio.asientos, {
    seleccion: S.cambio.seleccion,
    actual: b.asiento,
    forzar: $('#chkPruebaCambio').checked,
    nombreTramo: (o) => nombreEscala(ruta(b.id_ruta), o),
    onPick: (n) => { S.cambio.seleccion = n; $('#nuevoAsiento').textContent = n; pintarMapaCambio(); },
  });
}

async function aplicarCambio(e) {
  e.preventDefault();
  const b = S.boleto;
  const body = {
    numero_asiento: S.cambio.seleccion,
    orden_origen: Number($('#selCambioO').value),
    orden_destino: Number($('#selCambioD').value),
  };
  const res = await api('PATCH', `/boletos/${b.id_boleto}/cambiar-asiento`, body);
  if (notificar(res, 'Boleto modificado')) abrirBoleto(b.id_boleto);
  else cargarMapaCambio();
}

async function cancelarBoleto() {
  const b = S.boleto;
  const ok = await confirmar('Cancelar boleto',
    `<p>Se cancelará el boleto <b>${esc(b.folio)}</b> y el asiento quedará libre.</p>
     <p class="sm muted">Política de reembolso: 90 % con 24 h o más de anticipación, 50 % entre 2 y 24 h, sin reembolso con menos de 2 h.</p>`,
    'Cancelar boleto', true);
  if (!ok) return;
  const res = await api('PATCH', `/boletos/${b.id_boleto}/cancelar`);
  if (notificar(res, 'Boleto cancelado')) abrirBoleto(b.id_boleto);
}

// ---------------------------------------------------------------------
// 3) OPERACIÓN
// ---------------------------------------------------------------------
async function cargarCorridas() {
  const estado = $('#filtroEstado').value;
  const res = await api('GET', `/corridas${estado ? `?estado=${estado}` : ''}`);
  const t = $('#tablaCorridas');
  if (!res.ok) return;
  if (!res.data.length) { t.innerHTML = '<tr><td class="muted">Aún no hay corridas. Programa la primera con el formulario.</td></tr>'; return; }
  t.innerHTML = `<tr><th>#</th><th>Ruta</th><th>Servicio</th><th>Salida</th><th>Llegada</th><th>Unidad</th><th>Conductores</th><th class="num">Boletos</th><th>Estado</th></tr>
    ${res.data.map((c) => `<tr class="click ${c.id_corrida === S.corridaId ? 'sel' : ''}" data-id="${c.id_corrida}">
      <td>${c.id_corrida}</td><td>${esc(c.ruta_codigo)}</td><td>${esc(c.tipo_servicio)}</td>
      <td>${fmtFH(c.fecha_hora_salida_prog)}</td><td>${fmtFH(c.fecha_hora_llegada_prog)}</td>
      <td>${esc(c.numero_economico || '—')}</td><td class="sm">${esc(c.conductores || '—')}</td>
      <td class="num">${c.boletos_activos}</td><td>${badge(c.estado)}</td></tr>`).join('')}`;
  $$('tr[data-id]', t).forEach((tr) => tr.addEventListener('click', () => abrirCorrida(Number(tr.dataset.id))));
}

async function programarCorrida(e) {
  e.preventDefault();
  const f = formData(e.target);
  const res = await api('POST', '/corridas', {
    id_ruta: Number(f.id_ruta), id_tipo_servicio: Number(f.id_tipo_servicio),
    id_autobus: Number(f.id_autobus), fecha_hora_salida_prog: f.fecha_hora_salida_prog,
  });
  if (notificar(res, 'Corrida programada')) {
    S.corridaId = res.data.corrida.id_corrida;
    await cargarCorridas();
    pintarCorrida(res.data.corrida);
  }
}

async function abrirCorrida(id) {
  S.corridaId = id;
  $$('#tablaCorridas tr[data-id]').forEach((tr) => tr.classList.toggle('sel', Number(tr.dataset.id) === id));
  const res = await api('GET', `/corridas/${id}`);
  if (res.ok) pintarCorrida(res.data);
}

function pintarCorrida(c) {
  const r = ruta(c.id_ruta);
  const activa = ['PROGRAMADA', 'EN_RUTA'].includes(c.estado);
  const terminalesRuta = r.escalas.map((e) => e.id_terminal);
  const andenes = S.cat.andenes.filter((a) => terminalesRuta.includes(a.id_terminal))
    .sort((a, b) => terminalesRuta.indexOf(a.id_terminal) - terminalesRuta.indexOf(b.id_terminal) || a.numero - b.numero);
  const busesCompatibles = S.cat.autobuses.filter((b) => b.id_tipo_servicio === c.id_tipo_servicio && b.id_autobus !== c.id_autobus);
  const hoy = new Date().toISOString().slice(0, 10);
  const sigEvento = siguienteEvento(c.itinerario);

  $('#detalleCorrida').innerHTML = `
  <div class="detail">
    <div class="detail-h">
      <div>
        <h2>Corrida #${c.id_corrida} ${badge(c.estado)}</h2>
        <div class="muted">${esc(c.ruta_nombre)} · ${svcPill(c.tipo_servicio)} · ${fmtFH(c.fecha_hora_salida_prog)} → ${fmtFH(c.fecha_hora_llegada_prog)}</div>
      </div>
      <div class="actions">
        ${activa ? `<button class="btn danger" id="btnCancelarCorrida">Cancelar corrida <span class="ep" style="background:var(--err-soft);color:var(--err)">PATCH /cancelar</span></button>` : ''}
      </div>
    </div>

    <div class="detail-grid">
      <div class="card">
        <h3>Itinerario: programado vs. real</h3>
        <table class="table"><tr><th>#</th><th>Terminal</th><th>Llegada</th><th>Salida</th></tr>
          ${c.itinerario.map((i) => `<tr><td>${i.orden}</td><td>${esc(i.ciudad)}</td>
            <td>${celdaHora(i.hora_llegada_prog, i.hora_llegada_real)}</td>
            <td>${celdaHora(i.hora_salida_prog, i.hora_salida_real)}</td></tr>`).join('')}
        </table>
        ${activa && sigEvento ? `
        <form class="subform form" id="formHoraReal">
          <b class="sm">Registrar ${sigEvento.evento === 'SALIDA' ? 'salida' : 'llegada'} real: ${esc(sigEvento.ciudad)}
            <span class="ep">PATCH /api/corridas/${c.id_corrida}/itinerario/${sigEvento.orden}</span></b>
          <div class="row-2" style="grid-template-columns:1fr auto;align-items:end">
            <label>Hora real (programada ${fmtFH(sigEvento.prog)})<input type="datetime-local" name="hora" required value="${toLocalInput(sigEvento.prog)}"></label>
            <button class="btn primary">Registrar ${sigEvento.evento === 'SALIDA' ? 'salida' : 'llegada'}</button>
          </div>
          <p class="sm muted" style="margin:0">El trigger <code>trg_after_itinerario_real</code> pasa la corrida a EN RUTA al salir del origen y a FINALIZADA al llegar al destino; además mueve el equipaje de quien sube (EN TRÁNSITO) o baja (DESCARGADO) en esta escala.</p>
        </form>` : ''}
      </div>

      <div class="card">
        <h3>Unidad asignada</h3>
        <table class="table"><tr><th>Unidad</th><th>Capacidad</th><th>Motivo</th><th>Estado</th></tr>
          ${c.asignaciones_unidad.map((u) => `<tr><td>${esc(u.numero_economico)} <span class="muted sm">${esc(u.placas)}</span></td><td>${u.capacidad}</td><td class="sm">${esc(u.motivo || '')}</td><td>${badge(u.estado_asignacion)}</td></tr>`).join('')}
        </table>
        ${activa && busesCompatibles.length ? `
        <form class="subform form" id="formUnidad">
          <b class="sm">Reasignar por falla mecánica / incidencia <span class="ep">POST /asignar-unidad</span></b>
          <div class="row-2">
            <label>Nueva unidad<select name="id_autobus">${busesCompatibles.map((b) => `<option value="${b.id_autobus}">${esc(b.numero_economico)} · ${b.capacidad} asientos${b.estado_mantenimiento !== 'OPERATIVO' ? ` (${esc(b.estado_mantenimiento)})` : ''}</option>`).join('')}</select></label>
            <label>Motivo<input name="motivo" value="Falla mecánica" maxlength="200"></label>
          </div>
          <button class="btn ghost">Reasignar unidad</button>
        </form>` : ''}
      </div>

      <div class="card">
        <h3>Conductores</h3>
        ${c.asignaciones_conductor.length ? `<table class="table"><tr><th>Conductor</th><th>Rol</th><th>Licencia</th><th>Estado</th></tr>
          ${c.asignaciones_conductor.map((a) => `<tr><td>${esc(a.conductor)}</td><td>${esc(a.rol)}</td><td class="sm">Tipo ${esc(a.tipo_licencia)} · vence ${fmtFecha(a.fecha_vencimiento_licencia + ' 00:00')}</td><td>${badge(a.estado_asignacion)}</td></tr>`).join('')}
        </table>` : '<p class="muted sm">Sin conductores asignados.</p>'}
        ${activa ? `
        <form class="subform form" id="formConductor">
          <b class="sm">Asignar conductor <span class="ep">POST /api/corridas/${c.id_corrida}/asignar-conductor</span></b>
          <label>Conductor<select name="id_conductor">${S.cat.conductores.map((d) =>
            `<option value="${d.id_conductor}">${esc(d.nombre)} ${esc(d.apellidos)} · lic. ${esc(d.tipo_licencia)} · vence ${fmtFecha(d.fecha_vencimiento_licencia + ' 00:00')}${d.fecha_vencimiento_licencia < hoy ? ' ⚠ VENCIDA' : ''}</option>`).join('')}</select></label>
          <div class="row-2">
            <label>Rol<select name="rol"><option>TITULAR</option><option>RELEVO</option></select></label>
            <label class="check" style="align-self:end"><input type="checkbox" name="reemplazar"> Reemplazar al actual</label>
          </div>
          <button class="btn primary">Asignar conductor</button>
        </form>` : ''}
      </div>

      <div class="card">
        <h3>Andenes</h3>
        ${c.asignaciones_anden.length ? `<div class="table-wrap"><table class="table"><tr><th>Terminal</th><th>Andén</th><th>Mov.</th><th>Programado</th><th>Real</th><th>Estado</th><th></th></tr>
          ${c.asignaciones_anden.map((a) => `<tr><td>${esc(a.terminal.replace('Terminal ', ''))}</td><td>${a.numero_anden} <span class="muted sm">cupo ${a.cupo_maximo}</span></td><td>${esc(a.tipo_movimiento)}</td>
            <td class="sm">${fmtFH(a.hora_inicio_prog)} – ${fmtHora(a.hora_fin_prog)}</td>
            <td class="sm">${a.hora_inicio_real ? `${fmtHora(a.hora_inicio_real)}${desfase(a.hora_inicio_prog, a.hora_inicio_real)} – ${a.hora_fin_real ? `${fmtHora(a.hora_fin_real)}${desfase(a.hora_fin_prog, a.hora_fin_real)}` : '…'}` : '<span class="muted">—</span>'}</td>
            <td>${badge(a.estado_ocupacion)}</td>
            <td>${a.estado_ocupacion === 'PROGRAMADA' ? `<button class="btn ghost sm" data-anden="${a.id_asignacion_anden}" data-accion="OCUPAR" data-def="${esc(a.hora_inicio_prog)}">Ocupar</button>`
              : a.estado_ocupacion === 'OCUPADA' ? `<button class="btn ghost sm" data-anden="${a.id_asignacion_anden}" data-accion="LIBERAR" data-def="${esc(a.hora_fin_prog)}">Liberar</button>` : ''}</td></tr>`).join('')}
        </table></div>` : '<p class="muted sm">Sin andenes reservados.</p>'}
        ${activa ? `
        <form class="subform form" id="formAnden">
          <b class="sm">Reservar andén <span class="ep">POST /api/corridas/${c.id_corrida}/asignar-anden</span></b>
          <label>Andén<select name="id_anden">${andenes.map((a) =>
            `<option value="${a.id_anden}">${esc(a.ciudad)} · andén ${a.numero} · ${esc(a.tipo_operacion)} · cupo ${a.cupo_maximo}</option>`).join('')}</select></label>
          <div class="row-2">
            <label>Inicio (opcional)<input type="datetime-local" name="hora_inicio_prog"></label>
            <label>Fin (opcional)<input type="datetime-local" name="hora_fin_prog"></label>
          </div>
          <p class="sm muted" style="margin:0">Si dejas las horas vacías se calculan con el itinerario (salida: 30 min antes; llegada: 20 min; paso: tiempo de parada). El movimiento (salida/llegada/paso) se deduce de la escala.</p>
          <button class="btn primary">Reservar andén</button>
        </form>` : ''}
      </div>

      <div class="card">
        <h3>Boletos vendidos (${c.boletos.length})</h3>
        ${c.boletos.length ? `<div class="table-wrap"><table class="table"><tr><th>Folio</th><th>Pasajero</th><th>Asiento</th><th>Tramo</th><th class="num">Importe</th><th>Estado</th></tr>
          ${c.boletos.map((b) => `<tr class="click" data-folio="${esc(b.folio)}"><td><code>${esc(b.folio)}</code></td><td>${esc(b.pasajero)}</td><td>${b.asiento}</td>
            <td class="sm">${esc(nombreEscala(r, b.orden_escala_origen))} → ${esc(nombreEscala(r, b.orden_escala_destino))}</td><td class="num">${money(b.precio_final)}</td><td>${badge(b.estado)}</td></tr>`).join('')}
        </table></div>` : '<p class="muted sm">Sin boletos.</p>'}
      </div>

      <div class="card">
        <h3>Equipaje en bodega (${c.equipaje.length})</h3>
        ${c.equipaje.length ? `<table class="table"><tr><th>Talón</th><th>Folio</th><th>Descripción</th><th>Estado</th></tr>
          ${c.equipaje.map((e) => `<tr class="click" data-eq="${e.id_equipaje}"><td><code>${esc(e.codigo_talon)}</code></td><td>${esc(e.folio)}</td><td>${esc(e.descripcion)}</td><td>${badge(e.estado)}</td></tr>`).join('')}
        </table>` : '<p class="muted sm">Sin equipaje documentado.</p>'}
      </div>
    </div>
  </div>`;

  const id = c.id_corrida;
  $('#btnCancelarCorrida')?.addEventListener('click', () => cancelarCorrida(c));
  $('#formConductor')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const res = await api('POST', `/corridas/${id}/asignar-conductor`, { id_conductor: Number(f.id_conductor), rol: f.rol, reemplazar: !!f.reemplazar });
    if (notificar(res, 'Conductor asignado')) { abrirCorrida(id); cargarCorridas(); }
  });
  $('#formAnden')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const body = { id_anden: Number(f.id_anden) };
    if (f.hora_inicio_prog && f.hora_fin_prog) { body.hora_inicio_prog = f.hora_inicio_prog; body.hora_fin_prog = f.hora_fin_prog; }
    const res = await api('POST', `/corridas/${id}/asignar-anden`, body);
    if (notificar(res, 'Andén reservado')) abrirCorrida(id);
  });
  $('#formHoraReal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('PATCH', `/corridas/${id}/itinerario/${sigEvento.orden}`, { evento: sigEvento.evento, hora: formData(e.target).hora });
    if (notificar(res, 'Hora real registrada')) { pintarCorrida(res.data.corrida); cargarCorridas(); }
  });
  $$('#detalleCorrida [data-anden]').forEach((b) => b.addEventListener('click', async () => {
    const accion = b.dataset.accion;
    const hora = await pedirHora(accion === 'OCUPAR' ? 'Ocupación real del andén' : 'Liberación real del andén',
      accion === 'OCUPAR' ? '¿A qué hora llegó el autobús al andén?' : '¿A qué hora dejó libre el andén?', b.dataset.def);
    if (!hora) return;
    const res = await api('PATCH', `/corridas/${id}/andenes/${b.dataset.anden}`, { accion, hora });
    if (notificar(res, accion === 'OCUPAR' ? 'Andén ocupado' : 'Andén liberado')) pintarCorrida(res.data.corrida);
  }));
  $('#formUnidad')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const res = await api('POST', `/corridas/${id}/asignar-unidad`, { id_autobus: Number(f.id_autobus), motivo: f.motivo });
    if (notificar(res, 'Unidad reasignada')) { pintarCorrida(res.data.corrida); cargarCorridas(); }
  });
  $$('#detalleCorrida tr[data-folio]').forEach((tr) => tr.addEventListener('click', () => {
    irA('misboletos'); $('#inpFolio').value = tr.dataset.folio; abrirBoleto(tr.dataset.folio);
  }));
  $$('#detalleCorrida tr[data-eq]').forEach((tr) => tr.addEventListener('click', () => {
    irA('equipaje'); abrirEquipaje(Number(tr.dataset.eq));
  }));
  $('#detalleCorrida').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function cancelarCorrida(c) {
  const ok = await confirmar(`Cancelar corrida #${c.id_corrida}`,
    `<p>El trigger <code>trg_after_cancelar_corrida</code> cancelará en automático los <b>${c.boletos_activos}</b> boletos activos (con reembolso total),
     liberará conductores, unidad y andenes, y marcará el equipaje documentado para devolución.</p><p class="sm muted">Esta acción no se puede deshacer.</p>`,
    'Cancelar corrida', true);
  if (!ok) return;
  const res = await api('PATCH', `/corridas/${c.id_corrida}/cancelar`);
  if (!notificar(res, 'Corrida cancelada')) return;
  const a = res.data.antes, d = res.data.despues;
  const fila = (titulo, x, y) => `<div><b>${titulo}</b><span>${x}</span> <span class="arrow">→</span> <span>${y}</span></div>`;
  mostrarModal(`
    <h3>Efectos del trigger trg_after_cancelar_corrida</h3>
    <p class="sm muted">Conteos antes → después de cambiar la corrida a CANCELADA.</p>
    <div class="compare">
      ${fila('Boletos activos', a.boletos_activos, d.boletos_activos)}
      ${fila('Boletos cancelados', a.boletos_cancelados, d.boletos_cancelados)}
      ${fila('Conductores asignados', a.conductores_asignados, d.conductores_asignados)}
      ${fila('Unidad asignada', a.unidades_asignadas, d.unidades_asignadas)}
      ${fila('Andenes reservados', a.andenes_activos, d.andenes_activos)}
      ${fila('Equipaje DOCUMENTADO', a.equipaje_documentado, d.equipaje_documentado)}
      ${fila('Equipaje DEVOLUCIÓN PEND.', a.equipaje_devolucion_pendiente, d.equipaje_devolucion_pendiente)}
    </div>
    <p>Reembolsos generados: <b>${res.data.reembolsos_generados}</b> por <b>${money(res.data.monto_reembolsado)}</b>.</p>`);
  pintarCorrida(res.data.corrida);
  cargarCorridas();
}

// ---------------------------------------------------------------------
// 4) EQUIPAJE
// ---------------------------------------------------------------------
async function cargarEquipaje(e) {
  e?.preventDefault();
  const talon = $('#inpTalon').value.trim();
  const res = await api('GET', `/equipaje${talon ? `?talon=${encodeURIComponent(talon)}` : ''}`);
  const t = $('#tablaEquipaje');
  if (!res.ok) { t.innerHTML = `<tr><td class="muted">${esc(res.data?.error)}</td></tr>`; return; }
  if (!res.data.length) { t.innerHTML = '<tr><td class="muted">No hay equipaje documentado todavía.</td></tr>'; return; }
  t.innerHTML = `<tr><th>Talón</th><th>Corrida</th><th>Pasajero</th><th>Descripción</th><th class="num">Kg</th><th>Estado</th></tr>
    ${res.data.map((q) => `<tr class="click ${q.id_equipaje === S.equipajeId ? 'sel' : ''}" data-id="${q.id_equipaje}"><td><code>${esc(q.codigo_talon)}</code></td><td>#${q.id_corrida}</td>
      <td>${esc(q.pasajero)}<div class="sm muted">${esc(q.folio)}</div></td><td>${esc(q.descripcion)}</td><td class="num">${q.peso_kg}</td><td>${badge(q.estado)}</td></tr>`).join('')}`;
  $$('tr[data-id]', t).forEach((tr) => tr.addEventListener('click', () => abrirEquipaje(Number(tr.dataset.id))));
  if (talon && res.data.length === 1) abrirEquipaje(res.data[0].id_equipaje);
}

async function abrirEquipaje(id) {
  S.equipajeId = id;
  $$('#tablaEquipaje tr[data-id]').forEach((tr) => tr.classList.toggle('sel', Number(tr.dataset.id) === id));
  const res = await api('GET', `/equipaje/${id}`);
  if (!res.ok) return;
  const q = res.data;
  const ESTADOS = ['DOCUMENTADO', 'EN_TRANSITO', 'DESCARGADO', 'ENTREGADO', 'DEVOLUCION_PENDIENTE', 'DEVUELTO'];
  const siguiente = { DOCUMENTADO: 'EN_TRANSITO', EN_TRANSITO: 'DESCARGADO', DESCARGADO: 'ENTREGADO', DEVOLUCION_PENDIENTE: 'DEVUELTO' }[q.estado];
  $('#detalleEquipaje').innerHTML = `
    <div class="card">
      <div class="card-h"><h3>🧳 ${esc(q.codigo_talon)}</h3>${badge(q.estado)}</div>
      <dl class="kv">
        <dt>Pasajero</dt><dd>${esc(q.pasajero)} · boleto ${esc(q.folio)} ${badge(q.estado_boleto)}</dd>
        <dt>Corrida</dt><dd>#${q.id_corrida}</dd>
        <dt>Pieza</dt><dd>${esc(q.descripcion)} · ${q.peso_kg} kg</dd>
        <dt>Talón validado</dt><dd>${q.validado_por_talon ? 'Sí' : 'No'}</dd>
        <dt>Entrega</dt><dd>${q.fecha_entrega ? fmtFH(q.fecha_entrega) : '—'}</dd>
      </dl>
      <form class="subform form" id="formEstadoEq">
        <b class="sm">Cambiar estado <span class="ep">PATCH /api/equipaje/${q.id_equipaje}/estado</span></b>
        <label>Nuevo estado<select name="estado" id="selEstadoEq">${ESTADOS.filter((s) => s !== q.estado).map((s) =>
          `<option value="${s}" ${s === siguiente ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}</select></label>
        <label id="lblTalon">Talón presentado por el pasajero<input name="codigo_talon" placeholder="TAL-…" autocomplete="off"></label>
        <label>Observación (opcional)<input name="observacion" maxlength="200" placeholder="Descargado en andén 3"></label>
        <button class="btn primary">Actualizar estado</button>
      </form>
      <h3 style="margin-top:1rem">Auditoría (historial_equipaje)</h3>
      <ul class="timeline">${q.historial.map((h) => `<li>${h.estado_anterior ? `${badge(h.estado_anterior)} → ` : ''}${badge(h.estado_nuevo)}
        <div class="sm">${esc(h.observacion || '')}</div><time>${fmtFH(h.fecha_cambio)}</time></li>`).join('')}</ul>
    </div>`;
  const toggleTalon = () => { $('#lblTalon').hidden = $('#selEstadoEq').value !== 'ENTREGADO'; };
  $('#selEstadoEq').addEventListener('change', toggleTalon);
  toggleTalon();
  $('#formEstadoEq').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const body = { estado: f.estado };
    if (f.estado === 'ENTREGADO') body.codigo_talon = f.codigo_talon;
    if (f.observacion) body.observacion = f.observacion;
    const res2 = await api('PATCH', `/equipaje/${id}/estado`, body);
    if (notificar(res2, 'Equipaje actualizado')) { await cargarEquipaje(); abrirEquipaje(id); }
  });
}

// ---------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------
async function verificarApi() {
  const res = await api('GET', '/health');
  const st = $('#apiStatus');
  st.classList.toggle('ok', res.ok);
  st.classList.toggle('err', !res.ok);
  $('.lbl', st).textContent = res.ok ? 'API conectada' : 'API sin conexión';
}

function init() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => irA(t.dataset.tab)));
  $('#toggleLog').addEventListener('click', () => $('.layout').classList.toggle('nolog'));
  $('#btnLimpiarLog').addEventListener('click', () => { $('#logList').innerHTML = ''; S.logCount = 0; $('#logCount').textContent = '0'; });

  $('#selOrigen').addEventListener('change', llenarDestinos);
  $('#btnSwap').addEventListener('click', () => {
    const d = $('#selDestino').value;
    if ([...$('#selOrigen').options].some((o) => o.value === d)) {
      const o = $('#selOrigen').value;
      $('#selOrigen').value = d;
      llenarDestinos();
      if ([...$('#selDestino').options].some((x) => x.value === o)) $('#selDestino').value = o;
    } else toast('err', 'Sin ruta', 'No hay corridas en sentido inverso para ese destino.');
  });
  $('#formBuscar').addEventListener('submit', buscarCorridas);
  $('#btnVolverResultados').addEventListener('click', () => pasoCompra(1));
  $('#chkModoPrueba').addEventListener('change', pintarCompra);
  $('#selDescuento').addEventListener('change', actualizarTotal);
  $('#formPasajero').addEventListener('submit', comprar);

  $('#formBuscarBoleto').addEventListener('submit', (e) => { e.preventDefault(); abrirBoleto($('#inpFolio').value.trim()); });

  $('#selRutaNueva').addEventListener('change', previewRuta);
  $('#selServicioNuevo').addEventListener('change', llenarBusesNuevo);
  $('#formCorrida').addEventListener('submit', programarCorrida);
  $('#filtroEstado').addEventListener('change', cargarCorridas);
  $('#btnRefrescarCorridas').addEventListener('click', () => { cargarCorridas(); if (S.corridaId) abrirCorrida(S.corridaId); });

  $('#formBuscarEquipaje').addEventListener('submit', cargarEquipaje);

  verificarApi();
  cargarCatalogos();
}

document.addEventListener('DOMContentLoaded', init);
