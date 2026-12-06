'use strict';

/* =========================================================
   RiftPedidos STVN — gestor de pedidos de cartas de Riftbound
   Todo se guarda en localStorage del navegador.
   ========================================================= */

const STORAGE_KEY = 'riftpedidos.v1';
const CARDS_KEY = 'riftpedidos.cards.v1';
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
                        <th></th>
                    </tr>
                </thead>
                <tbody>
                    ${p.personas.map((per) => `
                        <tr>
                            <td class="persona-nombre">${esc(per.nombre)}</td>
                            <td class="num">${cantidadPersona(per)}</td>
                            <td class="num">${money(subtotalPersona(per))}</td>
                            <td class="num">${money(envio)}</td>
                            <td class="num total-cell">${money(totalPersona(p, per))}</td>
                            <td class="acciones">
                                <button class="btn btn-primary btn-sm" data-cartas="${per.id}">Cartas</button>
                                <button class="btn btn-ghost btn-sm" data-renombrar="${per.id}" title="Renombrar">✎</button>
                                <button class="btn btn-danger-ghost btn-sm" data-quitar="${per.id}" title="Quitar persona">✕</button>
                            </td>
                        </tr>`).join('')}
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

function aplicarCatalogo(data) {
    catalogo = data.cards || [];
    catalogoPorId = new Map(catalogo.map((c) => [c.id, c]));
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

async function cargarCatalogo(forzar = false) {
    if (!forzar) {
        try {
            const cache = JSON.parse(localStorage.getItem(CARDS_KEY));
            if (cache && Date.now() - cache.savedAt < CARDS_TTL_MS && cache.cards?.length) {
                aplicarCatalogo(cache);
                return;
            }
        } catch { /* sin caché */ }
    }
    try {
        const r = await fetch('/api/cards' + (forzar ? '?refresh=1' : ''));
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
        aplicarCatalogo(data);
        try {
            localStorage.setItem(CARDS_KEY, JSON.stringify({ ...data, savedAt: Date.now() }));
        } catch { /* sin espacio: se queda solo en memoria */ }
    } catch (e) {
        console.error(e);
        setFuente('Sin catálogo de cartas', 'err');
        $('#fuente-cartas').title = location.protocol === 'file:'
            ? 'Error interno al hacer la peticion'
            : 'Error al cargar cartas: ' + e.message;
        // Usar caché vieja si existe
        try {
            const cache = JSON.parse(localStorage.getItem(CARDS_KEY));
            if (cache?.cards?.length) aplicarCatalogo(cache);
        } catch { /* nada */ }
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
    $('#dlg-cartas').showModal();
    filtrarCatalogo();
    renderSeleccion();
    $('#f-nombre').focus();
}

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
    mostradas = PAGE_SIZE;
    renderCatalogo();
    $('.catalogo').scrollTop = 0;
}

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
            <img class="carta-img" src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" referrerpolicy="no-referrer">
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
        grid.innerHTML = `<div class="loader">No hay catálogo de cartas disponible. el servidor no esta disponible.</div>`;
        $('#catalogo-info').textContent = '';
        $('#btn-ver-mas').hidden = true;
        return;
    }
    const visibles = filtradas.slice(0, mostradas);
    grid.innerHTML = visibles.length ? visibles.map(htmlCarta).join('') : `<div class="loader">No hay cartas que coincidan con los filtros.</div>`;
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
            <img src="${esc(it.imagen)}" alt="" loading="lazy" referrerpolicy="no-referrer">
            <div>
                <div class="nombre">${esc(it.nombre)}</div>
                <div class="muted small">${esc(it.set)}${it.numero != null ? ' #' + esc(it.numero) : ''}</div>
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
        </div>`).join('') : `<p class="muted small">Aún no hay cartas. Usa “+ Añadir” en el catálogo.</p>`;
    $('#seleccion-total').textContent = money(subtotalPersona(per));

    if (enfocarCardId) {
        const fila = $(`#seleccion-lista [data-item="${CSS.escape(enfocarCardId)}"]`);
        if (fila) {
            fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            const precio = $('[data-campo="precio"]', fila);
            if (!toNum(precio.value)) precio.focus({ preventScroll: true });
        }
    }
}

function actualizarTotalesSeleccion(fila, it) {
    $('.subtotal', fila).textContent = money(subtotalItem(it));
    $('#seleccion-total').textContent = money(subtotalPersona(personaActual()));
}

/* Eventos del modal de cartas */
['#f-color', '#f-costo', '#f-expansion', '#f-tipo'].forEach((s) => $(s).addEventListener('change', filtrarCatalogo));
$('#f-nombre').addEventListener('input', () => {
    clearTimeout(filtrarCatalogo._t);
    filtrarCatalogo._t = setTimeout(filtrarCatalogo, 150);
});
$('#btn-ver-mas').addEventListener('click', () => { mostradas += PAGE_SIZE; renderCatalogo(); });

$('#catalogo-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-anadir]');
    if (btn) anadirCarta(btn.dataset.anadir);
});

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
    }
});

/* ---------------- Inicio ---------------- */
// Sincroniza si se edita en otra pestaña
window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) { state = cargarEstado(); if (!$('#dlg-cartas').open) router(); }
});

router();
cargarCatalogo();
