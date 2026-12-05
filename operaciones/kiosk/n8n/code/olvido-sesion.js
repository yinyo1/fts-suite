/* crear-olvido-* · Code - Sesion olvido (fts-chats#28). Con token: PIN obligatorio y las reglas del
 * kiosko nuevo. Sin token: si trae PIN se verifica; si no, pasa igual que hoy hasta el corte.
 * Sale sólo el empleado_id (nunca el PIN ni el secreto). */
try {
var CORTE_SIN_TOKEN = false;
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
var body = $('Webhook').first().json.body || {};
var ses = K.leer(S, body, sec);
try { K.medir(sd(), ses.modo, Date.now()); } catch (e) {}
function malo(c, h) { return [{ json: { _sesion_ok: false, success: false, codigo: c, mensaje: K.mensaje(c), _http: h } }]; }
var emp = parseInt(body.empleado_id, 10);
if (!(emp > 0)) return malo('INVALID_PAYLOAD', 400);
var r = K.kiosko(ses, emp, CORTE_SIN_TOKEN);
if (!r.ok) return malo(r.error, r.http);
if (body.pin === undefined || body.pin === null || String(body.pin) === '') {
  // Camino viejo SIN PIN: pasa igual que hoy hasta el corte. El frontend viejo (el que aún sirve
  // un dominio sin desplegar) no manda PIN, y exigirlo aquí antes de tiempo traba «olvidé checar»
  // (CLAUDE.md §8: el lado tolerante va primero). Con token, el PIN sigue siendo obligatorio.
  if (r.camino === 'viejo') return [{ json: { _sesion_ok: true, empleado_id: emp, _sin_pin: true } }];
  return malo('PIN_REQUERIDO', 401);
}
var b = K.bloqueo(sd().olvido_pin || {}, emp, Date.now());
if (b.bloqueado) return [{ json: { _sesion_ok: false, success: false, codigo: 'PIN_BLOQUEADO', mensaje: K.mensaje('PIN_BLOQUEADO'), minutos_bloqueo: b.minutos, _http: 429 } }];
return [{ json: { _sesion_ok: true, empleado_id: emp } }];
} catch (e) { return [{ json: { _sesion_ok: false, success: false, codigo: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', _http: 500 } }]; }
