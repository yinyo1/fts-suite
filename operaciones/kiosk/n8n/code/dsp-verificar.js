/* auth/suite-dispositivo · Code - Verificar (fts-chats#28). Nunca acepta sin token, salvo
 * «renovar», que se autentica con el refresh del equipo (lo valida chats.dispositivo_api).
 * Las scopes que llegan a la base salen del JWT VERIFICADO. Objeto nuevo, sin secreto. */
try {
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
var body = $('Webhook').first().json.body || {};
var acc = String(body.accion || '');
if (['registrar', 'renovar', 'listar', 'aprobar', 'revocar'].indexOf(acc) < 0) return [{ json: { ok: false, error: 'ACCION_INVALIDA', _http: 400 } }];
if (acc === 'renovar') return [{ json: { ok: true, req: { accion: 'renovar', refresh: String(body.refresh || '') } } }];
var ses = K.leer(S, body, sec);
if (ses.modo === 'sin_token') return [{ json: { ok: false, error: 'SESION_REQUERIDA', _http: 401 } }];
if (!ses.ok) return [{ json: { ok: false, error: ses.error, _http: ses.http } }];
var req = { accion: acc, actor: ses.actor, scopes: ses.scopes, nombre_equipo: String(body.nombre_equipo || '').slice(0, 60),
  dispositivo_id: String(body.dispositivo_id || ''), motivo: String(body.motivo || '').slice(0, 200) };
return [{ json: { ok: true, req: req } }];
} catch (e) { return [{ json: { ok: false, error: 'FALLO_VERIFICAR', _http: 500 } }]; }
