#!/usr/bin/env node
// La suite se publica en dos orígenes: yinyo1.github.io/fts-suite/ y la raíz de un dominio
// propio. Comprueba que lo que antes dependía del prefijo '/fts-suite/' calcule la raíz bien
// en los dos:
//   · auth-suite.js: la salida por inactividad (30 min) regresa al lanzador DE ESE origen.
//   · diagnostico.html: PAGES_BASE apunta al sitio desde el que se abrió.
// Sin red: un servidor local sirve el repo con y sin prefijo; lo externo se aborta.
//   node tests/seguridad/raiz-suite.js
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const RAIZ = path.resolve(__dirname, '..', '..');
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json' };
let pasan = 0, fallan = 0;
const check = (n, c, info) => { if (c) { pasan++; console.log('  ✓', n); } else { fallan++; console.log('  ✗', n, info || ''); } };

// Página mínima que carga auth-suite.js por ruta RELATIVA, como las páginas reales.
const PAGINA = '<!doctype html><meta charset="utf-8"><body><button id="b">x</button><script src="../shared/auth-suite.js"></script></body>';

function servir(prefijo) {
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      let u = decodeURIComponent(q.url.split('?')[0]);
      if (prefijo) { if (!u.startsWith(prefijo + '/')) { r.writeHead(404); return r.end(); } u = u.slice(prefijo.length); }
      if (u === '/__prueba/pagina.html') { r.writeHead(200, { 'Content-Type': T['.html'] }); return r.end(PAGINA); }
      if (u.endsWith('/')) u += 'index.html';
      const p = path.join(RAIZ, u);
      if (!p.startsWith(RAIZ) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); r.end(fs.readFileSync(p));
    });
    s.listen(0, '127.0.0.1', () => res(s));
  });
}

(async () => {
  const browser = await chromium.launch();
  for (const [nombre, prefijo] of [['raíz del dominio (Cloudflare)', ''], ['bajo /fts-suite/ (GitHub Pages)', '/fts-suite']]) {
    console.log('\n▶ ' + nombre);
    const srv = await servir(prefijo);
    const base = 'http://127.0.0.1:' + srv.address().port + prefijo;
    const ctx = await browser.newContext();
    await ctx.route(u => !u.href.startsWith('http://127.0.0.1:'), r => r.abort());
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));

    // 1) salida por inactividad
    await page.clock.install();
    await page.goto(base + '/__prueba/pagina.html');
    await page.evaluate(() => localStorage.setItem('fts_session', JSON.stringify({ userId: 1, username: 'prueba', role: 'user', modulos: {}, loginTime: Date.now(), lastActivity: Date.now() })));
    await page.evaluate(() => FTSAuth.initActivityTracking());   // como lo hacen las páginas reales
    await page.click('#b');
    const nav = page.waitForURL(/index\.html/, { timeout: 10000 }).then(() => true, () => false);
    await page.clock.runFor(31 * 60 * 1000);
    const llego = await nav;
    check('a los 30 min regresa al lanzador de este origen (' + base + '/index.html)', llego && page.url().split('?')[0] === base + '/index.html', page.url());
    check('cero errores de JavaScript', errs.length === 0, errs.join(' | '));

    // 2) diagnostico.html: misma fórmula de PAGES_BASE que usa la página
    const html = fs.readFileSync(path.join(RAIZ, 'diagnostico.html'), 'utf8');
    const m = html.match(/const PAGES_BASE = (.+);/);
    check('diagnostico.html ya no trae yinyo1.github.io escrito a mano en PAGES_BASE', m && m[1].indexOf('yinyo1.github.io') < 0, m && m[1]);
    const p2 = await ctx.newPage();
    await p2.goto(base + '/diagnostico.html', { waitUntil: 'domcontentloaded' }).catch(() => {});
    const pb = await p2.evaluate(expr => { try { return eval(expr); } catch (e) { return 'ERR ' + e.message; } }, m[1]);
    check('PAGES_BASE = ' + base, pb === base, pb);
    await ctx.close(); srv.close();
  }
  await browser.close();
  console.log('\n' + pasan + ' pasan, ' + fallan + ' fallan');
  process.exit(fallan ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
