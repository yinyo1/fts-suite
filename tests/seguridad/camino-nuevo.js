#!/usr/bin/env node
// fts-chats#28 · Camino viejo vs camino nuevo, en Chromium real. Todo interceptado: no toca
// Odoo ni n8n. Usuarios, tokens, PINs y empleados INVENTADOS.
//   node tests/seguridad/camino-nuevo.js
//   SHOTS_DIR=/tmp/x node tests/seguridad/camino-nuevo.js   (capturas a 380/760/900/1280)
'use strict';
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const RAIZ = path.resolve(__dirname, '..', '..');
const OUT = process.env.SHOTS_DIR || null; if (OUT) fs.mkdirSync(OUT, { recursive: true });
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json' };
const VIEJO = 'https://yinyo1.github.io', NUEVO = 'https://suite.fulltechnologysystems.com';
const PIN_BUENO = '4821', PIN_MALO = '3907';
const PUNTO = { latitude: 25.6889759, longitude: -100.2916779 };
const EMP = { id: 9101, name: 'Prueba Camino', department_id: 3, department_name: 'Operaciones' };
const EMP2 = { id: 9102, name: 'Otra Persona', department_id: 3, department_name: 'Operaciones' };
const R64 = n => String(n).repeat(64).slice(0, 64);

let pasan = 0, fallan = 0;
const check = (n, c, info) => { if (c) { pasan++; console.log('  ✓', n); } else { fallan++; console.log('  ✗', n, info || ''); } };
const seccion = n => console.log('\n▶ ' + n);
const pre = () => process.env.FTS_PREFIJO === undefined ? '/fts-suite' : process.env.FTS_PREFIJO.replace(/\/$/, '');
const esperar = async (fn, ms) => { for (let i = 0; i < (ms || 8000) / 100; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

async function fotos(page, nombre) {
  if (!OUT) return;
  for (const w of [380, 760, 900, 1280]) {
    await page.setViewportSize({ width: w, height: 860 }); await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT, nombre + '-' + w + '.png'), fullPage: true });
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`${nombre} a ${w}: sin scroll horizontal`, sw <= w, 'scrollWidth=' + sw);
  }
  await page.setViewportSize({ width: 380, height: 860 });
}

