/* shared/kiosko-sesion/servidor.js · Reglas de sesión del camino nuevo (fts-chats#28)
 *
 * Lo usan los Code de n8n que cuelgan del token de la Suite (kiosk/empleados,
 * kiosk/checkin, crear-olvido-*, derivar-roles, incidencias/resolver,
 * miperfil/incidencias). Una sola implementación: el armador la embebe.
 *
 * Regla de Esteban (#28, 7433674302): el servidor NO decide por Origin.
 *   · con token  → reglas nuevas;
 *   · sin token  → el comportamiento de hoy, hasta el «corte único» (CORTE = true);
 *   · webhooks nuevos → nunca aceptan sin token.
 *
 * Requiere RetardosSesion (retardos/lib/sesion.js) para la firma HS256: la misma
 * cripto en JS puro que ya corre en producción. Sin diagonales invertidas (se
 * embebe en n8n y el MCP colapsa escapes, CLAUDE.md §17 2c).
 */
(function (raiz) {
  var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64urlAStr(s) {
    var bits = '', out = [];
    for (var i = 0; i < s.length; i++) { var k = A.indexOf(s.charAt(i)); if (k < 0) continue; bits += ('000000' + k.toString(2)).slice(-6); }
    for (var j = 0; j + 8 <= bits.length; j += 8) out.push(parseInt(bits.slice(j, j + 8), 2));
    return decodeURIComponent(escape(String.fromCharCode.apply(null, out)));
  }
  function tieneToken(body) { return !!(body && typeof body.token === 'string' && body.token.length > 0); }

  // Lee la sesión. NUNCA devuelve el secreto ni el token.
  function leer(S, body, secreto, ahoraS) {
    if (!tieneToken(body)) return { modo: 'sin_token' };
    if (!secreto || String(secreto).length < 32) return { modo: 'token', ok: false, error: 'SECRETO_NO_CONFIGURADO', http: 500 };
    var v = S.verificarJWT(String(body.token), String(secreto), null, ahoraS);
    if (!v.ok) return { modo: 'token', ok: false, error: v.error === 'TOKEN_EXPIRADO' ? 'SESION_VENCIDA' : 'SESION_INVALIDA', http: 401 };
    var pl = {};
    try { pl = JSON.parse(b64urlAStr(String(body.token).split('.')[1])); } catch (e) { return { modo: 'token', ok: false, error: 'SESION_INVALIDA', http: 401 }; }
    var emp = (typeof pl.empleado_id === 'number' && pl.empleado_id > 0) ? pl.empleado_id : null;
    return { modo: 'token', ok: true, actor: v.actor ? String(v.actor).toLowerCase() : null, nombre: pl.nombre || null,
      empleado_id: emp, scopes: v.scopes.filter(function (s) { return typeof s === 'string'; }),
      dsp: (typeof pl.dsp === 'string' && pl.dsp) ? pl.dsp : null };
  }
  function tiene(ses, s) { return !!(ses && ses.scopes && ses.scopes.indexOf(s) >= 0); }

  // ¿Puede esta sesión actuar en el kiosko sobre empleadoId?
  function kiosko(ses, empleadoId, corte) {
    if (ses.modo === 'sin_token') return corte ? { ok: false, error: 'SESION_REQUERIDA', http: 401 } : { ok: true, camino: 'viejo' };
    if (!ses.ok) return { ok: false, error: ses.error, http: ses.http };
    if (tiene(ses, 'kiosko:general')) {
      if (!ses.dsp) return { ok: false, error: 'EQUIPO_NO_REGISTRADO', http: 403 };
      return { ok: true, camino: 'general', pin_obligatorio: true };
    }
    if (tiene(ses, 'kiosko:propio')) {
      if (!ses.empleado_id) return { ok: false, error: 'SIN_EMPLEADO', http: 403 };
      if (empleadoId !== undefined && empleadoId !== null && Number(empleadoId) !== ses.empleado_id) return { ok: false, error: 'EMPLEADO_NO_CORRESPONDE', http: 403 };
      return { ok: true, camino: 'propio', pin_obligatorio: true };
    }
    return { ok: false, error: 'SIN_PERMISO_KIOSKO', http: 403 };
  }

  // Mi Perfil: sólo miperfil:propio con empleado_id. Una cuenta de equipo nunca entra.
  function miPerfil(ses, corte) {
    if (ses.modo === 'sin_token') return corte ? { ok: false, error: 'SESION_REQUERIDA', http: 401 } : { ok: true, camino: 'viejo' };
    if (!ses.ok) return { ok: false, error: ses.error, http: ses.http };
    if (tiene(ses, 'kiosko:general')) return { ok: false, error: 'CUENTA_DE_EQUIPO', http: 401 };
    if (!tiene(ses, 'miperfil:propio')) return { ok: false, error: 'SIN_ACCESO_MI_PERFIL', http: 401 };
    if (!ses.empleado_id) return { ok: false, error: 'SIN_EMPLEADO', http: 401 };
    return { ok: true, camino: 'propio', empleado_id: ses.empleado_id, actor: ses.actor, nombre: ses.nombre };
  }

  // Lista del kiosko: con token, nunca sale el PIN; propio sólo se ve a sí mismo.
  function lista(ses, empleados, corte) {
    var r = kiosko(ses, null, corte);
    if (!r.ok) return r;
    if (r.camino === 'viejo') return { ok: true, camino: 'viejo', empleados: empleados };
    var sinPin = (empleados || []).map(function (e) { var o = {}; for (var k in e) if (k !== 'pin') o[k] = e[k]; return o; });
    if (r.camino === 'propio') sinPin = sinPin.filter(function (e) { return e.id === ses.empleado_id; });
    return { ok: true, camino: r.camino, empleados: sinPin };
  }

  // PIN del empleado contra el de Odoo. pinOdoo nunca se devuelve.
  function pinOk(pinBody, pinOdoo) {
    var a = String(pinBody == null ? '' : pinBody), b = String(pinOdoo == null || pinOdoo === false ? '' : pinOdoo);
    if (!a || !b || a.length !== b.length) return false;
    var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }

  // Bloqueo por empleado: 5 fallos → 15 min (estado en staticData del workflow).
  function bloqueo(estado, empleadoId, ahoraMs) {
    var k = 'e' + empleadoId, e = estado[k];
    if (e && e.hasta && e.hasta > ahoraMs) return { bloqueado: true, minutos: Math.ceil((e.hasta - ahoraMs) / 60000) };
    return { bloqueado: false };
  }
  function anotar(estado, empleadoId, ok, ahoraMs) {
    var k = 'e' + empleadoId;
    if (ok) { delete estado[k]; return; }
    var e = estado[k] || { n: 0, hasta: 0 };
    if (e.hasta && e.hasta <= ahoraMs) e = { n: 0, hasta: 0 };
    e.n += 1; if (e.n >= 5) { e.hasta = ahoraMs + 15 * 60000; e.n = 0; }
    estado[k] = e;
  }

  // Medición del corte: conteo por día CST de peticiones con y sin token.
  function medir(estado, modo, ahoraMs) {
    var dia = new Date(ahoraMs - 6 * 3600000).toISOString().slice(0, 10);
    estado.sesion_por_dia = estado.sesion_por_dia || {};
    var d = estado.sesion_por_dia[dia] = estado.sesion_por_dia[dia] || { sin_token: 0, con_token: 0 };
    d[modo === 'sin_token' ? 'sin_token' : 'con_token'] += 1;
    var dias = Object.keys(estado.sesion_por_dia).sort();
    while (dias.length > 30) delete estado.sesion_por_dia[dias.shift()];
  }

  var MENSAJES = {
    SESION_REQUERIDA: 'Inicia sesión para usar el kiosko.',
    SESION_INVALIDA: 'Tu sesión no es válida. Vuelve a entrar.',
    SESION_VENCIDA: 'Tu sesión venció. Vuelve a entrar.',
    SECRETO_NO_CONFIGURADO: 'El servidor no está configurado. Avisa a sistemas.',
    EQUIPO_NO_REGISTRADO: 'Este equipo no está registrado como kiosko. Pide que lo aprueben.',
    SIN_EMPLEADO: 'Tu cuenta no está ligada a un empleado.',
    EMPLEADO_NO_CORRESPONDE: 'Con tu cuenta sólo puedes registrar tu propia asistencia.',
    SIN_PERMISO_KIOSKO: 'Tu cuenta no tiene acceso al kiosko.',
    CUENTA_DE_EQUIPO: 'La cuenta del kiosko no abre Mi Perfil. Entra con tu cuenta personal.',
    SIN_ACCESO_MI_PERFIL: 'Tu cuenta no tiene acceso a Mi Perfil.',
    PIN_REQUERIDO: 'Escribe tu PIN.',
    PIN_INCORRECTO: 'PIN incorrecto. Intenta de nuevo.',
    PIN_BLOQUEADO: 'Demasiados intentos. Espera unos minutos.',
    EMPLEADO_NO_ENCONTRADO: 'No se encontró al empleado.',
    INVALID_PAYLOAD: 'Faltan datos (empleado_id).'
  };
  function mensaje(c) { return MENSAJES[c] || 'No se pudo completar la solicitud.'; }

  var api = { leer: leer, kiosko: kiosko, miPerfil: miPerfil, lista: lista, pinOk: pinOk, bloqueo: bloqueo, anotar: anotar, medir: medir, tiene: tiene, mensaje: mensaje };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.KioskoSesion = api;
})(typeof window !== 'undefined' ? window : this);
