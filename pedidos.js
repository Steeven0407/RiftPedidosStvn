'use strict';

/* =========================================================
   RiftPedidos STVN — gestor de pedidos de cartas de Riftbound
   Todo se guarda en localStorage del navegador.
   ========================================================= */

const STORAGE_KEY = 'riftpedidos.v1';
const CARDS_KEY = 'riftpedidos.cards.v2'; // v2: catálogo de Riot (ids "OGN-226/298")
const CARDS_TTL_MS = 12 * 60 * 60 * 1000;
const PAGE_SIZE = 60;

const DOMINIOS_ES = {
    Fury: 'Furia (rojo)',
    Calm: 'Calma (verde)',
    Mind: 'Mente (azul)',
    Body: 'Cuerpo (naranja)',
    Chaos: 'Caos (morado)',
    Order: 'Orden (amarillo)',
    Colorless: 'Incolora',
};
const TIPOS_ES = {
    Unit: 'Unidad', Spell: 'Hechizo', Gear: 'Equipo', Legend: 'Leyenda',
    Rune: 'Runa', Battlefield: 'Campo de batalla', Champion: 'Campeón', Token: 'Token',
};

/* ---------------- Utilidades ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
const money = (n) => '$' + fmtNum.format(Math.round((Number(n) || 0) * 100) / 100);
const toNum = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) && n >= 0 ? n : 0; };
const fmtFecha = (ts) => new Date(ts).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });

/* ---------------- Consola con el estilo del proyecto ---------------- */
const log = (() => {
    const etiqueta = 'background:#001d3d;color:#ffc300;font-weight:700;padding:2px 8px;border-radius:4px 0 0 4px;border:1px solid #003566';
    const nivel = {
        info:  'background:#003566;color:#e8eef7;padding:2px 8px;border-radius:0 4px 4px 0',
        ok:    'background:#3fae6a;color:#000814;font-weight:600;padding:2px 8px;border-radius:0 4px 4px 0',
        warn:  'background:#ffc300;color:#000814;font-weight:600;padding:2px 8px;border-radius:0 4px 4px 0',
        error: 'background:#ef4d5a;color:#fff;font-weight:600;padding:2px 8px;border-radius:0 4px 4px 0',
    };
    const metodo = { info: 'log', ok: 'log', warn: 'warn', error: 'error' };
    const salida = (tipo) => (msg, ...extra) =>
        console[metodo[tipo]](`%c◆ RiftPedidos%c ${msg}`, etiqueta, nivel[tipo], ...extra);
    return {
        info: salida('info'), ok: salida('ok'), warn: salida('warn'), error: salida('error'),
        banner() {
            console.log(
                '%c◆ RiftPedidos %cSTVN',
                'font:700 26px "Lilita One","Segoe UI",sans-serif;color:#e8eef7;text-shadow:0 0 10px rgba(255,195,0,.35);padding:6px 0',
                'font:700 26px "Lilita One","Segoe UI",sans-serif;color:#ffc300;text-shadow:0 0 12px rgba(255,214,10,.7)'
            );
            console.log('%cGestor de pedidos de cartas de Riftbound · los datos se guardan en este navegador', 'color:#8fa6c2;font-style:italic');
        },
    };
})();

/** Miniatura de una carta; las no registradas no tienen imagen. */
const htmlMiniatura = (it) => it.imagen
    ? `<img src="${esc(it.imagen)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="sin-imagen" title="Carta sin imagen">🃏</span>`;
const htmlTagManual = (it) => it.manual ? '<span class="tag-manual" title="Carta añadida manualmente, no está en el catálogo">No registrada</span>' : '';
const htmlSetNumero = (it) => esc(it.set || '') + (it.numero != null && it.numero !== '' ? ' #' + esc(it.numero) : '');

function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.hidden = true), 2400);
}

/* ---------------- Estado / almacenamiento ---------------- */
function cargarEstado() {
    try {
        const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (data && Array.isArray(data.pedidos)) return data;
    } catch { /* datos corruptos o sin acceso */ }
    return { pedidos: [] };
}
let state = cargarEstado();

function guardar() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
        toast('No se pudo guardar en el navegador: ' + e.message);
        log.error('No se pudo guardar en localStorage:', e);
    }
}

const getPedido = (id) => state.pedidos.find((p) => p.id === id);
const getPersona = (pedido, id) => pedido && pedido.personas.find((p) => p.id === id);

/* ---------------- Cálculos ---------------- */
const subtotalItem = (it) => toNum(it.precio) * (parseInt(it.cantidad, 10) || 0);
const subtotalPersona = (per) => per.items.reduce((s, it) => s + subtotalItem(it), 0);
const cantidadPersona = (per) => per.items.reduce((s, it) => s + (parseInt(it.cantidad, 10) || 0), 0);
const envioPorPersona = (ped) => (ped.personas.length ? toNum(ped.envio) / ped.personas.length : 0);
const totalPersona = (ped, per) => subtotalPersona(per) + envioPorPersona(ped);
const subtotalPedido = (ped) => ped.personas.reduce((s, per) => s + subtotalPersona(per), 0);
const totalPedido = (ped) => subtotalPedido(ped) + (ped.personas.length ? toNum(ped.envio) : 0);
const cartasPedido = (ped) => ped.personas.reduce((s, per) => s + cantidadPersona(per), 0);

