// ═══ FTS Suite · sesión de equipo, lado navegador (fts-chats#28) ═══
//
// Sólo se usa en el CAMINO NUEVO (shared/camino.js). En el camino viejo nada de esto corre.
//
//   1. Entrar: usuario y contraseña → auth/suite-login (SuiteAuth) → con ese token se REGISTRA
//      el equipo en auth/suite-dispositivo y el servidor devuelve un refresh de 90 días.
//      El token de 8 h del login se tira en el acto: el equipo vive del refresh.
//   2. Cada llamada lleva un JWT de 1 h (con el id del equipo, `dsp`). Cuando vence se pide
//      otro con el refresh, y el refresh ROTA: el viejo deja de servir. Un refresh viejo que
//      vuelve a llegar al servidor revoca el equipo completo (alguien lo copió).
//   3. Un equipo de kiosko general (fts.mexico) nace PENDIENTE: no funciona hasta que lo
//      apruebe alguien con kiosko:aprobar_equipo (Esteban o Ana Acevedo).
//
// Dos pestañas renovando a la vez gastarían el mismo refresh dos veces y la segunda revocaría
// el equipo: por eso la renovación va bajo navigator.locks y relee el almacén antes de pedir.
//
// Lo que se guarda (localStorage 'fts_dispositivo'): id del equipo, tipo, estado, refresh,
// el JWT de 1 h y los datos visibles del usuario. Nunca la contraseña ni el PIN.

