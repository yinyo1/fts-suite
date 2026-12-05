/* kiosk/checkin · Code - Sesion checkin (fts-chats#28). Va entre Odoo - Validar empleado y
 * Code - Validar empleado. Con token: reglas nuevas (general con equipo aprobado o propio sólo
 * para sí mismo) y PIN SIEMPRE obligatorio; el valor del PIN lo sigue comparando Code - Validar
 * empleado con su bloqueo de #486. Sin token: pasa igual que hoy (hasta el corte).
 * Pasa los renglones de Odoo como copias + _sesion_ok; nunca el secreto (CLAUDE.md §9). */
try {
var CORTE_SIN_TOKEN = false;
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
var body = $('Webhook').first().json.body || {};
var params = $('Code - Preparar parámetros').first().json || {};
var ses = K.leer(S, body, sec);
try { K.medir(sd(), ses.modo, Date.now()); } catch (e) {}
function malo(c, h) { return [{ json: { _sesion_ok: false, success: false, accion_valida: false, codigo_error: c, mensaje: K.mensaje(c), error_msg: K.mensaje(c), pin_verificado: false, _http: h } }]; }
var r = K.kiosko(ses, body.empleado_id, CORTE_SIN_TOKEN);
if (!r.ok) return malo(r.error, r.http);
if (r.camino !== 'viejo' && params.tipo !== 'metricas_pin') {
  var pinVino = body.pin !== undefined && body.pin !== null && String(body.pin) !== '';
  if (!pinVino) return malo('PIN_REQUERIDO', 401);
}
return $('Odoo - Validar empleado').all().map(function (i) { return { json: Object.assign({}, i.json, { _sesion_ok: true }) }; });
} catch (e) { return [{ json: { _sesion_ok: false, success: false, accion_valida: false, codigo_error: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', error_msg: 'No se pudo validar la sesión.', pin_verificado: false, _http: 500 } }]; }