/* ---------------- Modales genéricos ---------------- */
document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cerrar]');
    if (btn) btn.closest('dialog').close('cancel');
});

function pedirNombre({ titulo, label = 'Nombre', valor = '' }) {
    const dlg = $('#dlg-nombre');
    const input = $('#dlg-nombre-input');
    $('#dlg-nombre-titulo').textContent = titulo;
    $('#dlg-nombre-label').textContent = label;
    input.value = valor;
    dlg.returnValue = '';
    dlg.showModal();
    input.select();
    return new Promise((resolve) => {
        dlg.addEventListener('close', () => {
            const v = input.value.trim();
            resolve(dlg.returnValue === 'ok' && v ? v : null);
        }, { once: true });
    });
}

function confirmar(texto) {
    const dlg = $('#dlg-confirmar');
    $('#dlg-confirmar-texto').textContent = texto;
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise((resolve) => {
        dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    });
}

/* =========================================================
   Router (hash)
   ========================================================= */
function router() {
    const m = location.hash.match(/^#\/pedido\/([\w-]+)/);
    if (m && getPedido(m[1])) renderPedido(m[1]);
    else renderInicio();
    window.scrollTo(0, 0);
}
window.addEventListener('hashchange', router);

/* =========================================================
   Vista: inicio (lista de pedidos)
   ========================================================= */
function renderInicio() {
    const app = $('#app');
    const pedidos = [...state.pedidos].sort((a, b) => b.creado - a.creado);

    app.innerHTML = `
        <div class="page-head">
            <div>
                <h1>Pedidos</h1>
                <p class="muted">${pedidos.length ? `${pedidos.length} pedido${pedidos.length === 1 ? '' : 's'} creado${pedidos.length === 1 ? '' : 's'}` : 'Aún no hay pedidos'}</p>
            </div>
            <div class="page-actions">
                <label class="btn btn-ghost" title="Importar un pedido exportado (.json)">
                    Importar pedido
                    <input type="file" id="input-importar" accept="application/json,.json" hidden>
                </label>
                <button class="btn btn-primary" id="btn-nuevo-pedido">+ Añadir pedido</button>
            </div>
        </div>
        ${pedidos.length ? `
            <div class="pedidos-grid">
                ${pedidos.map((p) => `
                    <article class="pedido-card" data-id="${p.id}" tabindex="0">
                        <div>
                            <h3>${esc(p.nombre)}</h3>
                            <p class="muted small">Creado el ${fmtFecha(p.creado)}</p>
                        </div>
                        <div class="stats">
                            <span>👤 ${p.personas.length} persona${p.personas.length === 1 ? '' : 's'}</span>
                            <span>🃏 ${cartasPedido(p)} carta${cartasPedido(p) === 1 ? '' : 's'}</span>
                        </div>
                        <div class="footer">
                            <span class="total">${money(totalPedido(p))}</span>
                            <button class="btn btn-danger-ghost btn-sm" data-eliminar="${p.id}">Eliminar</button>
                        </div>
                    </article>`).join('')}
            </div>` : `
            <div class="empty">
                <p>Crea tu primer pedido para empezar a agregar personas y cartas.</p>
                <button class="btn btn-primary" id="btn-nuevo-pedido-2">+ Añadir pedido</button>
            </div>`}
    `;
}

async function nuevoPedido() {
    const nombre = await pedirNombre({ titulo: 'Nuevo pedido', label: 'Nombre del pedido', valor: `Pedido ${fmtFecha(Date.now())}` });
    if (!nombre) return;
    const pedido = { id: uid(), nombre, creado: Date.now(), envio: 0, personas: [] };
    state.pedidos.push(pedido);
    guardar();
    location.hash = `#/pedido/${pedido.id}`;
}

/* =========================================================
   Vista: detalle del pedido
   ========================================================= */
let pedidoActualId = null;
const personasAbiertas = new Set(); // personas con el desplegable de cartas abierto

function renderPedido(id) {
    pedidoActualId = id;
    const p = getPedido(id);
    $('#app').innerHTML = `
        <div class="page-head">
            <div>
                <a href="#/" class="back">← Volver a pedidos</a>
                <div class="title-row">
                    <h1>${esc(p.nombre)}</h1>
                    <button class="btn btn-ghost btn-sm" id="btn-renombrar-pedido" title="Renombrar pedido">✎</button>
                </div>
                <p class="muted">Creado el ${fmtFecha(p.creado)}</p>
            </div>
            <div class="page-actions">
                <button class="btn btn-ghost" id="btn-exportar" title="Descargar este pedido como archivo .json">Exportar pedido</button>
                <button class="btn btn-primary" id="btn-nueva-persona">+ Añadir persona</button>
            </div>
        </div>

        <section class="panel">
            <div class="panel-head">
                <h3>Personas del pedido</h3>
                <label class="title-row">
                    <span class="muted small">Total de envío</span>
                    <span class="money-input">
                        <input type="number" id="input-envio" min="0" step="any" inputmode="decimal" value="${toNum(p.envio) || ''}" placeholder="0">
                    </span>
                </label>
            </div>
            <div id="tabla-personas"></div>
        </section>

        <section class="panel">
            <div class="panel-body resumen" id="resumen-pedido"></div>
        </section>
    `;
    renderTablaPersonas();
}

function renderTablaPersonas() {
    const p = getPedido(pedidoActualId);
    if (!p) return;
    const envio = envioPorPersona(p);

    $('#tabla-personas').innerHTML = p.personas.length ? `
        <div class="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>Persona</th>
                        <th class="num">Cartas</th>
                        <th class="num">Subtotal</th>
                        <th class="num">Envío</th>
                        <th class="num">Total</th>
                        <th class="col-accion">Detalle</th>
                        <th class="col-accion">Cartas</th>
                        <th class="col-accion">Editar</th>
                        <th class="col-accion">Eliminar</th>
                    </tr>
                </thead>
                <tbody>
                    ${p.personas.map((per) => {
                        const abierta = personasAbiertas.has(per.id);
                        return `
                        <tr class="${abierta ? 'fila-abierta' : ''}">
                            <td class="persona-nombre">${esc(per.nombre)}</td>
                            <td class="num">${cantidadPersona(per)}</td>
                            <td class="num">${money(subtotalPersona(per))}</td>
                            <td class="num">${money(envio)}</td>
                            <td class="num total-cell">${money(totalPersona(p, per))}</td>
                            <td class="col-accion">
                                <button type="button" class="btn btn-ghost btn-sm btn-toggle" data-toggle="${per.id}" aria-expanded="${abierta}" aria-controls="detalle-${per.id}" title="Ver las cartas que lleva ${esc(per.nombre)}">
                                    <span class="chevron" aria-hidden="true">▶</span>${abierta ? 'Ocultar detalle' : 'Ver detalle'}
                                </button>
                            </td>
                            <td class="col-accion">
                                <button class="btn btn-primary btn-sm" data-cartas="${per.id}" title="Añadir o editar las cartas de ${esc(per.nombre)}">+ Añadir cartas</button>
                            </td>
                            <td class="col-accion">
                                <button class="btn btn-ghost btn-sm" data-renombrar="${per.id}" title="Cambiar el nombre de ${esc(per.nombre)}">✎ Editar nombre</button>
                            </td>
                            <td class="col-accion">
                                <button class="btn btn-danger-ghost btn-sm" data-quitar="${per.id}" title="Quitar a ${esc(per.nombre)} del pedido">✕ Eliminar</button>
                            </td>
                        </tr>
                        ${abierta ? htmlDetallePersona(per) : ''}`;
                    }).join('')}
                </tbody>
            </table>
        </div>` : `
        <div class="panel-body">
            <div class="empty">
                <p>Este pedido aún no tiene personas.</p>
                <button class="btn btn-primary" id="btn-nueva-persona-2">+ Añadir persona</button>
            </div>
        </div>`;

    $('#resumen-pedido').innerHTML = `
        <div class="resumen-item"><span class="label">Personas</span><span class="value">${p.personas.length}</span></div>
        <div class="resumen-item"><span class="label">Cartas</span><span class="value">${cartasPedido(p)}</span></div>
        <div class="resumen-item"><span class="label">Subtotal cartas</span><span class="value">${money(subtotalPedido(p))}</span></div>
        <div class="resumen-item"><span class="label">Envío ${p.personas.length ? `(${money(envio)} c/u)` : ''}</span><span class="value">${money(toNum(p.envio))}</span></div>
        <div class="resumen-item destacado"><span class="label">Total del pedido</span><span class="value">${money(totalPedido(p))}</span></div>
    `;
}

function htmlDetallePersona(per) {
    return `
        <tr class="detalle-row" id="detalle-${per.id}">
            <td colspan="9">
                ${per.items.length ? `
                    <div class="detalle-cartas">
                        ${per.items.map((it) => `
                            <div class="detalle-carta">
                                ${htmlMiniatura(it)}
                                <div>
                                    <div class="nombre">${esc(it.nombre)}${htmlTagManual(it)}</div>
                                    <div class="muted small">${htmlSetNumero(it)}</div>
                                </div>
                                <span class="calc">${it.cantidad} × ${money(it.precio)}</span>
                                <span class="sub">${money(subtotalItem(it))}</span>
                            </div>`).join('')}
                    </div>` : `<p class="muted small detalle-vacio">Esta persona aún no tiene cartas. Usa el botón “+ Añadir cartas” para añadirlas.</p>`}
            </td>
        </tr>`;
}

async function nuevaPersona() {
    const p = getPedido(pedidoActualId);
    const nombre = await pedirNombre({ titulo: 'Añadir persona', label: 'Nombre de la persona' });
    if (!nombre) return;
    p.personas.push({ id: uid(), nombre, items: [] });
    guardar();
    renderTablaPersonas();
}

/* ---------------- Eventos globales de las vistas ---------------- */
$('#app').addEventListener('click', async (e) => {
    const t = e.target;

    if (t.closest('#btn-nuevo-pedido, #btn-nuevo-pedido-2')) return nuevoPedido();
    if (t.closest('#btn-nueva-persona, #btn-nueva-persona-2')) return nuevaPersona();

    const elim = t.closest('[data-eliminar]');
    if (elim) {
        e.stopPropagation();
        const p = getPedido(elim.dataset.eliminar);
        if (await confirmar(`Se eliminará el pedido "${p.nombre}" con todas sus personas y cartas.`)) {
            state.pedidos = state.pedidos.filter((x) => x.id !== p.id);
            guardar();
            renderInicio();
        }
        return;
    }

    const card = t.closest('.pedido-card');
    if (card) { location.hash = `#/pedido/${card.dataset.id}`; return; }

    if (t.closest('#btn-exportar')) return exportarPedido(pedidoActualId);

    if (t.closest('#btn-renombrar-pedido')) {
        const p = getPedido(pedidoActualId);
        const nombre = await pedirNombre({ titulo: 'Renombrar pedido', label: 'Nombre del pedido', valor: p.nombre });
        if (nombre) { p.nombre = nombre; guardar(); renderPedido(p.id); }
        return;
    }

    const p = getPedido(pedidoActualId);
    const toggle = t.closest('[data-toggle]');
    if (toggle) {
        const id = toggle.dataset.toggle;
        if (personasAbiertas.has(id)) personasAbiertas.delete(id); else personasAbiertas.add(id);
        renderTablaPersonas();
        $(`[data-toggle="${CSS.escape(id)}"]`)?.focus();
        return;
    }

    const btnCartas = t.closest('[data-cartas]');
    if (btnCartas) return abrirModalCartas(btnCartas.dataset.cartas);

    const ren = t.closest('[data-renombrar]');
    if (ren) {
        const per = getPersona(p, ren.dataset.renombrar);
        const nombre = await pedirNombre({ titulo: 'Renombrar persona', label: 'Nombre de la persona', valor: per.nombre });
        if (nombre) { per.nombre = nombre; guardar(); renderTablaPersonas(); }
        return;
    }

    const quitar = t.closest('[data-quitar]');
    if (quitar) {
        const per = getPersona(p, quitar.dataset.quitar);
        if (await confirmar(`Se quitará a "${per.nombre}" del pedido junto con sus cartas.`)) {
            p.personas = p.personas.filter((x) => x.id !== per.id);
            guardar();
            renderTablaPersonas();
        }
    }
});

$('#app').addEventListener('keydown', (e) => {
    const card = e.target.closest('.pedido-card');
    if (card && e.key === 'Enter' && e.target === card) location.hash = `#/pedido/${card.dataset.id}`;
});

$('#app').addEventListener('input', (e) => {
    if (e.target.id === 'input-envio') {
        const p = getPedido(pedidoActualId);
        p.envio = toNum(e.target.value);
        guardar();
        renderTablaPersonas();
    }
});

/* =========================================================
   Catálogo de cartas (API de Riot vía servidor local)
   ========================================================= */
let catalogo = [];          // cartas normalizadas
let catalogoPorId = new Map();

function setFuente(texto, clase) {
    const el = $('#fuente-cartas');
    el.textContent = texto;
    el.className = 'badge ' + (clase || '');
}

/**
 * Los pedidos anteriores guardan el id de Riftcodex; el catálogo de Riot usa "OGN-226/298".
 * Se re-enlaza cada carta por expansión + número cuando hay una sola carta con ese número
 * (las variantes que comparten número se dejan igual). Nombre, imagen y precio no se tocan.
 */
function migrarIdsDePedidos() {
    if (!catalogo.length) return;
    const porNumero = new Map();
    for (const c of catalogo) {
        const k = `${c.setId}|${c.number}`;
        porNumero.set(k, porNumero.has(k) ? null : c.id); // null = ambiguo
    }
    let cambios = 0;
    for (const p of state.pedidos) for (const per of p.personas) for (const it of per.items) {
        if (catalogoPorId.has(it.cardId) || String(it.cardId).startsWith('manual-')) continue;
        const nuevo = porNumero.get(`${it.set}|${it.numero}`);
        if (nuevo && !per.items.some((o) => o.cardId === nuevo)) { it.cardId = nuevo; cambios++; }
    }
    if (cambios) { guardar(); log.info(`${cambios} cartas de pedidos anteriores enlazadas al catálogo de Riot`); }
}

function aplicarCatalogo(data) {
    catalogo = data.cards || [];
    catalogoPorId = new Map(catalogo.map((c) => [c.id, c]));
    migrarIdsDePedidos();
    if (data.source === 'riot') {
        setFuente(`${catalogo.length} cartas · API de Riot`, 'ok');
    } else {
        setFuente(`${catalogo.length} cartas · Riftcodex`, 'warn');
        $('#fuente-cartas').title = 'La API de Riot no dio acceso a Riftbound' +
            (data.riotError ? ` (${data.riotError})` : '') + '. Se usa Riftcodex (API pública comunitaria).';
    }
    poblarFiltros();
    if ($('#dlg-cartas').open) filtrarCatalogo();
}

/* ---------------- Loader de pantalla completa ---------------- */
const LOADER_TIPS = [
    '💡 Crea un pedido nuevo y luego añade a cada persona que va a pedir cartas.',
    '🔎 En el catálogo puedes filtrar por nombre, color, costo, expansión y tipo.',
    '🧾 Toca a una persona para abrir sus cartas y agregar las que quiere pedir.',
    '🚚 Escribe el costo de envío de cada persona para que el total quede exacto.',
    '💾 Todo se guarda automáticamente en este navegador, no necesitas cuenta.',
    '📤 Usa "Exportar pedido" para respaldarlo o compartirlo como archivo .json.',
    '📥 Puedes importar un pedido .json que te hayan enviado para seguir editándolo.',
    '🗂️ Si abres la página en otra pestaña, los cambios se sincronizan solos.',
];

const loader = (() => {
    const el = $('#loader');
    const fill = $('#loader-fill');
    const pct = $('#loader-pct');
    const tip = $('#loader-tip');
    let progreso = 0, timerProg = null, timerTip = null;
    let i = Math.floor(Math.random() * LOADER_TIPS.length);

    const pintar = () => {
        fill.style.width = progreso + '%';
        pct.textContent = Math.round(progreso) + '%';
    };
    const siguienteTip = () => {
        tip.classList.add('cambiando');
        setTimeout(() => {
            i = (i + 1) % LOADER_TIPS.length;
            tip.textContent = LOADER_TIPS[i];
            tip.classList.remove('cambiando');
        }, 400);
    };

    return {
        mostrar() {
            progreso = 0; pintar();
            tip.textContent = LOADER_TIPS[i];
            el.classList.remove('oculto');
            clearInterval(timerProg); clearInterval(timerTip);
            // Progreso estimado: avanza rápido al inicio y se frena cerca del 90%
            timerProg = setInterval(() => {
                progreso += (90 - progreso) * 0.06;
                pintar();
            }, 200);
            timerTip = setInterval(siguienteTip, 5000);
        },
        // Avance real (cuando se conoce el tamaño de la descarga)
        progreso(valor) {
            progreso = Math.max(progreso, Math.min(99, valor));
            pintar();
        },
        ocultar() {
            clearInterval(timerProg); clearInterval(timerTip);
            progreso = 100; pintar();
            setTimeout(() => el.classList.add('oculto'), 350);
        },
    };
})();

// Lee la respuesta reportando el progreso real si el servidor envía Content-Length
async function leerJsonConProgreso(r) {
    const total = Number(r.headers.get('Content-Length')) || 0;
    if (!total || !r.body) return r.json();
    const reader = r.body.getReader();
    const partes = [];
    let recibido = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        partes.push(value);
        recibido += value.length;
        loader.progreso(30 + (recibido / total) * 70);
    }
    const bytes = new Uint8Array(recibido);
    let off = 0;
    for (const p of partes) { bytes.set(p, off); off += p.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
}

async function cargarCatalogo(forzar = false) {
    if (!forzar) {
        try {
            const cache = JSON.parse(localStorage.getItem(CARDS_KEY));
            if (cache && Date.now() - cache.savedAt < CARDS_TTL_MS && cache.cards?.length) {
                aplicarCatalogo(cache);
                log.info(`Catálogo desde la caché del navegador: ${cache.cards.length} cartas (${cache.source})`);
                loader.ocultar();
                return;
            }
        } catch { /* sin caché */ }
    }
    loader.mostrar();
    try {
        const r = await fetch('/api/cards' + (forzar ? '?refresh=1' : ''));
        const data = await leerJsonConProgreso(r);
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
        aplicarCatalogo(data);
        if (data.source === 'riot') log.ok(`${data.cards.length} cartas cargadas desde la API de Riot`);
        else log.warn(`${data.cards.length} cartas cargadas desde Riftcodex` + (data.riotError ? ` · Riot no disponible: ${data.riotError}` : ''));
        try {
            localStorage.setItem(CARDS_KEY, JSON.stringify({ ...data, savedAt: Date.now() }));
        } catch { log.warn('Sin espacio en localStorage: el catálogo queda solo en memoria'); }
    } catch (e) {
        log.error('No se pudo cargar el catálogo de cartas:', e);
        setFuente('Sin catálogo de cartas', 'err');
        $('#fuente-cartas').title = location.protocol === 'file:'
            ? 'Error interno al hacer la peticion'
            : 'Error al cargar cartas: ' + e.message;
        // Usar caché vieja si existe
        try {
            const cache = JSON.parse(localStorage.getItem(CARDS_KEY));
            if (cache?.cards?.length) {
                aplicarCatalogo(cache);
                log.warn(`Usando caché antigua del catálogo (${cache.cards.length} cartas)`);
            }
        } catch { /* nada */ }
    } finally {
        loader.ocultar();
    }
}

function poblarFiltros() {
    const opciones = (sel, valores, etiqueta) => {
        const el = $(sel);
        const primera = el.options[0].outerHTML;
        el.innerHTML = primera + valores.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    };

    const dominios = [...new Set(catalogo.flatMap((c) => c.domains.length ? c.domains : ['Colorless']))].sort();
    opciones('#f-color', dominios.map((d) => [d, DOMINIOS_ES[d] || d]));

    const costos = [...new Set(catalogo.map((c) => c.cost))];
    const numericos = costos.filter((c) => c !== null).sort((a, b) => a - b);
    opciones('#f-costo', [
        ...numericos.map((c) => [String(c), `Costo ${c}`]),
        ...(costos.includes(null) ? [['none', 'Sin costo']] : []),
    ]);

    const sets = new Map();
    catalogo.forEach((c) => { if (c.setId && !sets.has(c.setId)) sets.set(c.setId, c.setName || c.setId); });
    opciones('#f-expansion', [...sets].map(([id, nombre]) => [id, `${nombre} (${id})`]));

    const tipos = [...new Set(catalogo.map((c) => c.type).filter(Boolean))].sort();
    opciones('#f-tipo', tipos.map((t) => [t, TIPOS_ES[t] || t]));
}

/* =========================================================
   Modal de cartas de una persona
   ========================================================= */
let personaActualId = null;
let filtradas = [];
let mostradas = PAGE_SIZE;

function personaActual() {
    return getPersona(getPedido(pedidoActualId), personaActualId);
}

function abrirModalCartas(personaId) {
    personaActualId = personaId;
    const per = personaActual();
    $('#dlg-cartas-titulo').textContent = `Cartas de ${per.nombre}`;
    $('#dlg-cartas-sub').textContent = getPedido(pedidoActualId).nombre;
    cambiarTabCartas('catalogo');
    abrirFiltros(false);
    $('#dlg-cartas').showModal();
    filtrarCatalogo();
    renderSeleccion();
    // En celular no se enfoca el buscador para no abrir el teclado de inmediato
    if (!matchMedia('(max-width: 900px)').matches) $('#f-nombre').focus();
}

/* Pestañas Catálogo / Cartas pedidas (pantallas angostas) */
function cambiarTabCartas(tab) {
    $('#cartas-layout').dataset.tab = tab;
    document.querySelectorAll('.cartas-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
}
$('.cartas-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) cambiarTabCartas(b.dataset.tab);
});

$('#dlg-cartas').addEventListener('close', () => {
    personaActualId = null;
    renderTablaPersonas();
});

const normalizar = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function filtrarCatalogo() {
    const nombre = normalizar($('#f-nombre').value.trim());
    const color = $('#f-color').value;
    const costo = $('#f-costo').value;
    const exp = $('#f-expansion').value;
    const tipo = $('#f-tipo').value;

    filtradas = catalogo.filter((c) => {
        if (nombre && !normalizar(c.name).includes(nombre)) return false;
        if (color) {
            const ds = c.domains.length ? c.domains : ['Colorless'];
            if (!ds.includes(color)) return false;
        }
        if (costo) {
            if (costo === 'none' ? c.cost !== null : c.cost !== Number(costo)) return false;
        }
        if (exp && c.setId !== exp) return false;
        if (tipo && c.type !== tipo) return false;
        return true;
    });
    marcarFiltrosActivos();
    mostradas = PAGE_SIZE;
    renderCatalogo();
    $('.catalogo').scrollTop = 0;
}

const FILTROS = ['#f-nombre', '#f-color', '#f-costo', '#f-expansion', '#f-tipo'];

function marcarFiltrosActivos() {
    let hay = false, plegados = 0;
    for (const sel of FILTROS) {
        const el = $(sel);
        const activo = el.value.trim() !== '';
        el.closest('.filtro').classList.toggle('activo', activo);
        hay ||= activo;
        if (activo && sel !== '#f-nombre') plegados++;
    }
    $('#btn-limpiar-filtros').hidden = !hay;
    // Contador en el botón "Filtros" (celular): cuántos filtros del desplegable están puestos
    const count = $('#filtros-count');
    count.textContent = plegados;
    count.hidden = !plegados;
}

function abrirFiltros(abrir) {
    $('#filtros-extra').classList.toggle('abierto', abrir);
    $('#btn-filtros').setAttribute('aria-expanded', String(abrir));
}
$('#btn-filtros').addEventListener('click', () =>
    abrirFiltros($('#btn-filtros').getAttribute('aria-expanded') !== 'true'));

function cantidadEnSeleccion(cardId) {
    const per = personaActual();
    const it = per && per.items.find((i) => i.cardId === cardId);
    return it ? it.cantidad : 0;
}

function htmlCarta(c) {
    const cant = cantidadEnSeleccion(c.id);
    return `
        <div class="carta ${cant ? 'seleccionada' : ''} ${c.type === 'Battlefield' ? 'landscape' : ''}" data-card="${esc(c.id)}">
            ${cant ? `<span class="carta-badge">×${cant}</span>` : ''}
            ${c.image
                ? `<img class="carta-img" src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" referrerpolicy="no-referrer">`
                : `<div class="carta-img carta-sin-img" title="Imagen aún no disponible">🃏<span>${esc(c.name)}</span></div>`}
            <div class="carta-info">
                <span class="carta-nombre">${esc(c.name)}</span>
                <span class="carta-meta">
                    ${c.cost !== null ? `<span class="costo" title="Costo">${c.cost}</span>` : ''}
                    ${c.domains.map((d) => `<span class="dominio" data-d="${esc(d)}" title="${esc(DOMINIOS_ES[d] || d)}"></span>`).join('')}
                    <span>${esc(c.setId)}${c.number != null ? ' #' + esc(c.number) : ''}</span>
                </span>
            </div>
            <button class="btn btn-ghost btn-sm" data-anadir="${esc(c.id)}">+ Añadir</button>
        </div>`;
}

function renderCatalogo() {
    const grid = $('#catalogo-grid');
    if (!catalogo.length) {
        grid.innerHTML = `
            <div class="loader">
                No hay catálogo de cartas disponible. El servidor no está disponible.
                <div class="sugerir-manual">
                    <button type="button" class="btn btn-ghost btn-sm" data-manual-sugerida>Añadir una carta no registrada</button>
                </div>
            </div>`;
        $('#catalogo-info').textContent = '';
        $('#btn-ver-mas').hidden = true;
        return;
    }
    const visibles = filtradas.slice(0, mostradas);
    grid.innerHTML = visibles.length ? visibles.map(htmlCarta).join('') : `
        <div class="loader">
            No hay cartas que coincidan con los filtros.
            <div class="sugerir-manual">
                <button type="button" class="btn btn-ghost btn-sm" data-manual-sugerida>¿No está en el catálogo? Añadirla como carta no registrada</button>
            </div>
        </div>`;
    $('#catalogo-info').textContent = `${filtradas.length} carta${filtradas.length === 1 ? '' : 's'} encontrada${filtradas.length === 1 ? '' : 's'}` +
        (filtradas.length > visibles.length ? ` · mostrando ${visibles.length}` : '');
    $('#btn-ver-mas').hidden = filtradas.length <= mostradas;
}

function actualizarCartaEnGrid(cardId) {
    const el = $(`#catalogo-grid [data-card="${CSS.escape(cardId)}"]`);
    const c = catalogoPorId.get(cardId);
    if (el && c) el.outerHTML = htmlCarta(c);
}

