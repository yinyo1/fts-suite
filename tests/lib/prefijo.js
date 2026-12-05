// Precarga para correr las pruebas de navegador como si la suite viviera bajo un prefijo
// (GitHub Pages: yinyo1.github.io/fts-suite/) en vez de en la raíz de un dominio
// (Cloudflare Pages: suite.fulltechnologysystems.com/).
//
//   FTS_PREFIJO=/fts-suite node -r ./tests/lib/prefijo.js tests/seguridad/portal-login-dual.js
//
// Sin FTS_PREFIJO no hace nada. Con él:
//  · cada servidor http local sirve la suite SOLO bajo el prefijo; una petición fuera del
//    prefijo contesta 404, así una ruta absoluta '/shared/...' escrita a mano truena;
//  · cada page.goto() a 127.0.0.1/localhost se reescribe para entrar por el prefijo.
'use strict';
const PREFIJO = (process.env.FTS_PREFIJO || '').replace(/\/$/, '');
if (PREFIJO) {
  const http = require('http');
  const crear = http.createServer;
  http.createServer = function (...args) {
    const i = args.findIndex(a => typeof a === 'function');
    if (i >= 0) {
      const h = args[i];
      args[i] = function (req, res) {
        if (req.url === PREFIJO || req.url.startsWith(PREFIJO + '/') || req.url.startsWith(PREFIJO + '?')) {
          req.url = req.url.slice(PREFIJO.length) || '/';
          return h.call(this, req, res);
        }
        res.writeHead(404); res.end('fuera del prefijo ' + PREFIJO + ': ' + req.url);
      };
    }
    return crear.apply(this, args);
  };
  const conPrefijo = u => {
    try {
      const x = new URL(u);
      if ((x.hostname === '127.0.0.1' || x.hostname === 'localhost') && !x.pathname.startsWith(PREFIJO + '/')) {
        x.pathname = PREFIJO + x.pathname; return x.href;
      }
    } catch (e) {}
    return u;
  };
  const envolverPagina = p => { if (p && !p.__prefijo) { const g = p.goto.bind(p); p.goto = (u, o) => g(conPrefijo(u), o); p.__prefijo = true; } return p; };
  const envolverCtx = c => { if (c && !c.__prefijo) { const n = c.newPage.bind(c); c.newPage = async (...a) => envolverPagina(await n(...a)); c.on && c.on('page', envolverPagina); c.__prefijo = true; } return c; };
  const envolverBrowser = b => {
    const nc = b.newContext.bind(b); b.newContext = async (...a) => envolverCtx(await nc(...a));
    const np = b.newPage.bind(b); b.newPage = async (...a) => envolverPagina(await np(...a));
    return b;
  };
  const Module = require('module'); const cargar = Module._load;
  Module._load = function (req, ...rest) {
    const m = cargar.call(this, req, ...rest);
    if ((req === 'playwright' || req === 'playwright-core' || req === '@playwright/test') && m && m.chromium && !m.chromium.__prefijo) {
      const l = m.chromium.launch.bind(m.chromium);
      m.chromium.launch = async (...a) => envolverBrowser(await l(...a));
      m.chromium.__prefijo = true;
    }
    return m;
  };
  console.log('[prefijo] la suite se sirve bajo ' + PREFIJO + '/');
}
