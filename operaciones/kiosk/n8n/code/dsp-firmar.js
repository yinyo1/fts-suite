/* auth/suite-dispositivo · Code - Firmar (fts-chats#28). JWT de 1 h con el equipo (dsp).
 * Lee la fila del usuario y SUELTA hash/sal en el acto: nunca salen de este nodo. Las scopes
 * son las de HOY en suite_usuarios (quitar una scope surte efecto en la siguiente renovación).
 * Un equipo de kiosko general sólo firma con kiosko:general; uno personal nunca con ella. */
try {
/*__CABEZA__*/
var sec = String($('Set - secreto').first().json.secreto || '');
if (sec.length < 32) return [{ json: { ok: false, error: 'SECRETO_NO_CONFIGURADO', _http: 500 } }];
var base = $('Code - Tras base').first().json;
var u = null;
$input.all().forEach(function (i) { var x = i.json || {}; if (!u && String(x.username || '').toLowerCase() === base.username) u = { username: base.username, nombre: x.nombre, activo: x.activo, empleado_id: x.empleado_id, scopes: x.scopes }; });
if (!u || u.activo === false) return [{ json: { ok: false, error: 'USUARIO_INACTIVO', _http: 401 } }];
var sc = u.scopes; if (!Array.isArray(sc)) { sc = String(sc || '').trim(); sc = sc.charAt(0) === '[' ? (function () { try { return JSON.parse(sc); } catch (e) { return []; } })() : sc.split(','); }
sc = sc.map(function (s) { return String(s).trim(); }).filter(function (s) { return s; });
var gen = sc.indexOf('kiosko:general') >= 0;
if (gen && sc.indexOf('miperfil:propio') >= 0) return [{ json: { ok: false, error: 'SCOPES_INCOMPATIBLES', _http: 403 } }];
if ((base.tipo === 'kiosko_general') !== gen) return [{ json: { ok: false, error: 'SCOPES_CAMBIARON', _http: 401 } }];
var emp = parseInt(u.empleado_id, 10);
var ahora = Math.floor(Date.now() / 1000);
var pl = { sub: u.username, nombre: u.nombre || u.username, scopes: sc, iat: ahora, exp: ahora + 3600, dsp: String(base.dispositivo_id), tipo: 'dispositivo' };
if (emp > 0 && !gen) pl.empleado_id = emp;
function bytes(s) { var o = [], t = unescape(encodeURIComponent(s)); for (var i = 0; i < t.length; i++) o.push(t.charCodeAt(i)); return o; }
var h = S._b64url(bytes(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))), p = S._b64url(bytes(JSON.stringify(pl)));
var token = h + '.' + p + '.' + S._b64url(S._hmac(sec, h + '.' + p));
return [{ json: { ok: true, token: token, expira_en: 3600, refresh: base.refresh, dispositivo_id: base.dispositivo_id, tipo: base.tipo, vence_en: base.vence_en, usuario: { username: u.username, nombre: pl.nombre, empleado_id: pl.empleado_id || null, scopes: sc } } }];
} catch (e) { return [{ json: { ok: false, error: 'FALLO_FIRMAR', _http: 500 } }]; }