/** Busca si esta carta ya tiene precio en otra persona del mismo pedido. */
function precioSugerido(cardId) {
    const p = getPedido(pedidoActualId);
    for (const per of p.personas) {
        const it = per.items.find((i) => i.cardId === cardId && toNum(i.precio) > 0);
        if (it) return toNum(it.precio);
    }
    return 0;
}

function anadirCarta(cardId) {
    const per = personaActual();
    const c = catalogoPorId.get(cardId);
    if (!per || !c) return;
    let it = per.items.find((i) => i.cardId === cardId);
    if (it) {
        it.cantidad += 1;
    } else {
        it = {
            cardId,
            nombre: c.name,
            imagen: c.image,
            set: c.setId,
            numero: c.number,
            cantidad: 1,
            precio: precioSugerido(cardId),
        };
        per.items.push(it);
    }
    guardar();
    actualizarCartaEnGrid(cardId);
    renderSeleccion(cardId);
}

function renderSeleccion(enfocarCardId) {
    const per = personaActual();
    if (!per) return;
    const lista = $('#seleccion-lista');
    lista.innerHTML = per.items.length ? per.items.map((it) => `
        <div class="seleccion-item" data-item="${esc(it.cardId)}">
            ${htmlMiniatura(it)}
            <div>
                <div class="nombre">${esc(it.nombre)}${htmlTagManual(it)}</div>
                <div class="muted small">${htmlSetNumero(it)}</div>
            </div>
            <button class="btn btn-danger-ghost btn-sm btn-icon" data-eliminar-item title="Quitar carta">✕</button>
            <div class="controles">
                <label>Cantidad
                    <span class="stepper">
                        <button type="button" data-paso="-1" aria-label="Menos">−</button>
                        <input type="number" min="1" step="1" value="${it.cantidad}" data-campo="cantidad" inputmode="numeric">
                        <button type="button" data-paso="1" aria-label="Más">+</button>
                    </span>
                </label>
                <label>Precio unitario
                    <span class="money-input">
                        <input type="number" min="0" step="any" value="${toNum(it.precio) || ''}" placeholder="0" data-campo="precio" inputmode="decimal">
                    </span>
                </label>
                <span class="subtotal">${money(subtotalItem(it))}</span>
            </div>
        </div>`).join('') : `<p class="muted small">Aún no hay cartas. Usa “+ Añadir” en el catálogo o “+ Carta no registrada”.</p>`;
    $('#seleccion-total').textContent = money(subtotalPersona(per));
    actualizarTabCartas(per, Boolean(enfocarCardId));

    if (enfocarCardId) {
        const fila = $(`#seleccion-lista [data-item="${CSS.escape(enfocarCardId)}"]`);
        // Si la lista está oculta (pestaña Catálogo en celular) no se salta hacia ella
        if (fila && fila.offsetParent) {
            fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            const precio = $('[data-campo="precio"]', fila);
            if (!toNum(precio.value)) precio.focus({ preventScroll: true });
        }
    }
}