(function (G) {
  'use strict';
  var LLAVE = 'fts_dispositivo';
  var N8N_DEFAULT = 'https://primary-production-5c3c.up.railway.app';
  var RUTA = '/webhook/auth/suite-dispositivo';
  var MARGEN_S = 60;

  function base() {
    var u = null;
    try { u = G.localStorage.getItem('ops_n8n_url') || G.localStorage.getItem('n8n_url'); } catch (e) {}
    return String(u || N8N_DEFAULT).replace(/\/$/, '');
  }
  function leer() { try { var s = JSON.parse(G.localStorage.getItem(LLAVE) || 'null'); return (s && typeof s === 'object') ? s : null; } catch (e) { return null; } }
  function guardar(s) { try { G.localStorage.setItem(LLAVE, JSON.stringify(s)); return true; } catch (e) { return false; } }
  function borrar() { try { G.localStorage.removeItem(LLAVE); } catch (e) {} }
  function ahora() { return Math.floor(Date.now() / 1000); }

  async function post(cuerpo) {
    var res, data = null;
    try {
      res = await G.fetch(base() + RUTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    } catch (e) { return { ok: false, error: 'SIN_RED', red: true }; }
    try { data = await res.json(); } catch (e) { data = null; }
    if (!data || typeof data !== 'object') return { ok: false, error: res.status >= 500 ? 'SERVIDOR' : 'RESPUESTA_INVALIDA', red: res.status >= 500 };
    return data;
  }

  // Errores que significan «este equipo ya no tiene sesión»: se borra y se vuelve a entrar.
  var MUERTOS = ['REFRESH_INVALIDO', 'REFRESH_REUSADO', 'EQUIPO_REVOCADO', 'EQUIPO_VENCIDO', 'USUARIO_REVOCADO', 'USUARIO_INACTIVO', 'SCOPES_CAMBIARON', 'SCOPES_INCOMPATIBLES'];

  async function renovarSinCandado() {
    var s = leer();
    if (!s || !s.refresh) return { ok: false, error: 'SIN_EQUIPO' };
    if (s.token && Number(s.exp) - MARGEN_S > ahora()) return { ok: true, token: s.token, sesion: s };
    var r = await post({ accion: 'renovar', refresh: s.refresh });
    if (r && r.ok === true && r.token) {
      var n = {
        dispositivo_id: r.dispositivo_id, tipo: r.tipo, estado: 'aprobado', refresh: r.refresh, vence_en: r.vence_en,
        token: r.token, exp: ahora() + (Number(r.expira_en) || 3600),
        usuario: r.usuario || null, nombre_equipo: s.nombre_equipo || ''
      };
      guardar(n);
      return { ok: true, token: n.token, sesion: n };
    }
    var err = (r && r.error) || 'DESCONOCIDO';
    if (err === 'EQUIPO_PENDIENTE') { s.estado = 'pendiente'; guardar(s); return { ok: false, error: err, pendiente: true, sesion: s }; }
    if (MUERTOS.indexOf(err) >= 0) borrar();
    return { ok: false, error: err, red: !!(r && r.red) };
  }

  async function renovar() {
    if (G.navigator && G.navigator.locks && G.navigator.locks.request) {
      return G.navigator.locks.request(LLAVE, renovarSinCandado);
    }
    return renovarSinCandado();
  }

  /** Token vigente (renueva si hace falta). {ok, token} o {ok:false, error, pendiente?}. */
  async function token() { return renovar(); }

  /** Forzar renovación (tras un 401 SESION_VENCIDA del servidor). */
  async function forzar() {
    var s = leer(); if (s) { s.token = null; s.exp = 0; guardar(s); }
    return renovar();
  }

  /** Entrar con usuario y contraseña y registrar este equipo. */
  async function entrar(usuario, contrasena, nombreEquipo) {
    if (!G.SuiteAuth) return { ok: false, error: 'FALTA_SUITEAUTH' };
    var l = await G.SuiteAuth.login(String(usuario || '').trim().toLowerCase(), String(contrasena || ''));
    if (!l.ok) return { ok: false, error: l.error, mensaje: l.mensaje };
    var t = l.sesion.token;
    try { G.SuiteAuth.logout(); } catch (e) {}
    var r = await post({ accion: 'registrar', token: t, nombre_equipo: String(nombreEquipo || '').slice(0, 60) });
    if (!r || r.ok !== true || !r.refresh) return { ok: false, error: (r && r.error) || 'DESCONOCIDO' };
    guardar({ dispositivo_id: r.dispositivo_id, tipo: r.tipo, estado: r.estado, refresh: r.refresh, vence_en: r.vence_en,
              token: null, exp: 0, usuario: null, nombre_equipo: String(nombreEquipo || '') });
    if (r.estado === 'pendiente') return { ok: false, error: 'EQUIPO_PENDIENTE', pendiente: true, dispositivo_id: r.dispositivo_id };
    return renovar();
  }

  function sesion() { return leer(); }
  function tieneScope(sc) { var s = leer(); return !!(s && s.usuario && Array.isArray(s.usuario.scopes) && s.usuario.scopes.indexOf(sc) >= 0); }
  function salir() { borrar(); }

  /** Agrega el token al cuerpo si hay camino nuevo. En el camino viejo devuelve el cuerpo tal cual. */
  async function cuerpo(b) {
    if (!(G.FTSCamino && G.FTSCamino.esNuevo())) return b;
    var t = await token();
    if (!t.ok) { var e = new Error('SESION_EQUIPO:' + t.error); e.codigo = t.error; e.pendiente = !!t.pendiente; throw e; }
    return Object.assign({}, b || {}, { token: t.token });
  }

  /** Listar/aprobar/revocar equipos (pide kiosko:aprobar_equipo en el servidor). */
  async function administrar(accion, extra) {
    var t = await token();
    if (!t.ok) return { ok: false, error: t.error };
    return post(Object.assign({ accion: accion, token: t.token }, extra || {}));
  }

  var MENSAJES = {
    SIN_RED: 'No hay conexión con el servidor. Intenta de nuevo.',
    EQUIPO_PENDIENTE: 'Este equipo está esperando aprobación. Pide a Esteban o a Ana Acevedo que lo aprueben y vuelve a intentar.',
    EQUIPO_REVOCADO: 'Este equipo fue dado de baja. Vuelve a entrar.',
    EQUIPO_VENCIDO: 'La sesión de este equipo venció (90 días). Vuelve a entrar.',
    REFRESH_REUSADO: 'La sesión de este equipo se usó desde otro lado y se cerró por seguridad. Vuelve a entrar.',
    REFRESH_INVALIDO: 'La sesión de este equipo ya no es válida. Vuelve a entrar.',
    USUARIO_REVOCADO: 'Tu cuenta fue suspendida. Vuelve a entrar o avisa a sistemas.',
    USUARIO_INACTIVO: 'Tu cuenta está inactiva.',
    SCOPES_CAMBIARON: 'Cambiaron los permisos de tu cuenta. Vuelve a entrar.',
    SCOPES_INCOMPATIBLES: 'Esta cuenta no puede abrir sesión de equipo. Avisa a sistemas.',
    SIN_PERMISO: 'Tu cuenta no tiene acceso al kiosko ni a Mi Perfil.',
    SIN_EQUIPO: 'Entra con tu usuario para usar este equipo.'
  };
  function mensaje(c) { return MENSAJES[c] || 'No se pudo abrir la sesión (' + String(c || 'error') + ').'; }

  /** Pantalla de entrada (overlay). opciones: {titulo, scopeRequerido, alEntrar(sesion)}. */
  function pantalla(op) {
    op = op || {};
    var viejo = G.document.getElementById('fts-equipo-login'); if (viejo) viejo.remove();
    var d = G.document.createElement('div');
    d.id = 'fts-equipo-login';
    d.setAttribute('role', 'dialog');
    d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif';
    var est = 'width:100%;padding:11px;border:1px solid #ccc;border-radius:8px;font-size:16px;box-sizing:border-box;margin:4px 0 12px;font-family:inherit';
    d.innerHTML =
      '<form style="background:#fff;border-radius:14px;padding:22px;max-width:360px;width:100%;box-sizing:border-box" autocomplete="on">' +
        '<h3 style="margin:0 0 6px;font-size:18px">' + esc(op.titulo || 'Entrar') + '</h3>' +
        '<p style="margin:0 0 14px;font-size:13px;color:#555;line-height:1.45">Entra con tu usuario de la suite. Este equipo queda con sesión 90 días.</p>' +
        '<label style="font-size:13px;font-weight:600">Usuario</label><input name="u" autocomplete="username" autocapitalize="none" style="' + est + '">' +
        '<label style="font-size:13px;font-weight:600">Contraseña</label><input name="p" type="password" autocomplete="current-password" style="' + est + '">' +
        '<label style="font-size:13px;font-weight:600">Nombre de este equipo</label><input name="n" maxlength="60" placeholder="Ej: Tablet caseta L6" style="' + est + '">' +
        '<div data-msg style="min-height:18px;font-size:13px;color:#D83B01;margin-bottom:10px"></div>' +
        '<button type="submit" style="width:100%;padding:12px;background:#0078D4;color:#fff;border:0;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer">Entrar</button>' +
        '<button type="button" data-reintentar style="display:none;width:100%;margin-top:8px;padding:11px;background:#f0f0f0;border:1px solid #ccc;border-radius:10px;font-size:14px;cursor:pointer">Ya lo aprobaron: reintentar</button>' +
      '</form>';
    G.document.body.appendChild(d);
    var f = d.querySelector('form'), msg = d.querySelector('[data-msg]'), rein = d.querySelector('[data-reintentar]');
    var guardada = leer();
    if (guardada && guardada.estado === 'pendiente') { msg.textContent = mensaje('EQUIPO_PENDIENTE'); rein.style.display = 'block'; }
    if (op.errorInicial) { msg.textContent = mensaje(op.errorInicial); if (guardada && guardada.refresh) rein.style.display = 'block'; }
    function terminar(r) {
      if (op.scopeRequerido && !tieneScope(op.scopeRequerido)) {
        msg.textContent = 'Tu cuenta no tiene acceso aquí (falta «' + op.scopeRequerido + '»).';
        return;
      }
      d.remove();
      if (typeof op.alEntrar === 'function') op.alEntrar(r.sesion);
    }
    rein.addEventListener('click', async function () {
      msg.textContent = 'Revisando…';
      var r = await renovar();
      if (r.ok) return terminar(r);
      msg.textContent = mensaje(r.error);
      rein.style.display = r.pendiente ? 'block' : 'none';
    });
    f.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var u = f.u.value, p = f.p.value, n = f.n.value.trim();
      if (!u || !p) { msg.textContent = 'Escribe usuario y contraseña.'; return; }
      if (!n) { msg.textContent = 'Ponle nombre a este equipo (para reconocerlo al aprobarlo).'; return; }
      msg.textContent = 'Entrando…';
      var r = await entrar(u, p, n);
      f.p.value = '';
      if (r.ok) return terminar(r);
      msg.textContent = r.mensaje || mensaje(r.error);
      rein.style.display = r.pendiente ? 'block' : 'none';
    });
    return d;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** Arranque común: en camino nuevo garantiza sesión (o muestra la pantalla). Resuelve con la sesión. */
  function asegurar(op) {
    op = op || {};
    return new Promise(function (ok) {
      if (!(G.FTSCamino && G.FTSCamino.esNuevo())) return ok(null);
      token().then(function (r) {
        if (r.ok && (!op.scopeRequerido || tieneScope(op.scopeRequerido))) return ok(r.sesion);
        var errIni = (r.ok ? null : (r.red || r.error === 'SIN_RED' || r.error === 'SERVIDOR') ? 'SIN_RED' : null);
        pantalla({ titulo: op.titulo, scopeRequerido: op.scopeRequerido, alEntrar: ok, errorInicial: errIni });
      });
    });
  }

  G.SesionEquipo = {
    LLAVE: LLAVE, entrar: entrar, token: token, forzar: forzar, renovar: renovar, sesion: sesion,
    tieneScope: tieneScope, salir: salir, cuerpo: cuerpo, administrar: administrar,
    mensaje: mensaje, pantalla: pantalla, asegurar: asegurar
  };
})(window);
