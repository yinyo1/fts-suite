/* miperfil/incidencias · Code - Verificar (fts-chats#28). SÓLO con token (webhook nuevo).
 * Sale un objeto nuevo con el empleado_id del TOKEN; el del cuerpo se ignora. */
try {
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
var body = $('Webhook').first().json.body || {};
var ses = K.leer(S, body, sec);
var r = K.miPerfil(ses, true);
if (!r.ok) return [{ json: { ok: false, codigo: r.error, mensaje: K.mensaje(r.error), _http: r.http } }];
return [{ json: { ok: true, empleado_id: r.empleado_id } }];
} catch (e) { return [{ json: { ok: false, codigo: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', _http: 500 } }]; }