function actualizarTotalesSeleccion(fila, it) {
    $('.subtotal', fila).textContent = money(subtotalItem(it));
    $('#seleccion-total').textContent = money(subtotalPersona(personaActual()));
    actualizarTabCartas(personaActual());
}

function actualizarTabCartas(per, pulso = false) {
    const count = $('#tab-count');
    count.textContent = cantidadPersona(per);
    $('#tab-total').textContent = money(subtotalPersona(per));
    if (pulso) {
        count.classList.remove('pulso');
        void count.offsetWidth; // reinicia la animación
        count.classList.add('pulso');
    }
}

/* Eventos del modal de cartas */
['#f-color', '#f-costo', '#f-expansion', '#f-tipo'].forEach((s) => $(s).addEventListener('change', filtrarCatalogo));
$('#f-nombre').addEventListener('input', () => {
    clearTimeout(filtrarCatalogo._t);
    filtrarCatalogo._t = setTimeout(filtrarCatalogo, 150);
});
$('#btn-limpiar-filtros').addEventListener('click', () => {
    FILTROS.forEach((sel) => { $(sel).value = ''; });
    filtrarCatalogo();
    $('#f-nombre').focus();
});
$('#btn-ver-mas').addEventListener('click', () => { mostradas += PAGE_SIZE; renderCatalogo(); });

