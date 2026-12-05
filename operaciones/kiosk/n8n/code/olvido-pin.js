/* crear-olvido-* · Code - Verificar PIN olvido (fts-chats#28). Compara el PIN del cuerpo contra
 * el de Odoo (nunca lo devuelve), bloquea 15 min tras 5 fallos y, si pasa, entrega a
 * Code - Validar payload EXACTAMENTE lo que hoy recibe: el item del Webhook. */
try {
/*__CABEZA__*/
var wh = $('Webhook').first().json;
var body = wh.body || {};
var ses0 = $('Code - Sesion olvido').first().json;
var emp = ses0.empleado_id;
var reg = $input.first().json || {};
function malo(c, h, x) { return [{ json: Object.assign({ _sesion_ok: false, success: false, codigo: c, mensaje: K.mensaje(c), _http: h }, x || {}) }]; }
if (ses0._sin_pin === true) return [{ json: Object.assign({}, wh, { _sesion_ok: true }) }]; // camino viejo sin PIN: igual que hoy
if (!reg.id || Number(reg.id) !== emp || reg.active === false) return malo('EMPLEADO_NO_ENCONTRADO', 404);
var est = sd(); est.olvido_pin = est.olvido_pin || {};
var ok = K.pinOk(body.pin, reg.pin);
K.anotar(est.olvido_pin, emp, ok, Date.now());
if (!ok) return malo('PIN_INCORRECTO', 401);
return [{ json: Object.assign({}, wh, { _sesion_ok: true }) }];
} catch (e) { return [{ json: { _sesion_ok: false, success: false, codigo: 'FALLO_PIN', mensaje: 'No se pudo verificar el PIN.', _http: 500 } }]; }
