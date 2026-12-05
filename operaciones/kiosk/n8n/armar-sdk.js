#!/usr/bin/env node
/* Arma el SDK completo de los workflows NUEVOS del camino nuevo (fts-chats#28).
 * Uso: TERSER_DIR=... node operaciones/kiosk/n8n/armar-sdk.js miperfil-incidencias|suite-dispositivo [--vacio]
 * --vacio pone código de relleno (para validar sólo la estructura). */
const fs = require('fs'), path = require('path');
const { armarMin } = require('./armar.js');
const MAPA = { 'miperfil-incidencias': { __VERIFICAR__: 'mp-incidencias-verificar', __FILTRAR__: 'mp-incidencias-filtrar' },
  'suite-dispositivo': { __VERIFICAR__: 'dsp-verificar', __BASE__: 'dsp-base', __FIRMAR__: 'dsp-firmar' } };
(async () => {
  const wf = process.argv[2], vacio = process.argv.includes('--vacio');
  if (!MAPA[wf]) throw new Error('uso: armar-sdk.js ' + Object.keys(MAPA).join('|'));
  let sdk = fs.readFileSync(path.join(__dirname, wf + '.sdk.js'), 'utf8');
  for (const [mk, pieza] of Object.entries(MAPA[wf])) {
    if (sdk.split(mk).length !== 2) throw new Error(mk + ' no aparece 1 vez');
    sdk = sdk.split(mk).join(JSON.stringify(vacio ? 'return [{ json: {} }];' : await armarMin(pieza, false)));
  }
  process.stdout.write(sdk);
})().catch(e => { console.error(e.message); process.exit(1); });
