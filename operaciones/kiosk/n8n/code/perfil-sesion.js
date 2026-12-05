/* panel/derivar-roles y incidencias/resolver · Code - Sesion perfil (fts-chats#28).
 * Con token: sólo miperfil:propio con empleado_id; el empleado_id (y en el resolver, el
 * ejecutor) SALEN DEL TOKEN, nunca del cuerpo ni del query. Sin token: igual que hoy.
 * Entrega el item del Webhook (sin secreto) para que el nodo que sigue no cambie. */
try {
var CORTE_SIN_TOKEN = false;
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
// El Webhook de derivar-roles acepta GET y POST: son DOS salidas (0 = GET, 1 = POST) y
// $('Webhook').first() solo mira la 0. El camino nuevo llega por POST: se busca en las dos.
var wh = null;
for (var bi = 0; bi < 2 && !wh; bi++) { try { var it = $('Webhook').first(bi); if (it && it.json) wh = it.json; } catch (e) {} }
if (!wh) throw new Error('SIN_WEBHOOK');
var body = wh.body || {};
var ses = K.leer(S, body, sec);
try { K.medir(sd(), ses.modo, Date.now()); } catch (e) {}
var r = K.miPerfil(ses, CORTE_SIN_TOKEN);
if (!r.ok) return [{ json: { _sesion_ok: false, success: false, codigo: r.error, mensaje: K.mensaje(r.error), _http: r.http } }];
if (r.camino === 'viejo') return [{ json: Object.assign({}, wh, { _sesion_ok: true }) }];
var nb = Object.assign({}, body, { empleado_id: r.empleado_id, empleado_ejecutor_id: r.empleado_id, empleado_ejecutor_nombre: r.nombre || r.actor || '' });
delete nb.token;
var nq = Object.assign({}, wh.query || {}, { empleado_id: String(r.empleado_id) });
return [{ json: Object.assign({}, wh, { body: nb, query: nq, _sesion_ok: true }) }];
} catch (e) { return [{ json: { _sesion_ok: false, success: false, codigo: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', _http: 500 } }]; }
