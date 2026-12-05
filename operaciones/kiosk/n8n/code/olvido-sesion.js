/* crear-olvido-* · Code - Sesion olvido (fts-chats#28). PIN obligatorio en LOS DOS caminos
 * (con y sin token) desde que se publique; con token, además, las reglas del kiosko nuevo.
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
if (body.pin === undefined || body.pin === null || String(body.pin) === '') return malo('PIN_REQUERIDO', 401);
var b = K.bloqueo(sd().olvido_pin || {}, emp, Date.now());
if (b.bloqueado) return [{ json: { _sesion_ok: false, success: false, codigo: 'PIN_BLOQUEADO', mensaje: K.mensaje('PIN_BLOQUEADO'), minutos_bloqueo: b.minutos, _http: 429 } }];
return [{ json: { _sesion_ok: true, empleado_id: emp } }];
} catch (e) { return [{ json: { _sesion_ok: false, success: false, codigo: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', _http: 500 } }]; }