// o: { host, ruta, scopes, general, empleado_id, equipo (precargado), vencerPrimero, aprobar }
async function escenario(browser, nombre, o, fn) {
  seccion(nombre);
  const ctx = await browser.newContext({ viewport: { width: 380, height: 860 }, geolocation: PUNTO, permissions: ['geolocation'] });
  const log = [], consola = [], errs = [];
  const st = { renovar: 0, n: 0, aprobado: !o.general, empVencido: !!o.vencerPrimero };
  const pub = JSON.parse(fs.readFileSync(path.join(RAIZ, 'shared/public-config.json'), 'utf8'));
  pub.n8n_url = 'https://n8n.prueba.local';
  await ctx.addInitScript(eq => {
    localStorage.setItem('ops_demo_mode', '0'); localStorage.setItem('ops_n8n_url', 'https://n8n.prueba.local');
    if (eq) localStorage.setItem('fts_dispositivo', JSON.stringify(eq));
  }, o.equipo || null);
  await ctx.route(o.host + '/**', r => {
    const u = new URL(r.request().url()); const p0 = pre(); const crudo = decodeURIComponent(u.pathname);
    if (p0 && !crudo.startsWith(p0 + '/')) return r.fulfill({ status: 404, body: '' });
    const p = path.join(RAIZ, crudo.slice(p0.length));
    if (!p.startsWith(RAIZ) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ status: 200, contentType: T[path.extname(p)] || 'application/octet-stream', body: fs.readFileSync(p) });
  });
  await ctx.route('https://api.github.com/**', r => { log.push({ url: r.request().url(), body: {} }); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pub) }); });
  await ctx.route('https://raw.githubusercontent.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pub) }));
  await ctx.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const usuario = () => ({ username: 'cuenta.prueba', nombre: 'Cuenta Prueba', empleado_id: o.general ? null : (o.empleado_id || EMP.id), scopes: o.scopes || [] });
  const n8n = async r => {
    const url = r.request().url(), body = JSON.parse(r.request().postData() || '{}');
    const ruta = new URL(url).pathname;
    log.push({ url: ruta, body });
    const res = (s, x) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(x) });
    if (ruta === '/webhook/auth/suite-login') return res(200, { ok: true, token: 'LOGIN.TOKEN.8H', actor: 'cuenta.prueba', nombre: 'Cuenta Prueba', scopes: o.scopes || [], exp: Math.floor(Date.now() / 1000) + 28800 });
    if (ruta === '/webhook/auth/suite-dispositivo') {
      if (body.accion === 'registrar') return res(200, { ok: true, dispositivo_id: 'dsp-1', estado: o.general ? 'pendiente' : 'aprobado', tipo: o.general ? 'kiosko_general' : 'personal', refresh: R64('a'), vence_en: '2027-03-05' });
      if (body.accion === 'renovar') {
        st.renovar++;
        await new Promise(x => setTimeout(x, 150));
        if (!st.aprobado) return res(403, { ok: false, error: 'EQUIPO_PENDIENTE' });
        st.n++;
        return res(200, { ok: true, token: 'DSP.TOKEN.' + st.n, expira_en: 3600, refresh: R64(String(st.n)), dispositivo_id: 'dsp-1', tipo: o.general ? 'kiosko_general' : 'personal', vence_en: '2027-03-05', usuario: usuario() });
      }
      if (body.accion === 'listar') return res(200, { ok: true, equipos: [{ id: 'dsp-9', username: 'fts.mexico', nombre_equipo: 'Tablet caseta L6', tipo: 'kiosko_general', estado: 'pendiente', creado_en: '2026-12-05T13:00:00Z', vence_en: '2027-03-05T13:00:00Z' }] });
      if (body.accion === 'aprobar') return res(200, { ok: true, dispositivo_id: body.dispositivo_id, estado: 'aprobado', aprobado_por: 'cuenta.prueba' });
      return res(400, { ok: false, error: 'ACCION_INVALIDA' });
    }
    if (ruta === '/webhook/kiosk/empleados') {
      if (body.token && st.empVencido) { st.empVencido = false; return res(401, { success: false, codigo: 'SESION_VENCIDA', mensaje: 'Tu sesión venció.' }); }
      if (body.token) return res(200, { empleados: o.general ? [EMP, EMP2] : [EMP], total: o.general ? 2 : 1, camino: o.general ? 'general' : 'propio' });
      return res(200, { empleados: [Object.assign({ pin: PIN_BUENO }, EMP), Object.assign({ pin: '1111' }, EMP2)], total: 2 });
    }
    if (ruta === '/webhook/kiosk/sos') return res(200, { sos: [] });
    if (ruta === '/webhook/kiosk/estado-empleado') return res(200, { estado: 'sin_registro' });
    if (ruta === '/webhook/kiosk/checkin') {
      if (body.tipo === 'verificar_pin') {
        if (body.pin === PIN_BUENO) return res(200, { success: false, codigo_error: 'PIN_VERIFICADO', pin_verificado: true, mensaje: 'PIN correcto.' });
        return res(401, { success: false, codigo_error: 'PIN_INCORRECTO', error_msg: 'PIN incorrecto. Intenta de nuevo.', mensaje: 'PIN incorrecto. Intenta de nuevo.', pin_verificado: false });
      }
      return res(200, { success: true, accion_valida: true, attendance_id: 1 });
    }
    if (ruta === '/webhook/incidencias/crear-olvido-checkout') {
      if (body.pin !== PIN_BUENO) return res(401, { success: false, codigo: 'PIN_INCORRECTO', mensaje: 'PIN incorrecto. Intenta de nuevo.' });
      return res(200, { success: true, id_interno: 'INC-PRUEBA' });
    }
    if (ruta === '/webhook/panel/derivar-roles') return res(200, { success: true, roles_derivados: [] });
    if (ruta === '/webhook/miperfil/incidencias') return res(body.token ? 200 : 401, body.token ? { ok: true, empleado_id: EMP.id, total: 1, incidencias: [{ id_interno: 'INC-1', empleado_id: EMP.id, tipo: 'olvido_entrada', status: 'pendiente_supervisor', fecha_creacion: new Date().toISOString(), propuestas: [] }] } : { ok: false, codigo: 'SESION_REQUERIDA' });
    return res(200, {});
  };
  await ctx.route('https://n8n.prueba.local/**', n8n);
  await ctx.route('https://primary-production-5c3c.up.railway.app/**', n8n);
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => consola.push(m.text()));
  if (o.preparar) await o.preparar(ctx);
  await page.goto(o.host + pre() + o.ruta);
  try { await fn(page, log, st); } catch (e) { check('el escenario terminó sin excepción', false, e.message.split('\n')[0]); }
  check('cero errores de JavaScript', errs.length === 0, errs.join(' | '));
  check('ni el PIN ni el refresh salen en la consola', !consola.some(t => t.indexOf(PIN_BUENO) >= 0 || t.indexOf(PIN_MALO) >= 0 || t.indexOf(R64('a')) >= 0));
  await ctx.close();
}