$('#catalogo-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-anadir]');
    if (btn) anadirCarta(btn.dataset.anadir);
    if (e.target.closest('[data-manual-sugerida]')) anadirCartaManual($('#f-nombre').value.trim());
});

/* ---------------- Carta no registrada (sin imagen) ---------------- */
function anadirCartaManual(nombreInicial = '') {
    const per = personaActual();
    if (!per) return;
    const dlg = $('#dlg-manual');
    $('#manual-nombre').value = nombreInicial;
    $('#manual-set').value = '';
    $('#manual-numero').value = '';
    $('#manual-cantidad').value = 1;
    $('#manual-precio').value = '';
    dlg.returnValue = '';
    dlg.showModal();
    $('#manual-nombre').focus();
    dlg.addEventListener('close', () => {
        const nombre = $('#manual-nombre').value.trim();
        if (dlg.returnValue !== 'ok' || !nombre) return;
        const it = {
            cardId: 'manual-' + uid(),
            nombre,
            imagen: '',
            set: $('#manual-set').value.trim().toUpperCase(),
            numero: $('#manual-numero').value.trim() || null,
            cantidad: Math.max(1, parseInt($('#manual-cantidad').value, 10) || 1),
            precio: toNum($('#manual-precio').value),
            manual: true,
        };
        per.items.push(it);
        guardar();
        renderSeleccion(it.cardId);
        toast(`"${nombre}" añadida como carta no registrada`);
    }, { once: true });
}
$('#btn-carta-manual').addEventListener('click', () => anadirCartaManual());

