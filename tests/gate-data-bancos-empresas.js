#!/usr/bin/env node
// ═══ Gate · Finanzas / Data Bancos · selector de empresa (V1.17) ═════════════════════════════
//
// Monta la pantalla REAL (finanzas/data-bancos/index.html + shared/panel/) en Chromium contra un
// servidor FALSO que implementa el contrato de fin/bancos-data con el parámetro `empresas`, sobre
// datos SINTÉTICOS (ninguna cuenta, comercio ni monto de este archivo es real).
//
// Lo que exige:
//   1. SIN el permiso de Dirección la pantalla es la de ANTES: se compara el DOM pintado contra el
//      de la versión anterior (leída de git, REF_ANTES) y los pedidos que manda, uno por uno.
//   2. CON el permiso: el selector existe, entra en «sólo Servicios FTS» y así todo sigue igual.
//   3. Los tres casos de selección (una, la otra, las dos), cuentas dependientes, totales por
//      empresa y moneda sin mezclar, corte de la tarjeta, traspaso, descarga CSV y Excel.
//   4. Capturas a 380 / 760 / 900 / 1280 px sin scroll horizontal y cero errores de consola.
//
// CÓMO SE CORRE.  NODE_PATH=<node_modules con playwright y xlsx> node tests/gate-data-bancos-empresas.js
// REGLA DE USO. Si un cambio lo rompe, se arregla el cambio — nunca el assert.

'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), cp = require('child_process');
let chromium, XLSX;
try { ({ chromium } = require('playwright')); XLSX = require('xlsx'); }
catch (e) { console.error('✗ Falta playwright o xlsx (NODE_PATH).'); process.exit(2); }

const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.SHOTS_DIR || require('os').tmpdir() + '/shots-data-bancos-empresas';
fs.mkdirSync(OUT, { recursive: true });
const REF_ANTES = process.env.REF_ANTES || '3ad46e67';   // main antes del selector de empresa
const VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'finanzas', 'version.json'), 'utf8')).version;
let pass = 0, fail = 0; const fallos = [];
function check(n, c, d) { if (c) { pass++; console.log('✓ ' + n); } else { fail++; fallos.push(n + (d !== undefined ? ' → ' + JSON.stringify(d).slice(0, 300) : '')); console.log('✗ ' + n, d === undefined ? '' : JSON.stringify(d).slice(0, 300)); } }