const llamadas = (log, ruta) => log.filter(x => x.url === ruta);
const kioskoListo = page => page.waitForFunction(() => typeof K !== 'undefined' && K.empleadosState === 'ok', null, { timeout: 15000 });
async function teclear(page, pin) {
  await page.evaluate(() => { K.seleccionado = K.empleados[0]; K.tipo = 'entrada'; K.pin = ''; showScreen('ks-verify'); });
  for (const d of pin) await page.click(`.kiosk-pin-btn >> text="${d}"`);
  await page.click('#ksPinOkBtn');
}
function cstHHMM(menosMin) { const d = new Date(Date.now() - 6 * 3600e3 - menosMin * 60e3); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); }
function utcOdoo(menosHoras) { return new Date(Date.now() - menosHoras * 3600e3).toISOString().slice(0, 19).replace('T', ' '); }
async function olvidoCheckout(page, pin) {
  await page.evaluate(c => {
    window._estadoActual = { registro_abierto: { id: 777, check_in: c } }; window._empleadoActual = K.empleados[0];
    mostrarModalOlvideCheckout(window._estadoActual, window._empleadoActual);
  }, utcOdoo(4));
  await page.fill('#horaEstimadaSalida', cstHHMM(60));
  if (pin !== null) await page.fill('#pinOlvideCheckout', pin);
  await page.fill('#motivoOlvideCheckout', 'Se me olvidó checar al salir de la planta');
}