$('#seleccion-lista').addEventListener('click', (e) => {
    const fila = e.target.closest('[data-item]');
    if (!fila) return;
    const per = personaActual();
    const it = per.items.find((i) => i.cardId === fila.dataset.item);
    if (!it) return;

    if (e.target.closest('[data-eliminar-item]')) {
        per.items = per.items.filter((i) => i !== it);
        guardar();
        renderSeleccion();
        actualizarCartaEnGrid(it.cardId);
        return;
    }
    const paso = e.target.closest('[data-paso]');
    if (paso) {
        it.cantidad = Math.max(1, it.cantidad + Number(paso.dataset.paso));
        $('[data-campo="cantidad"]', fila).value = it.cantidad;
        guardar();
        actualizarTotalesSeleccion(fila, it);
        actualizarCartaEnGrid(it.cardId);
    }
});

$('#seleccion-lista').addEventListener('input', (e) => {
    const campo = e.target.dataset.campo;
    if (!campo) return;
    const fila = e.target.closest('[data-item]');
    const it = personaActual().items.find((i) => i.cardId === fila.dataset.item);
    if (campo === 'cantidad') {
        const n = parseInt(e.target.value, 10);
        if (n >= 1) it.cantidad = n;
    } else {
        it.precio = toNum(e.target.value);
    }
    guardar();
    actualizarTotalesSeleccion(fila, it);
    if (campo === 'cantidad') actualizarCartaEnGrid(it.cardId);
});

