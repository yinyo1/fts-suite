#!/usr/bin/env node
// fts-chats#28 · Puente: la cuenta personal (SuiteAuth) abre Operaciones, Seguridad, Ingeniería y PMO
// sin volver a entrar, con permisos que salen de los scopes del token (<modulo>:acceso / <modulo>:<sub>).
// La sesión de la entrada anterior manda si existe; el puente nunca es master (Config, Hatch fuera);
// el lanzador no lo usa (decide por scopes). Cuentas ZZ inventadas, sin red real.
//   node tests/seguridad/puente-cuenta-personal.js
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const { check, seccion, fin } = require('../nomina-usa/lib/t');
const RAIZ = path.resolve(__dirname, '..', '..');
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const PUENTE = ['operaciones:acceso', 'operaciones:kiosk', 'operaciones:dashboard', 'operaciones:planeacion', 'operaciones:incidencias', 'operaciones:supervisor',
  'seguridad:acceso', 'seguridad:instructor', 'seguridad:empleado', 'seguridad:iperc', 'ingenieria:acceso', 'ingenieria:analisis_estructural'];
const FELIPE = ['rentabilidad:read', 'chats:usar', 'chats:residente', 'miperfil:propio', 'kiosko:propio', 'planeacion:confirmar', 'planeacion:editar'].concat(PUENTE);
const DIRECCION = ['comercial:read', 'suite:direccion'];

function servir() { return new Promise(res => { const s = http.createServer((q, r) => { let p = path.join(RAIZ, decodeURIComponent(q.url.split('?')[0]));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(RAIZ) || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); r.end(fs.readFileSync(p)); }); s.listen(0, '127.0.0.1', () => res(s)); }); }
const suite = (actor, scopes, expEn) => `localStorage.setItem('fts_suite_session', JSON.stringify({token:'x.y.z',actor:'${actor}',nombre:'${actor.toUpperCase()}',empleado_id:900100,scopes:${JSON.stringify(scopes)},exp:${Math.floor(Date.now() / 1000) + (expEn == null ? 3600 : expEn)}}));`;

