// Descarga el catálogo de cartas y lo publica como archivo estático en dist/api/cards.json.
// Se ejecuta en el build de Netlify (allí no hay límite de 10 s como en las funciones;
// Riftcodex tarda ~20 s en entregar el catálogo completo).
// Uso: npm run build:catalog   (requiere haber corrido antes npm run build)
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import cardsLib from '../lib/cards.js';

const { fetchCards } = cardsLib;
const DESTINO_DIR = 'dist/api';
const DESTINO = `${DESTINO_DIR}/cards.json`;

// RIOT_API_KEY: variable de entorno de Netlify, o .env en local
function apiKey() {
    if (process.env.RIOT_API_KEY) return process.env.RIOT_API_KEY.trim();
    try {
        const m = readFileSync('.env', 'utf8').match(/^\s*RIOT_API_KEY\s*=\s*(.+)\s*$/m);
        if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    } catch { /* sin .env */ }
    return '';
}

const t = Date.now();
try {
    const data = await fetchCards(apiKey(), (msg) =>
        console.warn(`⚠ Riot API no disponible (${msg}). Usando Riftcodex.`));
    if (!data.cards.length) throw new Error('el catálogo llegó vacío');
    await mkdir(DESTINO_DIR, { recursive: true });
    await writeFile(DESTINO, JSON.stringify(data));
    console.log(`✔ ${DESTINO}: ${data.cards.length} cartas desde ${data.source} en ${((Date.now() - t) / 1000).toFixed(1)} s`);
} catch (e) {
    // Si falla, el build falla y Netlify mantiene publicado el despliegue anterior (con su catálogo)
    console.error(`✖ No se pudo descargar el catálogo: ${e.message}`);
    process.exitCode = 1;
}
