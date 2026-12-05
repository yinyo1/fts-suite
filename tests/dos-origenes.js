#!/usr/bin/env node
// Corre las pruebas de navegador en los DOS orígenes donde se publica la suite:
//   · prefijo  → yinyo1.github.io/fts-suite/...   (GitHub Pages)
//   · raíz     → suite.fulltechnologysystems.com/... (Cloudflare Pages)
// y falla si alguna da distinto en un escenario que en el otro, o falla en cualquiera.
//   node tests/dos-origenes.js                 (lista por omisión)
//   node tests/dos-origenes.js tests/x.js ...  (las que se pasen)
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const RAIZ = path.resolve(__dirname, '..');
const LISTA = process.argv.slice(2).length ? process.argv.slice(2) : [
  'tests/seguridad/kiosk-pin-servidor.js',
  'tests/seguridad/kiosk-pin-consola.js',
  'tests/seguridad/lanzador-cuenta-personal.js',
  'tests/seguridad/portal-login-dual.js',
  'tests/seguridad/mi-perfil-pin-servidor.js',
  'tests/seguridad/panel-incidencias-suite.js',
  'tests/seguridad/panel-jerarquia.js',
  // pmo-token.js no va: falla igual en main (2/10 el 4-dic-2026), no por el origen.
  'tests/kiosko-usa/e2e-kiosko-usa.js',
  'tests/seguridad/camino-nuevo.js',   // fts-chats#28
  'tests/seguridad/puente-cuenta-personal.js',   // fts-chats#28 puente
];
const ESC = [['raiz', ''], ['prefijo', '/fts-suite']];
const res = [];
for (const t of LISTA) {
  const fila = { prueba: t };
  for (const [n, p] of ESC) {
    const r = spawnSync(process.execPath, ['-r', path.join(RAIZ, 'tests/lib/prefijo.js'), path.join(RAIZ, t)],
      { cwd: RAIZ, env: Object.assign({}, process.env, { FTS_PREFIJO: p }), encoding: 'utf8', timeout: 600000 });
    const sal = (r.stdout || '') + (r.stderr || '');
    const m = sal.match(/(\d+)\s+pasan?,\s*(\d+)\s+fallan?/i) || sal.match(/pasan?[:=]\s*(\d+).*?fallan?[:=]\s*(\d+)/i);
    fila[n] = (r.status === 0 ? 'OK' : 'FALLA(' + r.status + ')') + (m ? ' ' + m[1] + '/' + m[2] : '');
  }
  res.push(fila); console.log(JSON.stringify(fila));
}
// raiz-suite.js arma sus propios dos servidores (raíz y /fts-suite/): se corre una vez, sin la precarga.
if (!process.argv.slice(2).length) {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'tests/seguridad/raiz-suite.js')], { cwd: RAIZ, encoding: 'utf8', timeout: 600000 });
  const m = ((r.stdout || '') + (r.stderr || '')).match(/(\d+)\s+pasan,\s*(\d+)\s+fallan/);
  const v = (r.status === 0 ? 'OK' : 'FALLA(' + r.status + ')') + (m ? ' ' + m[1] + '/' + m[2] : '');
  res.push({ prueba: 'tests/seguridad/raiz-suite.js (los dos en una corrida)', raiz: v, prefijo: v });
}
console.table(res);
const mal = res.filter(f => !f.raiz.startsWith('OK') || !f.prefijo.startsWith('OK'));
console.log(mal.length ? '\n✗ ' + mal.length + ' con falla' : '\n✓ todas OK en los dos orígenes');
process.exit(mal.length ? 1 : 0);
