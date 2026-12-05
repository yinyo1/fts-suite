/* kiosk/empleados · Code - Sesion empleados (fts-chats#28)
 * Con token: la lista sale SIN pin; kiosko:general ve a todos (sólo con equipo aprobado),
 * kiosko:propio se ve sólo a sí mismo. Sin token: la respuesta de hoy, idéntica (hasta el corte).
 * try/catch total y objeto nuevo: el secreto del Set anterior no sigue (CLAUDE.md §9). */
try {
var CORTE_SIN_TOKEN = false;
/*__CABEZA__*/
var sec = String($input.first().json.secreto || '');
var body = $('Webhook').first().json.body || {};
var base = $('Code - Filtrar y mapear').first().json;
var ses = K.leer(S, body, sec);
var est = sd();
try { K.medir(est, ses.modo, Date.now()); } catch (e) {}
if (body.metricas_sesion === true) {
  if (ses.modo === 'token' && ses.ok && K.tiene(ses, 'kiosko:aprobar_equipo')) return [{ json: { ok: true, sesion_por_dia: est.sesion_por_dia || {} } }];
  return [{ json: { success: false, codigo: 'SIN_PERMISO', mensaje: 'Sin permiso.', _http: 403 } }];
}
var r = K.lista(ses, base.empleados || [], CORTE_SIN_TOKEN);
if (!r.ok) return [{ json: { success: false, codigo: r.error, mensaje: K.mensaje(r.error), _http: r.http } }];
if (r.camino === 'viejo') return [{ json: base }];
return [{ json: { empleados: r.empleados, total: r.empleados.length, camino: r.camino } }];
} catch (e) { return [{ json: { success: false, codigo: 'FALLO_SESION', mensaje: 'No se pudo validar la sesión.', _http: 500 } }]; }
