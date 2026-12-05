/* miperfil/incidencias · Code - Filtrar (fts-chats#28). Sólo las incidencias del empleado
 * del token. El archivo completo nunca sale al navegador. */
try {
var emp = $('Code - Verificar').first().json.empleado_id;
var j = $input.first().json || {};
var datos = j;
if (typeof j.data === 'string') { try { datos = JSON.parse(j.data); } catch (e) { datos = {}; } }
var lista = Array.isArray(datos.incidencias) ? datos.incidencias : [];
var mias = lista.filter(function (i) { return i && Number(i.empleado_id) === emp; });
if (!lista.length) return [{ json: { ok: false, codigo: 'ALMACEN_ILEGIBLE', mensaje: 'No se pudo leer el archivo de incidencias.', _http: 502 } }];
return [{ json: { ok: true, empleado_id: emp, total: mias.length, incidencias: mias } }];
} catch (e) { return [{ json: { ok: false, codigo: 'FALLO_FILTRAR', mensaje: 'No se pudieron leer tus incidencias.', _http: 500 } }]; }