// ── datos sintéticos ──
const CUENTAS = [
  { cid:'bbva-general-0011', banco:'BBVA', nombre:'General', masc:'…0011', mon:'MXN', emp:'sfts' },
  { cid:'bbva-usd-0033',     banco:'BBVA', nombre:'USD',     masc:'…0033', mon:'USD', emp:'sfts' },
  { cid:'jeeves',            banco:'Jeeves', nombre:'Tarjeta corporativa', masc:'', mon:'MXN', emp:'sfts' },
  { cid:'chase-cheques-1779', banco:'Chase', nombre:'Cheques', masc:'…1779', mon:'USD', emp:'llc' },
  { cid:'chase-tarjeta-9207', banco:'Chase', nombre:'Tarjeta', masc:'…9207', mon:'USD', emp:'llc' }
];
const HOY = new Date(), Y = HOY.getFullYear();
const FILAS = [];
for (let i = 0; i < 90; i++) {
  const c = CUENTAS[i % 5], m = 1 + (i % 9), d = 1 + (i % 27);
  const signo = i % 4 === 0 ? 1 : -1, monto = (signo * (50 + (i * 37) % 900 + (i % 100) / 100)).toFixed(2);
  const tc = c.cid === 'chase-tarjeta-9207', per = `${Y}-${String(m).padStart(2, '0')}`;
  FILAS.push({ fecha: `${Y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, monto, mon: c.mon, desc: 'COMERCIO SINTETICO ' + i, banco: c.banco,
    cuenta: (c.nombre + ' ' + c.masc).trim(), cid: c.cid, ref: tc ? 'Tarjeta …1111' : '', tipo: signo < 0 ? 'cargo' : 'abono', periodo: per,
    fuente: 'ARCHIVO_' + per + '.pdf', sha: 'a'.repeat(64), ord: i, emp: c.emp, corte: tc ? per + '-17' : null, tras: false });
}
// un pago de cheques a la tarjeta: los dos lados llevan la marca de traspaso
const P = `${Y}-03`;
FILAS.push({ fecha: P + '-12', monto: '-1500.00', mon:'USD', desc:'PAGO A TARJETA SINTETICO', banco:'Chase', cuenta:'Cheques …1779', cid:'chase-cheques-1779', ref:'', tipo:'cargo', periodo:P, fuente:'ARCHIVO_' + P + '.pdf', sha:'a'.repeat(64), ord:900, emp:'llc', corte:null, tras:true });
FILAS.push({ fecha: P + '-14', monto: '1500.00', mon:'USD', desc:'PAGO RECIBIDO SINTETICO', banco:'Chase', cuenta:'Tarjeta …9207', cid:'chase-tarjeta-9207', ref:'Tarjeta …1111', tipo:'abono', periodo:P, fuente:'ARCHIVO_' + P + '.pdf', sha:'a'.repeat(64), ord:901, emp:'llc', corte:P + '-17', tras:true });
const TIT = { fecha:'Fecha', monto:'Monto', mon:'Moneda', desc:'Descripción', banco:'Banco', cuenta:'Cuenta', ref:'Referencia', tipo:'Tipo', periodo:'Mes del estado', fuente:'Fuente (PDF)', emp:'Empresa' };
const EMPN = { sfts:'Servicios FTS', llc:'FTS LLC' };
const LEG = ['fecha','monto','mon','desc','banco','cuenta','cid','ref','tipo','periodo','fuente','sha'];
const pedidos = [];
let conPermiso = false;
const c2 = x => Math.round(Number(x) * 100);
function servidorFalso(ruta, b) {
  pedidos.push({ ruta, b });
  const pide = Array.isArray(b.empresas) && b.empresas.includes('llc');
  if (pide && !conPermiso) return { status:403, body:{ ok:false, error:'EMPRESA_SIN_PERMISO', clase:'sesion', mensaje:'Tu cuenta no puede consultar FTS LLC.' } };
  const emps = pide ? (b.empresas.includes('sfts') ? ['sfts','llc'] : ['llc']) : ['sfts'];
  const univ = FILAS.filter(f => emps.includes(f.emp));
  const rows = univ.filter(f => (!b.desde || f.fecha >= b.desde) && (!b.hasta || f.fecha <= b.hasta) && (!Array.isArray(b.cuentas) || b.cuentas.includes(f.cid))
    && (!b.tipo || f.tipo === b.tipo) && (!b.texto || (f.desc + f.ref).toLowerCase().includes(b.texto.toLowerCase())));
  const g = {}; rows.forEach(f => { const k = (pide ? f.emp + '|' : '') + f.mon; const x = g[k] = g[k] || { emp:f.emp, mon:f.mon, n:0, a:0, c:0 }; x.n++; const v = c2(f.monto); if (v > 0) x.a += v; else x.c += v; });
  const pm = Object.values(g).sort((a, b) => (pide && a.emp !== b.emp) ? (a.emp === 'sfts' ? -1 : 1) : (a.mon < b.mon ? -1 : 1))
    .map(x => Object.assign(pide ? { emp:x.emp } : {}, { mon:x.mon, n:x.n, abonos:(x.a/100).toFixed(2), cargos:(x.c/100).toFixed(2), neto:((x.a+x.c)/100).toFixed(2) }));
  const k = b.sort || 'fecha', d = b.dir === 1 ? 1 : -1, v = f => k === 'monto' ? Math.abs(Number(f.monto)) : f[k];
  const ord = rows.slice().sort((a, z) => { const x = v(a), y = v(z); return x < y ? -d : x > y ? d : (a.fecha < z.fecha ? 1 : a.fecha > z.fecha ? -1 : z.ord - a.ord); });
  const fila = f => { const o = {}; LEG.forEach(c => o[c] = f[c]); if (pide) { o.emp = f.emp; o.corte = f.corte; o.tras = f.tras; } return o; };
  if (ruta.endsWith('/fin/bancos-data')) {
    const cat = CUENTAS.filter(c => emps.includes(c.emp)).map(c => { const mias = univ.filter(f => f.cid === c.cid);
      const o = { cid:c.cid, banco:c.banco, nombre:c.nombre, masc:c.masc, mon:c.mon, n:mias.length, periodos:[...new Set(mias.map(f => f.periodo))].sort() };
      if (pide) { o.emp = c.emp; const ct = [...new Set(mias.map(f => f.corte).filter(Boolean))].sort(); o.cortes = ct.length ? ct : null; } return o; });
    const body = { ok:true, total:rows.length, offset:b.offset || 0, por_pagina:500, por_moneda:pm, catalogo:cat,
      actualizado: emps.includes('sfts') ? '2026-11-15T15:30:11.000Z' : null, filas: ord.slice(b.offset || 0, (b.offset || 0) + 500).map(fila) };
    if (pide) body.corte_llc = `${Y}-09-17`;
    return { status:200, body };
  }
  let cols = (b.cols || ['fecha','monto','mon','desc','banco','cuenta']).filter(c => TIT[c] && (c !== 'emp'));
  if (pide) { if (!cols.includes('mon')) cols.splice(cols.indexOf('monto') + 1, 0, 'mon'); cols = ['emp'].concat(cols); }
  const fe = rows.slice().sort((a, z) => a.fecha < z.fecha ? 1 : a.fecha > z.fecha ? -1 : z.ord - a.ord).map(f => !pide ? f :
    Object.assign({}, f, { emp: EMPN[f.emp], periodo: f.corte ? f.periodo + ' (corte ' + f.corte + ')' : f.periodo, tipo: f.tras ? f.tipo + ' (traspaso)' : f.tipo }));
  if (b.formato === 'filas') return { status:200, body:{ ok:true, total:rows.length, por_moneda:pm, cols, formato:'filas', filas: fe.map(f => { const o = {}; cols.forEach(c => o[c] = f[c]); return o; }) } };
  const esc = x => { x = String(x == null ? '' : x); return /[",\r\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
  return { status:200, body:{ ok:true, total:rows.length, por_moneda:pm, cols, formato:'csv', csv: '﻿' + [cols.map(c => esc(TIT[c])).join(','), ...fe.map(f => cols.map(c => esc(f[c])).join(','))].join('\r\n') } };
}

// ── servidor estático: el repo, más la pantalla de ANTES (de git) en la misma carpeta ──
let ANTES = null;
try { ANTES = cp.execFileSync('git', ['show', REF_ANTES + ':finanzas/data-bancos/index.html'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24 }); } catch (e) { ANTES = null; }
const TIPOS = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.css':'text/css', '.json':'application/json' };
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/finanzas/data-bancos/antes.html' && ANTES) { res.writeHead(200, { 'Content-Type': TIPOS['.html'] }); return res.end(ANTES); }
  const p = path.join(ROOT, u);
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
});

(async () => {
  await new Promise(r => srv.listen(0, r));
  const BASE = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const errores = [];
  async function contexto(scopes) {
    const ctx = await browser.newContext({ acceptDownloads: true, timezoneId: 'America/Monterrey', locale: 'es-MX' });
    await ctx.addInitScript(s => localStorage.setItem('fts_suite_session', JSON.stringify({ token:'x.y.z', actor:'prueba', nombre:'Prueba Gate', scopes:s, exp: Math.floor(Date.now() / 1000) + 3600 })), scopes);
    await ctx.route('https://primary-production-5c3c.up.railway.app/webhook/**', async route => {
      const r = servidorFalso(new URL(route.request().url()).pathname, JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errores.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/status of 403/.test(m.text())) errores.push('console: ' + m.text()); });
    await page.setViewportSize({ width: 1280, height: 900 });
    return { ctx, page };
  }
  const quieto = async page => { await page.waitForFunction(() => !document.querySelector('header button.pri[disabled]') && window.__dataBancos, null, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(350); };
  const sinCuerpo = b => { const o = Object.assign({}, b); delete o.token; return JSON.stringify(o); };
  const foto = page => page.evaluate(() => {
    const q = s => (document.querySelector(s) || {}).outerHTML || '';
    return { filtros: q('.db-card'), barra: q('.db-toolbar'), tabla: q('.db-tblbox'), sumas: q('#sums'), nota: q('#cobertura'), sub: q('.db-sub'), mapa: q('details.db-mapa'),
      titulo: (document.querySelector('header h1') || {}).textContent, mas: q('#mas') };
  });

  // ═══ 1 · SIN el permiso: la pantalla de antes ═══
  conPermiso = false;
  let { ctx, page } = await contexto(['bancos_data:read']);
  check('hay versión anterior para comparar (git ' + REF_ANTES + ')', !!ANTES);
  pedidos.length = 0;
  await page.goto(BASE + '/finanzas/data-bancos/antes.html'); await quieto(page);
  await page.fill('#fTxt', 'sintetico 1'); await page.waitForTimeout(700); await page.click('#tbl thead th[data-k="monto"]'); await quieto(page);
  const fAntes = await foto(page), pAntes = pedidos.map(p => p.ruta + ' ' + sinCuerpo(p.b));
  pedidos.length = 0;
  await page.goto(BASE + '/finanzas/data-bancos/index.html'); await quieto(page);
  check('sin permiso: el selector de empresa NO existe en la página', await page.evaluate(() => !document.getElementById('fEmp') && !document.getElementById('btnEmp') && !/Empresa/.test(document.querySelector('.db-card').textContent)));
  check('sin permiso: 5 campos de filtro, como antes', (await page.$$('.db-filters > .db-f')).length === 5);
  await page.fill('#fTxt', 'sintetico 1'); await page.waitForTimeout(700); await page.click('#tbl thead th[data-k="monto"]'); await quieto(page);
  const fAhora = await foto(page), pAhora = pedidos.map(p => p.ruta + ' ' + sinCuerpo(p.b));
  check('sin permiso: los pedidos al servidor son idénticos a los de antes (' + pAntes.length + ')', pAntes.length >= 3 && JSON.stringify(pAntes) === JSON.stringify(pAhora), [pAntes.length, pAhora.length]);
  check('sin permiso: ningún pedido lleva `empresas`', pedidos.every(p => !('empresas' in p.b)));
  for (const k of ['filtros', 'barra', 'tabla', 'sumas', 'nota', 'sub', 'mapa', 'mas']) check('sin permiso: «' + k + '» se pinta idéntico a antes', fAntes[k] === fAhora[k] && fAntes[k].length > 0, [fAntes[k].length, fAhora[k].length]);
  check('sin permiso: el título sólo cambia en la versión', fAntes.titulo.replace(/V\d+\.\d+/, '') === fAhora.titulo.replace(/V\d+\.\d+/, '') && fAhora.titulo.includes(VER), [fAntes.titulo, fAhora.titulo]);
  check('sin permiso: no aparece ninguna cuenta de Chase', await page.evaluate(() => !/Chase/.test(document.getElementById('ctasMenu').textContent) && window.__dataBancos.CAT.every(c => c.banco !== 'Chase')));
  // descarga sin permiso: mismo pedido y mismo nombre que antes
  pedidos.length = 0; const [d0] = await Promise.all([page.waitForEvent('download'), page.click('#btnCsv')]);
  check('sin permiso: la descarga no pide empresas ni la columna Empresa', !('empresas' in pedidos[0].b) && !pedidos[0].b.cols.includes('emp') && !/sfts|llc/.test(d0.suggestedFilename()), d0.suggestedFilename());
  for (const w of [380, 760, 900, 1280]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(120); await page.screenshot({ path: `${OUT}/sin-permiso-${w}.png`, fullPage: true });
    check(`sin permiso · ${w}px sin scroll horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); }
  // si alguien fuerza el pedido sin permiso, el servidor lo niega y la pantalla lo dice (no se queda callada)
  const r403 = await page.evaluate(async () => { const r = await fetch('https://primary-production-5c3c.up.railway.app/webhook/fin/bancos-data', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ token:'x', empresas:['llc'] }) }); return [r.status, (await r.json()).error]; });
  check('sin permiso: pedir la LLC a mano → 403 EMPRESA_SIN_PERMISO', r403[0] === 403 && r403[1] === 'EMPRESA_SIN_PERMISO', r403);
  await ctx.close();

  // ═══ 2 · CON el permiso: entra en «sólo Servicios FTS» y todo sigue igual ═══
  conPermiso = true; pedidos.length = 0;
  ({ ctx, page } = await contexto(['bancos_data:read', 'suite:direccion']));
  await page.goto(BASE + '/finanzas/data-bancos/index.html'); await quieto(page);
  check('con permiso: el selector existe y es el primer campo', await page.evaluate(() => document.querySelector('.db-filters > .db-f').id === 'fEmp'));
  check('con permiso: al entrar, sólo Servicios FTS', (await page.textContent('#empLbl')) === 'Servicios FTS (México)' && await page.isChecked('#empMenu input[data-emp="sfts"]') && !(await page.isChecked('#empMenu input[data-emp="llc"]')));
  check('con permiso: el primer pedido NO lleva `empresas` (es el de siempre)', pedidos.length === 1 && !('empresas' in pedidos[0].b), pedidos.map(p => Object.keys(p.b)));
  await page.fill('#fTxt', 'sintetico 1'); await page.waitForTimeout(700); await page.click('#tbl thead th[data-k="monto"]'); await quieto(page);
  const fDir = await foto(page);
  for (const k of ['barra', 'tabla', 'sumas', 'nota', 'sub', 'mas']) check('con permiso, sólo Servicios FTS: «' + k + '» idéntico a la pantalla de antes', fDir[k] === fAntes[k], [fDir[k].length, fAntes[k].length]);
  check('con permiso, sólo Servicios FTS: sin columna Empresa y sin Chase', !(await page.$('#tbl thead th[data-k="emp"]')) && !/Chase/.test(await page.textContent('#ctasMenu')));
  await page.fill('#fTxt', ''); await page.waitForTimeout(700); await page.click('#tbl thead th[data-k="fecha"]'); await quieto(page);
  const sumaSfts = await page.$$eval('.db-sum', s => s.map(x => x.textContent));
  for (const w of [380, 760, 900, 1280]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(120); await page.screenshot({ path: `${OUT}/mexico-${w}.png`, fullPage: true });
    check(`sólo México · ${w}px sin scroll horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); }
  await page.setViewportSize({ width: 1280, height: 900 });

  // ═══ 3 · LAS DOS ═══
  pedidos.length = 0;
  await page.click('#btnEmp'); await page.check('#empMenu input[data-emp="llc"]'); await quieto(page); await page.click('h1');
  const ult = () => pedidos[pedidos.length - 1].b;
  check('las dos: el pedido lleva empresas ["sfts","llc"] y cuentas = todas', JSON.stringify(ult().empresas) === '["sfts","llc"]' && ult().cuentas === null, ult());
  check('las dos: etiqueta «Las dos empresas»', (await page.textContent('#empLbl')) === 'Las dos empresas');
  const menu = await page.textContent('#ctasMenu');
  check('las dos: aparecen Chase Cheques …1779 y Chase Tarjeta …9207', /Chase Cheques …1779/.test(menu) && /Chase Tarjeta …9207/.test(menu) && (await page.textContent('#ctasLbl')) === 'Todas (5)', await page.textContent('#ctasLbl'));
  check('las dos: columnas Empresa y Mes del estado a la vista', (await page.$$eval('#tbl thead th', t => t.map(x => x.getAttribute('data-k')))).join() === 'fecha,emp,monto,mon,desc,banco,cuenta,periodo');
  const filas = await page.$$eval('#tbl tbody tr', t => t.map(r => Array.from(r.children).map(c => c.textContent)));
  check('las dos: cada renglón dice su empresa y su moneda', filas.length === 92 && filas.every(f => /^(Servicios FTS|FTS LLC)$/.test(f[1]) && /^(MXN|USD)$/.test(f[3])), filas.length);
  check('las dos: Chase siempre es FTS LLC en USD; BBVA y Jeeves siempre Servicios FTS', filas.every(f => (f[5] === 'Chase') === (f[1] === 'FTS LLC') && (f[5] !== 'Chase' || f[3] === 'USD')));
  const cajas = await page.$$eval('.db-sum', s => s.map(x => ({ emp: x.getAttribute('data-emp'), mon: x.getAttribute('data-mon'), t: x.textContent })));
  check('las dos: tres totales, por empresa y moneda, lado a lado', cajas.map(c => c.emp + ':' + c.mon).join() === 'sfts:MXN,sfts:USD,llc:USD', cajas.map(c => c.emp + ':' + c.mon));
  check('las dos: los totales de Servicios FTS son los mismos números que viéndola sola', sumaSfts.length === 2 && sumaSfts.every(t => cajas.some(c => c.emp === 'sfts' && c.t.replace('Servicios FTS · ', '') === t)), [sumaSfts, cajas.map(c => c.t)]);
  check('las dos: dice que no hay gran total ni tipo de cambio, y no lo hay', /No hay gran total ni conversión/.test(await page.textContent('#nosuma')) && !/gran total:|total general/i.test(await page.textContent('#sums')));
  const netos = cajas.map(c => c.t.match(/Neto (.*)$/)[1]);
  check('las dos: pesos con signo de pesos y dólares como USD (nunca en el mismo número)', /^-?\$/.test(netos[0]) && /USD/.test(netos[1]) && /USD/.test(netos[2]), netos);
  check('las dos: la tarjeta muestra su fecha de corte', filas.some(f => f[6] === 'Tarjeta …9207' && /^\d{4}-\d{2} · corte 17\/\d{2}\/\d{4}$/.test(f[7])) && filas.filter(f => f[6] !== 'Tarjeta …9207').every(f => !/corte/.test(f[7])));
  check('las dos: el pago de cheques a la tarjeta lleva «Traspaso» en los dos lados y nada más', (await page.$$('.db-chip.tras')).length === 2 && filas.filter(f => /Traspaso$/.test(f[4])).map(f => f[6]).sort().join() === 'Cheques …1779,Tarjeta …9207');
  const nota = await page.textContent('#cobertura');
  check('las dos: la nota dice que la LLC es otra empresa, lo no validado y el corte', /FTS LLC es otra empresa, en dólares/.test(nota) && /no está validado/.test(nota) && /Tarjeta …9207: cortes 17\/\d{2}\/\d{4} → 17\/\d{2}\/\d{4}/.test(nota) && !/Chase no vive en esta base/.test(nota), nota.slice(0, 200));
  check('las dos: el sello dice de cuándo es cada empresa', /Servicios FTS: datos al .* · FTS LLC: último estado validado con corte al 17\/09\//.test(await page.textContent('#stamp')), await page.textContent('#stamp'));
  await page.click('#tbl thead th[data-k="emp"]'); await quieto(page);
  check('las dos: se puede ordenar por Empresa', ult().sort === 'emp');
  await page.click('#tbl thead th[data-k="fecha"]'); await quieto(page);
  // descargas
  pedidos.length = 0;
  const [dc] = await Promise.all([page.waitForEvent('download'), page.click('#btnCsv')]);
  check('las dos · CSV: el pedido lleva las dos empresas y la columna Empresa', JSON.stringify(pedidos[0].b.empresas) === '["sfts","llc"]' && pedidos[0].b.cols.includes('emp') && pedidos[0].b.cols.includes('mon'), pedidos[0].b.cols);
  check('las dos · CSV: el nombre dice qué empresas trae', /^data-bancos_\d{4}-01-01_\d{4}-\d{2}-\d{2}_sfts\+llc_todas\.csv$/.test(dc.suggestedFilename()), dc.suggestedFilename());
  const csv = fs.readFileSync(await dc.path(), 'utf8').replace(/^﻿/, '').split('\r\n').map(l => l.split(','));
  check('las dos · CSV: columnas Empresa y Moneda', csv[0][0] === 'Empresa' && csv[0].includes('Moneda') && csv.length - 1 === 92, csv[0]);
  const sc = {}; csv.slice(1).forEach(f => { const k = f[0] + '|' + f[csv[0].indexOf('Moneda')]; sc[k] = (sc[k] || 0) + c2(f[csv[0].indexOf('Monto')]); });
  const pant = {}; (await page.evaluate(() => window.__dataBancos.S && Array.from(document.querySelectorAll('.db-sum')).map(x => [x.getAttribute('data-emp'), x.getAttribute('data-mon'), x.textContent.match(/Neto (.*)$/)[1]])))
    .forEach(x => { pant[EMPN[x[0]] + '|' + x[1]] = c2(x[2].replace(/[^0-9.\-]/g, '')); });
  check('las dos · CSV: sus sumas por empresa y moneda = los netos de la pantalla, al centavo', JSON.stringify(Object.keys(sc).sort().map(k => [k, sc[k]])) === JSON.stringify(Object.keys(pant).sort().map(k => [k, pant[k]])), [sc, pant]);
  const [dx] = await Promise.all([page.waitForEvent('download'), page.click('#btnXlsx')]);
  const wb = XLSX.read(fs.readFileSync(await dx.path()), { cellDates: true }), hoja = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  check('las dos · Excel: Empresa y Moneda en su columna, Monto numérico', hoja[0][0] === 'Empresa' && hoja[0].includes('Moneda') && hoja.length - 1 === 92 && hoja.slice(1).every(f => typeof f[hoja[0].indexOf('Monto')] === 'number'), hoja[0]);
  const sx = {}; hoja.slice(1).forEach(f => { const k = f[0] + '|' + f[hoja[0].indexOf('Moneda')]; sx[k] = (sx[k] || 0) + c2(f[hoja[0].indexOf('Monto')]); });
  check('las dos · Excel: sus sumas = las del CSV y las de la pantalla', JSON.stringify(Object.keys(sx).sort().map(k => [k, sx[k]])) === JSON.stringify(Object.keys(sc).sort().map(k => [k, sc[k]])), sx);
  check('las dos · Excel: el corte de la tarjeta va escrito', hoja.slice(1).some(f => /\(corte \d{4}-\d{2}-17\)/.test(String(f[hoja[0].indexOf('Mes del estado')]))), hoja[0]);
  for (const w of [380, 760, 900, 1280]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(120); await page.screenshot({ path: `${OUT}/las-dos-${w}.png`, fullPage: true });
    check(`las dos · ${w}px sin scroll horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); }
  await page.setViewportSize({ width: 1280, height: 900 });
  // filtro de cuentas dentro de las dos
  await page.click('#btnCtas'); await page.uncheck('#ctasMenu input[data-cid="bbva-general-0011"]'); await quieto(page); await page.click('h1');
  check('las dos: quitar una cuenta manda la lista de las otras cuatro', Array.isArray(ult().cuentas) && ult().cuentas.length === 4 && ult().cuentas.includes('chase-tarjeta-9207'), ult().cuentas);

  // ═══ 4 · SÓLO LLC ═══
  await page.click('#btnEmp'); await page.uncheck('#empMenu input[data-emp="sfts"]'); await quieto(page); await page.click('h1');
  check('sólo LLC: el pedido lleva empresas ["llc"] y las cuentas arrancan en todas', JSON.stringify(ult().empresas) === '["llc"]' && ult().cuentas === null, ult());
  check('sólo LLC: la lista de cuentas son las dos de Chase', (await page.textContent('#ctasLbl')) === 'Todas (2)' && !/BBVA|Jeeves/.test(await page.textContent('#ctasMenu')));
  const cl = await page.$$eval('.db-sum', s => s.map(x => x.getAttribute('data-emp') + ':' + x.getAttribute('data-mon')));
  check('sólo LLC: un solo total, FTS LLC en USD', cl.join() === 'llc:USD', cl);
  check('sólo LLC: todas las filas son FTS LLC en USD', (await page.$$eval('#tbl tbody tr', t => t.map(r => r.children[1].textContent + r.children[3].textContent))).every(x => x === 'FTS LLCUSD'));
  check('sólo LLC: el sello no dice «datos al» de Servicios FTS', /^FTS LLC: último estado validado con corte al/.test(await page.textContent('#stamp')), await page.textContent('#stamp'));
  pedidos.length = 0; const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnCsv')]);
  check('sólo LLC · CSV: sólo la LLC, con su nombre de archivo', /_llc_todas\.csv$/.test(dl.suggestedFilename()) && fs.readFileSync(await dl.path(), 'utf8').split('\r\n').slice(1).every(l => l.startsWith('FTS LLC,')), dl.suggestedFilename());
  for (const w of [380, 760, 900, 1280]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(120); await page.screenshot({ path: `${OUT}/solo-llc-${w}.png`, fullPage: true });
    check(`sólo LLC · ${w}px sin scroll horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); }
  await page.setViewportSize({ width: 1280, height: 900 });

  // ═══ 5 · NINGUNA y de regreso ═══
  pedidos.length = 0;
  await page.click('#btnEmp'); await page.uncheck('#empMenu input[data-emp="llc"]'); await page.waitForTimeout(400);
  check('ninguna empresa: pide seleccionar una y no llama al servidor', /Selecciona al menos una empresa/.test(await page.textContent('#tbl tbody')) && pedidos.length === 0 && await page.isDisabled('#btnCsv') && (await page.$$('.db-sum')).length === 0, pedidos.length);
  await page.check('#empMenu input[data-emp="sfts"]'); await quieto(page); await page.click('h1');
  check('de regreso a sólo Servicios FTS: el pedido vuelve a ser el de siempre', !('empresas' in ult()) && ult().cuentas === null, Object.keys(ult()));
  check('de regreso: sin Chase, sin columna Empresa y con los totales de siempre', !/Chase/.test(await page.textContent('#ctasMenu')) && !(await page.$('#tbl thead th[data-k="emp"]')) && JSON.stringify(await page.$$eval('.db-sum', s => s.map(x => x.textContent))) === JSON.stringify(sumaSfts));
  check('de regreso: la nota vuelve a su texto de siempre', /Chase no vive en esta base/.test(await page.textContent('#cobertura')));
  check('versión visible = finanzas/version.json (' + VER + ')', (await page.textContent('#dbBadge')) === VER && VER === 'V1.17', await page.textContent('#dbBadge'));
  check('cero errores de consola en todo el recorrido', errores.length === 0, errores);

  console.log('\n─── Gate · Data Bancos · selector de empresa ───\n   ' + pass + '/' + (pass + fail) + ' checks · capturas en ' + OUT);
  if (fail) { console.log('\n   FALLOS:'); fallos.forEach(f => console.log('   ✗ ' + f)); } else console.log('   ✓ verde');
  await browser.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FALLO DEL GATE', e); process.exit(2); });