(async () => {
  const browser = await chromium.launch();

  // ─── CAMINO VIEJO (github.io): igual que hoy ───
  await escenario(browser, 'VIEJO · kiosko sin pantalla de entrada y sin token', { host: VIEJO, ruta: '/operaciones/kiosk/index.html' }, async (page, log) => {
    await kioskoListo(page);
    check('no aparece la pantalla de entrada', !(await page.$('#fts-equipo-login')));
    check('kiosk/empleados sin token', llamadas(log, '/webhook/kiosk/empleados').every(x => !x.body.token));
    check('ninguna llamada a auth/suite-dispositivo', llamadas(log, '/webhook/auth/suite-dispositivo').length === 0);
    await teclear(page, PIN_MALO);
    await esperar(async () => llamadas(log, '/webhook/kiosk/checkin').length >= 1); await page.waitForTimeout(400);
    const ch = llamadas(log, '/webhook/kiosk/checkin');
    check('PIN malo: una sola llamada y es verificar_pin (nunca escribe)', ch.length === 1 && ch[0].body.tipo === 'verificar_pin', JSON.stringify(ch.map(x => x.body.tipo)));
    check('verificar_pin sin token', !ch[0].body.token);
    check('el 401 con JSON no se reintenta ni cae al PIN local: muestra el mensaje', /PIN incorrecto/.test(await page.textContent('#pin-status')));
  });

  await escenario(browser, 'VIEJO · «Olvidé checar salida» pide PIN y lo manda; un PIN malo no se reintenta', { host: VIEJO, ruta: '/operaciones/kiosk/index.html' }, async (page, log) => {
    await kioskoListo(page);
    await olvidoCheckout(page, null);
    await fotos(page, 'viejo-olvido-checkout');
    await page.click('#btnGuardarOlvideCheckout');
    check('sin PIN no se envía', /PIN de 4 dígitos/.test(await page.textContent('#errOlvideCheckout')) && llamadas(log, '/webhook/incidencias/crear-olvido-checkout').length === 0);
    await page.fill('#pinOlvideCheckout', PIN_MALO);
    await page.click('#btnGuardarOlvideCheckout');
    await esperar(async () => llamadas(log, '/webhook/incidencias/crear-olvido-checkout').length >= 1, 10000); await page.waitForTimeout(800);
    const c = llamadas(log, '/webhook/incidencias/crear-olvido-checkout');
    check('una sola llamada (el «PIN incorrecto» no cuenta tres veces)', c.length === 1, c.length);
    check('manda el PIN, sin token', c[0] && c[0].body.pin === PIN_MALO && !c[0].body.token);
  });

  // ─── CAMINO NUEVO ───
  await escenario(browser, 'NUEVO · kiosko general: pide entrar, nace pendiente, y al aprobarlo arranca sin PINs', { host: NUEVO, ruta: '/operaciones/kiosk/index.html', general: true, scopes: ['kiosko:general'] }, async (page, log, st) => {
    await page.waitForSelector('#fts-equipo-login', { timeout: 15000 });
    check('sin sesión de equipo no se pide la lista de empleados', llamadas(log, '/webhook/kiosk/empleados').length === 0);
    await fotos(page, 'nuevo-entrar');
    await page.fill('#fts-equipo-login input[name=u]', 'fts.mexico');
    await page.fill('#fts-equipo-login input[name=p]', 'contrasena-inventada');
    await page.fill('#fts-equipo-login input[name=n]', 'Tablet caseta L6');
    await page.click('#fts-equipo-login button[type=submit]');
    check('dice que el equipo espera aprobación', await esperar(async () => /esperando aprobación/.test(await page.textContent('#fts-equipo-login [data-msg]'))));
    await fotos(page, 'nuevo-pendiente');
    const reg = llamadas(log, '/webhook/auth/suite-dispositivo').find(x => x.body.accion === 'registrar');
    check('registrar lleva el token del login y el nombre del equipo', reg && reg.body.token === 'LOGIN.TOKEN.8H' && reg.body.nombre_equipo === 'Tablet caseta L6');
    check('la contraseña no se guarda en el navegador', await page.evaluate(() => JSON.stringify(localStorage).indexOf('contrasena-inventada') < 0));
    check('el token de 8 h del login no se queda', await page.evaluate(() => !localStorage.getItem('fts_suite_session')));
    st.aprobado = true;
    await page.click('#fts-equipo-login [data-reintentar]');
    await kioskoListo(page);
    const emp = llamadas(log, '/webhook/kiosk/empleados');
    check('kiosk/empleados con el token del equipo', emp.length >= 1 && emp.every(x => x.body.token && x.body.token.indexOf('DSP.TOKEN.') === 0));
    check('la lista no trae PINs', await page.evaluate(() => K.empleados.every(e => !('pin' in e))));
  });

  const EQ_PERSONAL = { dispositivo_id: 'dsp-1', tipo: 'personal', estado: 'aprobado', refresh: R64('a'), token: null, exp: 0 };
  await escenario(browser, 'NUEVO · token vencido: renueva una vez y repite la llamada', { host: NUEVO, ruta: '/operaciones/kiosk/index.html', scopes: ['kiosko:propio'], equipo: EQ_PERSONAL, vencerPrimero: true }, async (page, log, st) => {
    await kioskoListo(page);
    const emp = llamadas(log, '/webhook/kiosk/empleados');
    check('dos llamadas: la vencida y la repetida', emp.length === 2, emp.length);
    check('la repetida lleva un token nuevo', emp[1] && emp[0].body.token !== emp[1].body.token);
    check('dos renovaciones (arranque + forzada)', st.renovar === 2, st.renovar);
    check('el refresh rotó en el almacén', await page.evaluate(() => JSON.parse(localStorage.getItem('fts_dispositivo')).refresh !== 'a'.repeat(64)));
  });

  await escenario(browser, 'NUEVO · PIN malo con token: no hay respaldo local; olvido con token y PIN', { host: NUEVO, ruta: '/operaciones/kiosk/index.html', scopes: ['kiosko:propio'], equipo: EQ_PERSONAL }, async (page, log) => {
    await kioskoListo(page);
    await teclear(page, PIN_MALO);
    await esperar(async () => llamadas(log, '/webhook/kiosk/checkin').length >= 1); await page.waitForTimeout(400);
    const ch = llamadas(log, '/webhook/kiosk/checkin');
    check('una sola verificar_pin, con token', ch.length === 1 && ch[0].body.tipo === 'verificar_pin' && /^DSP\./.test(ch[0].body.token));
    check('rechazado por el servidor', /PIN incorrecto/.test(await page.textContent('#pin-status')));
    await olvidoCheckout(page, PIN_BUENO);
    await page.click('#btnGuardarOlvideCheckout');
    await esperar(async () => llamadas(log, '/webhook/incidencias/crear-olvido-checkout').length >= 1, 10000);
    const c = llamadas(log, '/webhook/incidencias/crear-olvido-checkout')[0];
    check('el olvido lleva token y PIN', c && /^DSP\./.test(c.body.token) && c.body.pin === PIN_BUENO);
    check('estado-empleado NO recibe el token (no lo verifica)', llamadas(log, '/webhook/kiosk/estado-empleado').every(x => !x.body.token));
  });

  await escenario(browser, 'NUEVO · dos pestañas pidiendo token a la vez: una sola renovación', { host: NUEVO, ruta: '/operaciones/kiosk/equipos.html', scopes: ['kiosko:aprobar_equipo', 'miperfil:propio'], equipo: EQ_PERSONAL }, async (page, log, st) => {
    await page.waitForFunction(() => window.SesionEquipo);
    await page.evaluate(() => { var s = JSON.parse(localStorage.getItem('fts_dispositivo')); s.token = null; s.exp = 0; localStorage.setItem('fts_dispositivo', JSON.stringify(s)); });
    const antes = st.renovar;
    const p2 = await page.context().newPage();
    await p2.goto(NUEVO + pre() + '/operaciones/kiosk/equipos.html');
    await p2.waitForFunction(() => window.SesionEquipo);
    await Promise.all([page.evaluate(() => SesionEquipo.token()), p2.evaluate(() => SesionEquipo.token())]);
    check('una sola renovación para las dos', st.renovar - antes <= 1, st.renovar - antes);
    await p2.close();
  });

  await escenario(browser, 'NUEVO · aprobar equipos: lista y aprueba con el token', { host: NUEVO, ruta: '/operaciones/kiosk/equipos.html', scopes: ['kiosko:aprobar_equipo', 'miperfil:propio'], equipo: EQ_PERSONAL }, async (page, log) => {
    await page.waitForSelector('.eq', { timeout: 10000 });
    check('muestra el equipo pendiente', /Tablet caseta L6/.test(await page.textContent('#lista')));
    await fotos(page, 'nuevo-equipos');
    await page.click('button[data-a=aprobar]');
    check('aprobar manda token y dispositivo', await esperar(async () => llamadas(log, '/webhook/auth/suite-dispositivo').some(x => x.body.accion === 'aprobar' && x.body.dispositivo_id === 'dsp-9' && /^DSP\./.test(x.body.token))));
  });

  await escenario(browser, 'NUEVO · Mi Perfil sin miperfil:propio no abre', { host: NUEVO, ruta: '/shared/mi-perfil/index.html', scopes: ['kiosko:propio'], equipo: EQ_PERSONAL }, async (page, log) => {
    await page.waitForSelector('#fts-equipo-login', { timeout: 10000 });
    await page.fill('#fts-equipo-login input[name=u]', 'cuenta.prueba');
    await page.fill('#fts-equipo-login input[name=p]', 'x');
    await page.fill('#fts-equipo-login input[name=n]', 'Mi celular');
    await page.click('#fts-equipo-login button[type=submit]');
    check('explica que falta el permiso', await esperar(async () => /miperfil:propio/.test(await page.textContent('#fts-equipo-login [data-msg]'))));
    check('no pidió la lista de empleados', llamadas(log, '/webhook/kiosk/empleados').length === 0);
  });

  await escenario(browser, 'NUEVO · Mi Perfil con miperfil:propio: lista con token y sólo la persona', { host: NUEVO, ruta: '/shared/mi-perfil/index.html', scopes: ['miperfil:propio', 'kiosko:propio'], equipo: EQ_PERSONAL }, async (page, log) => {
    check('pide la lista con token', await esperar(async () => llamadas(log, '/webhook/kiosk/empleados').some(x => /^DSP\./.test(x.body.token))));
    check('sin pantalla de entrada', !(await page.$('#fts-equipo-login')));
    await fotos(page, 'nuevo-mi-perfil');
  });

  await escenario(browser, 'NUEVO · Mis incidencias lee del servidor, no de GitHub', {
    host: NUEVO, ruta: '/shared/mi-perfil/mis-incidencias/index.html', scopes: ['miperfil:propio'],
    equipo: Object.assign({}, EQ_PERSONAL, { usuario: { username: 'cuenta.prueba', nombre: 'Cuenta Prueba', empleado_id: EMP.id, scopes: ['miperfil:propio'] } }),
    preparar: ctx => ctx.addInitScript(id => sessionStorage.setItem('fts_mi_perfil_session', JSON.stringify({ empleado_id: id, empleado_nombre: 'Prueba Camino', loginTime: Date.now(), lastActivity: Date.now() })), EMP.id)
  }, async (page, log) => {
    check('llama a miperfil/incidencias con token', await esperar(async () => llamadas(log, '/webhook/miperfil/incidencias').some(x => /^DSP\./.test(x.body.token))));
    check('no lee el archivo de incidencias de GitHub', !log.some(x => /incidencias-asistencia/.test(x.url)));
  });

  await escenario(browser, 'VIEJO · Mis incidencias sigue leyendo como hoy', {
    host: VIEJO, ruta: '/shared/mi-perfil/mis-incidencias/index.html',
    preparar: ctx => ctx.addInitScript(id => sessionStorage.setItem('fts_mi_perfil_session', JSON.stringify({ empleado_id: id, empleado_nombre: 'Prueba Camino', loginTime: Date.now(), lastActivity: Date.now() })), EMP.id)
  }, async (page, log) => {
    check('lee el archivo de GitHub', await esperar(async () => log.some(x => /incidencias-asistencia/.test(x.url))));
    check('no llama a miperfil/incidencias', llamadas(log, '/webhook/miperfil/incidencias').length === 0);
  });

  await browser.close();
  console.log(`\n${pasan} pasan, ${fallan} fallan`);
  process.exit(fallan ? 1 : 0);
})();
