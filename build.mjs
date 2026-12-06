// Build de RiftPedidos STVN.
// 1) Minifica pedidos.js → pedidos.min.js y pedidos.css → pedidos.min.css
// 2) Copia a dist/ solo lo que se publica: index.html + los .min
// Uso: npm run build
import { existsSync } from 'node:fs';
import { writeFile, stat, mkdir, rm, copyFile } from 'node:fs/promises';

const ARCHIVOS = [
    ['pedidos.js', 'pedidos.min.js'],
    ['pedidos.css', 'pedidos.min.css'],
];
// Archivos que salen al sitio publicado: [origen, nombre en dist/]
const PUBLICAR = [
    ['pedidos.html', 'index.html'],
    ['pedidos.min.js', 'pedidos.min.js'],
    ['pedidos.min.css', 'pedidos.min.css'],
];
const DIST = 'dist';

const OPCIONES = {
    js: { type: 'terser', terser: { compress: { passes: 2 }, mangle: true, toplevel: true } },
    css: { type: 'clean-css', 'clean-css': { compatibility: '*' } },
};

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
let fallos = 0;

// ---------- 1) Minificar ----------
let minify = null;
try {
    ({ minify } = await import('minify'));
} catch {
    console.warn('⚠ La librería minify no está instalada (npm install). Se usan los .min existentes.');
}

if (minify) {
    for (const [origen, destino] of ARCHIVOS) {
        if (!existsSync(origen)) {
            console.warn(`⚠ ${origen} no existe; se mantiene ${destino} tal cual.`);
            continue;
        }
        try {
            const salida = await minify(origen, OPCIONES);
            await writeFile(destino, salida);
            const antes = (await stat(origen)).size;
            const despues = Buffer.byteLength(salida);
            console.log(`✔ ${origen} → ${destino}  ${kb(antes)} → ${kb(despues)} (-${Math.round((1 - despues / antes) * 100)}%)`);
        } catch (e) {
            fallos++;
            console.error(`✖ Error minificando ${origen}: ${e.message}`);
        }
    }
}

// ---------- 2) Preparar dist/ ----------
await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });
for (const [origen, destino] of PUBLICAR) {
    if (!existsSync(origen)) {
        fallos++;
        console.error(`✖ Falta ${origen}; no se puede publicar.`);
        continue;
    }
    await copyFile(origen, `${DIST}/${destino}`);
}
if (!fallos) console.log(`✔ ${DIST}/ listo: ${PUBLICAR.map(([, d]) => d).join(', ')}`);

process.exitCode = fallos ? 1 : 0;