$('#seleccion-lista').addEventListener('change', (e) => {
    // Al salir del campo cantidad, corregir valores vacíos o inválidos
    if (e.target.dataset.campo === 'cantidad') {
        const fila = e.target.closest('[data-item]');
        const it = personaActual().items.find((i) => i.cardId === fila.dataset.item);
        e.target.value = it.cantidad;
    }
});

/* =========================================================
   Exportar un pedido / importar pedidos
   ========================================================= */
function exportarPedido(id) {
    const p = getPedido(id);
    if (!p) return;
    const data = { app: 'riftpedidos', version: 1, exportado: new Date().toISOString(), pedidos: [p] };
    const slug = normalizar(p.nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pedido';
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slug}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Pedido "${p.nombre}" exportado`);
}

const esPedidoValido = (p) => p && typeof p === 'object' && typeof p.nombre === 'string' && Array.isArray(p.personas);

$('#app').addEventListener('change', async (e) => {
    if (e.target.id !== 'input-importar') return;
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const data = JSON.parse(await file.text());
        // Acepta { pedidos: [...] } o un pedido suelto
        const lista = Array.isArray(data.pedidos) ? data.pedidos : [data];
        const validos = lista.filter(esPedidoValido);
        if (!validos.length) throw new Error('el archivo no contiene pedidos válidos');

        const existentes = new Set(state.pedidos.map((p) => p.id));
        for (const p of validos) {
            const copia = structuredClone(p);
            // Si ya existe un pedido con ese id, se importa como copia para no sobrescribirlo
            if (copia.id && existentes.has(copia.id)) {
                copia.id = uid();
                copia.nombre += ' (importado)';
            } else if (!copia.id) {
                copia.id = uid();
            }
            copia.creado = copia.creado || Date.now();
            copia.envio = toNum(copia.envio);
            copia.personas.forEach((per) => {
                per.id = per.id || uid();
                per.items = Array.isArray(per.items) ? per.items : [];
            });
            existentes.add(copia.id);
            state.pedidos.push(copia);
        }
        guardar();
        toast(`${validos.length} pedido${validos.length === 1 ? '' : 's'} importado${validos.length === 1 ? '' : 's'}`);
        renderInicio();
    } catch (err) {
        toast('No se pudo importar: ' + err.message);
        log.error('Importación fallida:', err);
    }
});

/* ---------------- Inicio ---------------- */
// Sincroniza si se edita en otra pestaña
window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) { state = cargarEstado(); if (!$('#dlg-cartas').open) router(); }
});

log.banner();
router();
cargarCatalogo();
