/* auth/suite-dispositivo · Code - Tras base: lee la respuesta de chats.dispositivo_api. */
try {
var r = $input.first().json.r; var b = (typeof r === 'string') ? JSON.parse(r) : r;
if (!b || b.ok !== true) return [{ json: { ok: false, firmar: false, error: (b && b.error) || 'BASE_SIN_RESPUESTA', _http: (b && b.http) || 500 } }];
var acc = $('Code - Verificar').first().json.req.accion;
return [{ json: Object.assign({}, b, { firmar: acc === 'renovar' }) }];
} catch (e) { return [{ json: { ok: false, firmar: false, error: 'FALLO_BASE', _http: 500 } }]; }
