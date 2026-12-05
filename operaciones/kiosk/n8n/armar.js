#!/usr/bin/env node
/* operaciones/kiosk/n8n/armar.js · arma el jsCode de cada Code del camino nuevo (fts-chats#28).
 * Una sola implementación de JWT (retardos/lib/sesion.js) y una sola de reglas
 * (shared/kiosko-sesion/servidor.js). Cada Code lleva /*__CABEZA__*\/ y aquí se reemplaza.
 * Uso: node operaciones/kiosk/n8n/armar.js <pieza> [--corte]   → imprime el jsCode
 *      node operaciones/kiosk/n8n/armar.js --todas            → JSON {pieza: jsCode}
 * --corte arma la versión del «corte único»: CORTE_SIN_TOKEN = true. */
const fs = require('fs'), path = require('path');
const R = __dirname, RAIZ = path.join(R, '..', '..', '..');
const PIEZAS = ['empleados-sesion', 'checkin-sesion', 'olvido-sesion', 'olvido-pin', 'perfil-sesion',
  'mp-incidencias-verificar', 'mp-incidencias-filtrar', 'dsp-verificar', 'dsp-base', 'dsp-firmar'];
function cabeza() {
  return fs.readFileSync(path.join(R, 'code', '_cabeza.js'), 'utf8')
    .split('/*__SESION__*/').join(fs.readFileSync(path.join(RAIZ, 'retardos/lib/sesion.js'), 'utf8'))
    .split('/*__KSES__*/').join(fs.readFileSync(path.join(RAIZ, 'shared/kiosko-sesion/servidor.js'), 'utf8'));
}
const MARCAS = ['/*__CABEZA__*/', '/*__CABEZA_K__*/', '/*__CABEZA_S__*/'];
// /*__CABEZA__*/ = JWT + reglas; /*__CABEZA_K__*/ = sólo reglas; /*__CABEZA_S__*/ = sólo JWT.
function cabezaPara(marca) {
  let c = cabeza();
  if (marca === '/*__CABEZA_K__*/') c = c.replace(/var module = \{ exports: \{\} \};[\s\S]*?var S = module\.exports;\nmodule = \{ exports: \{\} \};/, 'var module = { exports: {} };');
  if (marca === '/*__CABEZA_S__*/') c = c.replace(/\nmodule = \{ exports: \{\} \};[\s\S]*?var K = module\.exports;/, '');
  return c;
}
function fuenteDe(pieza, corte) {
  if (PIEZAS.indexOf(pieza) < 0) throw new Error('pieza desconocida: ' + pieza);
  let js = fs.readFileSync(path.join(R, 'code', pieza + '.js'), 'utf8');
  const M = 'var CORTE_SIN_TOKEN = false;';
  if (corte) { if (js.split(M).length !== 2) throw new Error(pieza + ' no tiene corte'); js = js.split(M).join('var CORTE_SIN_TOKEN = true;'); }
  const marcas = MARCAS.filter(m => js.includes(m));
  if (marcas.length > 1 || (marcas.length && js.split(marcas[0]).length !== 2)) throw new Error('marca de cabeza inválida en ' + pieza);
  return { js, marca: marcas[0] || null };
}
function armar(pieza, corte) {
  const f = fuenteDe(pieza, corte);
  const js = f.marca ? f.js.split(f.marca).join(cabezaPara(f.marca)) : f.js;
  if (js.indexOf(String.fromCharCode(92)) >= 0) throw new Error(pieza + ' trae diagonal invertida (el MCP las colapsa, CLAUDE.md §17 2c)');
  return js;
}

async function armarMin(pieza, corte) {
  // La cabeza se compacta APARTE (idéntica byte a byte en las piezas que la comparten) y la
  // cola aparte: lo que cambia entre nodos es sólo la cola y se revisa a ojo.
  const terser = require(path.join(process.env.TERSER_DIR || '', 'node_modules', 'terser'));
  const OPC = { parse: { bare_returns: true }, compress: { passes: 2, toplevel: false }, mangle: { toplevel: false }, format: { comments: false, ascii_only: false } };
  const f = fuenteDe(pieza, corte);
  let js;
  if (f.marca) {
    const C = (await terser.minify(cabezaPara(f.marca), Object.assign({}, OPC, { compress: false }))).code;
    const T = (await terser.minify(f.js.split(f.marca).join('/*@CABEZA@*/'), Object.assign({}, OPC, { compress: false, format: { comments: /@CABEZA@/, ascii_only: false } }))).code;
    if (T.split('/*@CABEZA@*/').length !== 2) throw new Error(pieza + ': la marca de cabeza no sobrevivió al compactar');
    js = T.split('/*@CABEZA@*/').join(C + '\n');
  } else js = (await terser.minify(f.js, OPC)).code;
  js = '// fts-chats#28 · generado por operaciones/kiosk/n8n/armar.js (' + pieza + (corte ? ', CORTE' : '') + '). No editar aquí: editar code/' + pieza + '.js y volver a armar.\n' + js;
  if (js.indexOf(String.fromCharCode(92)) >= 0) throw new Error(pieza + ' (min) trae diagonal invertida');
  return js;
}
module.exports = { armar, armarMin, PIEZAS };
if (require.main === module) {
  const a = process.argv.slice(2), corte = a.includes('--corte');
  if (a[0] === '--todas-min') {
    (async () => { const o = {}; for (const p of PIEZAS) { o[p] = await armarMin(p, false); try { o[p + '|c'] = await armarMin(p, true); } catch (e) {} } process.stdout.write(JSON.stringify(o)); })();
  } else if (a.includes('--min')) armarMin(a[0], corte).then(s => process.stdout.write(s));
  else process.stdout.write(armar(a[0], corte));
}