(async () => {
  const srv = await servir(), base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch(), errs = [];
  async function ir(init, ruta) {
    const ctx = await browser.newContext({ viewport: { width: 380, height: 860 } });
    await ctx.route(/^https:\/\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"users":[]}' }));
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage(); page.on('dialog', d => d.accept());
    page.on('pageerror', e => errs.push(ruta + ': ' + e.message));
    await page.goto(base + ruta, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(700);
    return { ctx, page, url: page.url() };
  }
  const sigue = (url, ruta) => url.indexOf(ruta) >= 0;

  seccion('Cuenta personal de Felipe (sin PMO)');
  let r = await ir(suite('zz.felipe', FELIPE), '/operaciones/index.html');
  check('Operaciones abre sin volver a entrar', sigue(r.url, '/operaciones/index.html'), r.url);
  const ses = await r.page.evaluate(() => { const s = FTSAuth.getSession(); return { origen: s && s.origen, role: s && s.role, kiosk: FTSAuth.canAccess('operaciones', 'kiosk'), master: FTSAuth.isMaster(), finanzas: FTSAuth.canAccess('finanzas') }; });
  check('la sesión es del puente, rol user, no master', ses.origen === 'cuenta_personal' && ses.role === 'user' && ses.master === false, JSON.stringify(ses));
  check('canAccess por scopes: kiosk sí, finanzas no', ses.kiosk === true && ses.finanzas === false, JSON.stringify(ses));
  await r.ctx.close();
  for (const ruta of ['/seguridad/index.html', '/ingenieria/index.html', '/operaciones/incidencias/index.html', '/seguridad/iperc/index.html']) {
    r = await ir(suite('zz.felipe', FELIPE), ruta); check(ruta + ' abre', sigue(r.url, ruta), r.url); await r.ctx.close();
  }
  // PMO hoy abre con CUALQUIER sesión de la entrada anterior (pmo/index.html: «cualquier usuario,
  // temporal»). El puente no lo cambia: quien abre un módulo por el puente también abre PMO, igual
  // que con su usuario anterior. La TARJETA del lanzador sí exige pmo:acceso (ver lanzador-cuenta-personal).
  r = await ir(suite('zz.felipe', FELIPE), '/pmo/index.html');
  check('PMO se comporta como con la entrada anterior (abre con cualquier sesión)', sigue(r.url, '/pmo/index.html'), r.url); await r.ctx.close();
  r = await ir(suite('zz.felipe', FELIPE), '/index.html');
  const tarjeta = await r.page.evaluate(() => suiteTarjeta(SUITE_TARJETAS.filter(d => d.cardId === 'card-pmo')[0], JSON.parse(localStorage.getItem('fts_suite_session')).scopes));
  check('pero la tarjeta PMO del lanzador no se le ofrece sin pmo:acceso', tarjeta === null, String(tarjeta)); await r.ctx.close();
  r = await ir(suite('zz.felipe', FELIPE), '/hatch/index.html');
  const hatch = await r.page.evaluate(() => window.FTSAuth ? FTSAuth.isMaster() : null);
  check('Hatch no es master con el puente', hatch === false, String(hatch)); await r.ctx.close();

  seccion('Dirección (suite:direccion abre los cuatro)');
  r = await ir(suite('zz.direccion', DIRECCION), '/pmo/index.html');
  check('PMO abre', sigue(r.url, '/pmo/index.html'), r.url);
  const subs = await r.page.evaluate(() => ['operaciones', 'seguridad', 'ingenieria', 'pmo'].map(m => FTSAuth.canAccess(m)).concat([FTSAuth.canAccess('seguridad', 'iperc'), FTSAuth.canAccess('operaciones', 'supervisor')]));
  check('los cuatro módulos y sus submódulos', subs.every(Boolean), JSON.stringify(subs));
  check('Dirección tampoco es master', await r.page.evaluate(() => FTSAuth.isMaster()) === false); await r.ctx.close();

  seccion('Lo que el puente NO abre');
  r = await ir(suite('zz.comercial', ['comercial:read', 'chats:usar']), '/operaciones/index.html');
  check('cuenta sin scopes de módulo: Operaciones regresa al lanzador', !sigue(r.url, '/operaciones/'), r.url); await r.ctx.close();
  r = await ir(suite('zz.felipe', FELIPE, -60), '/operaciones/index.html');
  check('token vencido: Operaciones regresa al lanzador', !sigue(r.url, '/operaciones/'), r.url); await r.ctx.close();
  r = await ir(suite('zz.direccion', DIRECCION), '/index.html');
  check('en el lanzador FTSAuth no toma el puente', await r.page.evaluate(() => FTSAuth.getSession() === null)); await r.ctx.close();

  seccion('La entrada anterior manda');
  const vieja = `localStorage.setItem('fts_session', JSON.stringify({userId:'zz9',username:'zz.anterior',nombre:'ZZ Anterior',role:'user',modulos:{seguridad:{acceso:true}},loginTime:Date.now(),lastActivity:Date.now()}));`;
  r = await ir(suite('zz.direccion', DIRECCION) + vieja, '/seguridad/index.html');
  const v = await r.page.evaluate(() => { const s = FTSAuth.getSession(); return { u: s.username, origen: s.origen || null, ops: FTSAuth.canAccess('operaciones') }; });
  check('con sesión anterior viva se usa ésa (sin mezclar)', v.u === 'zz.anterior' && v.origen === null && v.ops === false, JSON.stringify(v));
  await r.ctx.close();

  seccion('Salir desde un módulo abierto por el puente');
  r = await ir(suite('zz.felipe', FELIPE), '/operaciones/index.html');
  const out = await r.page.evaluate(() => { FTSAuth.logout(); return { suite: localStorage.getItem('fts_suite_session'), ses: FTSAuth.getSession() }; });
  check('cierra también la cuenta personal', out.suite === null && out.ses === null, JSON.stringify(out)); await r.ctx.close();

  check('sin errores de página', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close(); srv.close(); fin();
})().catch(e => { console.error(e); process.exit(1); });
