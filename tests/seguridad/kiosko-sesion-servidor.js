#!/usr/bin/env node
// Camino nuevo, lado servidor (fts-chats#28): corre el jsCode REAL que arma
// operaciones/kiosk/n8n/armar.js dentro de un simulador de n8n ($input, $('Nodo'),
// staticData). JWT firmados con crypto de Node; secreto y PINs INVENTADOS.
//   node tests/seguridad/kiosko-sesion-servidor.js
'use strict';
const crypto = require('crypto');
const { armar } = require('../../operaciones/kiosk/n8n/armar.js');
const SEC = 'secreto-de-prueba-de-al-menos-32-caracteres!!';
let pasan = 0, fallan = 0;
const check = (n, c, info) => { if (c) { pasan++; console.log('  ✓', n); } else { fallan++; console.log('  ✗', n, info === undefined ? '' : JSON.stringify(info)); } };
const seccion = n => console.log('\n▶ ' + n);
const b64 = s => Buffer.from(s).toString('base64url');
function jwt(pl, sec) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64(JSON.stringify(Object.assign({ iat: now, exp: now + 3600 }, pl)));
  return h + '.' + p + '.' + crypto.createHmac('sha256', sec || SEC).update(h + '.' + p).digest('base64url');
}
const MEXICO = jwt({ sub: 'fts.mexico', nombre: 'Kiosko FTS México', scopes: ['kiosko:general'], dsp: 'd-1' });
const MEXICO_SIN_EQUIPO = jwt({ sub: 'fts.mexico', scopes: ['kiosko:general'] });
const PERSONA = jwt({ sub: 'zz.persona', nombre: 'Zz Persona', empleado_id: 501, scopes: ['kiosko:propio', 'miperfil:propio'] });
const VENCIDO = jwt({ sub: 'zz.persona', empleado_id: 501, scopes: ['miperfil:propio'], exp: Math.floor(Date.now() / 1000) - 5 });
const OTRA_FIRMA = jwt({ sub: 'zz.persona', empleado_id: 501, scopes: ['miperfil:propio'] }, 'otro-secreto-de-al-menos-32-caracteres!!!!');
const APROBADOR = jwt({ sub: 'ana.acevedo', empleado_id: 77, scopes: ['kiosko:aprobar_equipo', 'miperfil:propio'] });

// MIN_JSON=<archivo de armar.js --todas-min>: la misma prueba sobre lo que se manda a n8n.
const MIN = process.env.MIN_JSON ? JSON.parse(require('fs').readFileSync(process.env.MIN_JSON, 'utf8')) : null;
if (MIN) console.log('(versión compacta: ' + process.env.MIN_JSON + ')');
// Simulador de un Code de n8n. nodos = { 'Nombre': [json, ...] }
function correr(pieza, entrada, nodos, est, corte) {
  const js = MIN ? MIN[pieza + (corte ? '|c' : '')] : armar(pieza, corte);
  // { ramas: [[...GET], [...POST]] } simula un Webhook con dos métodos: first(i) lee la salida i, como en n8n.
  const ref = n => { if (!(n in nodos)) throw new Error('nodo no simulado: ' + n);
    if (nodos[n] && nodos[n].ramas) { const rs = nodos[n].ramas.map(r => r.map(j => ({ json: j }))); return { first: b => (rs[b || 0] || [])[0], all: b => rs[b || 0] || [], item: (rs[0] || [])[0] }; }
    const it = nodos[n].map(j => ({ json: j })); return { first: b => (b ? undefined : it[0]), all: () => it, item: it[0] }; };
  const inp = { first: () => ({ json: entrada[0] }), all: () => entrada.map(j => ({ json: j })) };
  const f = new Function('$input', '$', '$getWorkflowStaticData', js);
  const out = f(inp, ref, () => est || {});
  return out.map(o => o.json);
}
const SET = [{ secreto: SEC }];
const ROSTER = { empleados: [{ id: 501, name: 'Zz Persona', pin: '1111' }, { id: 502, name: 'Zz Otra', pin: '2222' }], total: 2 };
const sinPin = o => JSON.stringify(o).indexOf('"pin"') < 0;

seccion('kiosk/empleados');
let r = correr('empleados-sesion', SET, { Webhook: [{ body: { company_id: 1 } }], 'Code - Filtrar y mapear': [ROSTER] });
check('sin token: respuesta de hoy, idéntica (con pin, mientras no haya corte)', JSON.stringify(r[0]) === JSON.stringify(ROSTER), r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { company_id: 1, token: MEXICO } }], 'Code - Filtrar y mapear': [ROSTER] });
check('fts.mexico ve a todos', r[0].total === 2, r);
check('con token la lista NO trae pin', sinPin(r[0]), r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: MEXICO_SIN_EQUIPO } }], 'Code - Filtrar y mapear': [ROSTER] });
check('kiosko:general sin equipo aprobado = 403 EQUIPO_NO_REGISTRADO', r[0]._http === 403 && r[0].codigo === 'EQUIPO_NO_REGISTRADO', r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: PERSONA } }], 'Code - Filtrar y mapear': [ROSTER] });
check('cuenta personal se ve sólo a sí misma, sin pin', r[0].total === 1 && r[0].empleados[0].id === 501 && sinPin(r[0]), r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: OTRA_FIRMA } }], 'Code - Filtrar y mapear': [ROSTER] });
check('firma de otro secreto = 401', r[0]._http === 401 && r[0].codigo === 'SESION_INVALIDA', r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: VENCIDO } }], 'Code - Filtrar y mapear': [ROSTER] });
check('token vencido = 401 SESION_VENCIDA', r[0]._http === 401 && r[0].codigo === 'SESION_VENCIDA', r);
r = correr('empleados-sesion', [{ secreto: 'corto' }], { Webhook: [{ body: { token: PERSONA } }], 'Code - Filtrar y mapear': [ROSTER] });
check('secreto sin configurar = 500 (no deja pasar)', r[0]._http === 500, r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: {} }], 'Code - Filtrar y mapear': [ROSTER] }, {}, true);
check('CORTE: sin token = 401 SESION_REQUERIDA', r[0]._http === 401 && r[0].codigo === 'SESION_REQUERIDA', r);
const est = {};
correr('empleados-sesion', SET, { Webhook: [{ body: {} }], 'Code - Filtrar y mapear': [ROSTER] }, est);
correr('empleados-sesion', SET, { Webhook: [{ body: { token: MEXICO } }], 'Code - Filtrar y mapear': [ROSTER] }, est);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: APROBADOR, metricas_sesion: true } }], 'Code - Filtrar y mapear': [ROSTER] }, est);
const dia = Object.values(r[0].sesion_por_dia || {})[0] || {};
check('medición del corte: cuenta con y sin token por día', dia.sin_token === 1 && dia.con_token === 2, r);
r = correr('empleados-sesion', SET, { Webhook: [{ body: { token: PERSONA, metricas_sesion: true } }], 'Code - Filtrar y mapear': [ROSTER] }, est);
check('la medición sólo la ve kiosko:aprobar_equipo', r[0]._http === 403, r);
check('ninguna salida trae el secreto', JSON.stringify(r).indexOf(SEC) < 0);

seccion('kiosk/checkin');
const ODOO = [{ id: 501, name: 'Zz Persona', active: true, pin: '1111' }];
const ck = (body, tipo) => correr('checkin-sesion', SET, { Webhook: [{ body }], 'Code - Preparar parámetros': [{ tipo: tipo || 'entrada', empleado_id: body.empleado_id }], 'Odoo - Validar empleado': ODOO });
r = ck({ empleado_id: 501, tipo: 'entrada' });
check('sin token y sin pin: pasa igual que hoy (PIN_MODO tolerante decide)', r[0]._sesion_ok === true && r[0].id === 501, r);
r = ck({ empleado_id: 501, pin: '1111', token: MEXICO });
check('fts.mexico + PIN: pasa al nodo que compara el PIN', r[0]._sesion_ok === true && r[0].pin === '1111', r);
r = ck({ empleado_id: 501, token: MEXICO });
check('con token, sin PIN = 401 PIN_REQUERIDO', r[0]._sesion_ok === false && r[0].codigo_error === 'PIN_REQUERIDO' && r[0]._http === 401, r);
r = ck({ empleado_id: 501, pin: '1111', token: MEXICO }, 'verificar_pin');
check('verificar_pin con token también pasa (no escribe, lo decide el nodo de hoy)', r[0]._sesion_ok === true, r);
r = ck({ empleado_id: 502, pin: '2222', token: PERSONA });
check('cuenta personal no checa por otro = 403', r[0]._http === 403 && r[0].codigo_error === 'EMPLEADO_NO_CORRESPONDE', r);
r = ck({ empleado_id: 501, pin: '1111', token: PERSONA });
check('cuenta personal checa a sí misma', r[0]._sesion_ok === true, r);
r = ck({ empleado_id: 501, pin: '1111', token: MEXICO_SIN_EQUIPO });
check('general sin equipo = 403', r[0]._http === 403, r);
check('el error trae la forma de Code - Respuesta Error', r[0].success === false && r[0].accion_valida === false && r[0].pin_verificado === false && !!r[0].error_msg, r);

seccion('crear-olvido-checkout / crear-olvido-entrada');
const ol = (body, est) => correr('olvido-sesion', SET, { Webhook: [{ body }] }, est);
r = ol({ empleado_id: 501, attendance_id: 9 });
check('sin token y SIN PIN: pasa igual que hoy (frontend viejo), marcado _sin_pin', r[0]._sesion_ok === true && r[0]._sin_pin === true && r[0].empleado_id === 501, r);
r = correr('olvido-sesion', SET, { Webhook: [{ body: { empleado_id: 501, attendance_id: 9 } }] }, {}, true);
check('con el corte (CORTE_SIN_TOKEN) sin token = 401 SESION_REQUERIDA', r[0]._sesion_ok === false && r[0].codigo === 'SESION_REQUERIDA', r);
r = ol({ empleado_id: 501, attendance_id: 9, token: MEXICO });
check('con token y SIN PIN = 401 PIN_REQUERIDO', r[0].codigo === 'PIN_REQUERIDO', r);
r = ol({ empleado_id: 501, pin: '1111' });
check('con PIN: sale sólo empleado_id', r[0]._sesion_ok === true && r[0].empleado_id === 501 && Object.keys(r[0]).length === 2, r);
r = ol({ empleado_id: 502, pin: '2222', token: PERSONA });
check('olvido con cuenta personal para otro = 403', r[0]._http === 403, r);
r = ol({ pin: '1111' });
check('sin empleado_id = 400', r[0]._http === 400, r);
const pinEst = {};
const op = (pin, reg) => correr('olvido-pin', [reg || ODOO[0]], { Webhook: [{ body: { empleado_id: 501, pin, attendance_id: 9, motivo: 'x' }, headers: {} }], 'Code - Sesion olvido': [{ empleado_id: 501 }] }, pinEst);
r = op('9999');
check('PIN incorrecto = 401', r[0]._http === 401 && r[0].codigo === 'PIN_INCORRECTO', r);
r = op('1111');
check('PIN correcto: entrega el item del Webhook tal cual (+_sesion_ok)', r[0]._sesion_ok === true && r[0].body.attendance_id === 9 && r[0].body.motivo === 'x', r);
r = op('1111', { id: 502, pin: '1111', active: true });
check('registro de Odoo de otro empleado = 404', r[0]._http === 404, r);
r = op('1111', { id: 501, pin: false, active: true });
check('empleado sin PIN en Odoo = no pasa', r[0]._http === 401, r);
for (let i = 0; i < 5; i++) op('0000');
r = ol({ empleado_id: 501, pin: '1111' }, pinEst);
check('5 fallos → bloqueado 15 min (429)', r[0]._http === 429 && r[0].codigo === 'PIN_BLOQUEADO', r);
check('el PIN de Odoo nunca sale en un error', JSON.stringify(op('0000')).indexOf('"pin"') < 0);
r = correr('olvido-pin', [ODOO[0]], { Webhook: [{ body: { empleado_id: 501, attendance_id: 9, motivo: 'x' }, headers: {} }], 'Code - Sesion olvido': [{ empleado_id: 501, _sin_pin: true }] }, {});
check('camino viejo sin PIN: entrega el item del Webhook sin comparar', r[0]._sesion_ok === true && r[0].body.attendance_id === 9, r);
r = op('9999');
check('camino viejo CON PIN incorrecto sigue siendo 401', r[0]._http === 401 || r[0]._http === 429, r);

seccion('panel/derivar-roles e incidencias/resolver');
const pf = (wh, corte) => correr('perfil-sesion', SET, { Webhook: [wh] }, {}, corte);
r = pf({ query: { empleado_id: '502' }, body: {} });
check('sin token: igual que hoy', r[0]._sesion_ok === true && r[0].query.empleado_id === '502', r);
r = pf({ query: { empleado_id: '502' }, body: { token: PERSONA, empleado_id: 502, empleado_ejecutor_id: 502 } });
check('con token: empleado_id ALTERADO se ignora, sale el del token', r[0].query.empleado_id === '501' && r[0].body.empleado_id === 501 && r[0].body.empleado_ejecutor_id === 501, r);
check('el token no sigue aguas abajo', !r[0].body.token, r);
r = pf({ body: { token: MEXICO } });
check('fts.mexico NO abre Mi Perfil (401)', r[0]._http === 401 && r[0].codigo === 'CUENTA_DE_EQUIPO', r);
r = pf({ body: { token: jwt({ sub: 'zz.sin', empleado_id: 9, scopes: ['chats:usar'] }) } });
check('sin miperfil:propio = 401', r[0]._http === 401 && r[0].codigo === 'SIN_ACCESO_MI_PERFIL', r);
r = pf({ body: { token: jwt({ sub: 'zz.sin', scopes: ['miperfil:propio'] }) } });
check('miperfil:propio sin empleado_id = 401', r[0]._http === 401, r);
// panel/derivar-roles acepta GET y POST: el POST llega por la SALIDA 1 del Webhook (fts-chats#28, 5-dic).
const pfPost = wh => correr('perfil-sesion', SET, { Webhook: { ramas: [[], [wh]] } }, {});
r = pfPost({ query: { empleado_id: '502' }, body: { token: PERSONA } });
check('POST (salida 1 del Webhook) con token: sale el empleado del token', r[0]._sesion_ok === true && r[0].query.empleado_id === '501', r);
r = pfPost({ body: { token: 'a.b.c' } });
check('POST con token falso = 401, no FALLO_SESION', r[0]._http === 401 && r[0].codigo === 'SESION_INVALIDA', r);

seccion('miperfil/incidencias (webhook nuevo)');
r = correr('mp-incidencias-verificar', SET, { Webhook: [{ body: { empleado_id: 502 } }] });
check('sin token = 401 (nunca acepta sin token)', r[0]._http === 401 && r[0].codigo === 'SESION_REQUERIDA', r);
r = correr('mp-incidencias-verificar', SET, { Webhook: [{ body: { token: PERSONA, empleado_id: 502 } }] });
check('empleado_id del cuerpo se ignora', r[0].ok && r[0].empleado_id === 501, r);
r = correr('mp-incidencias-verificar', SET, { Webhook: [{ body: { token: MEXICO } }] });
check('fts.mexico = 401', r[0]._http === 401, r);
const ALM = { version: 1, incidencias: [{ id_interno: 'A', empleado_id: 501 }, { id_interno: 'B', empleado_id: 502 }, { id_interno: 'C', empleado_id: '501' }] };
r = correr('mp-incidencias-filtrar', [ALM], { 'Code - Verificar': [{ ok: true, empleado_id: 501 }] });
check('sólo las del empleado del token', r[0].total === 2 && r[0].incidencias.every(i => Number(i.empleado_id) === 501), r);
r = correr('mp-incidencias-filtrar', [{ data: JSON.stringify(ALM) }], { 'Code - Verificar': [{ ok: true, empleado_id: 502 }] });
check('acepta el archivo como texto', r[0].total === 1, r);

seccion('auth/suite-dispositivo (webhook nuevo)');
r = correr('dsp-verificar', SET, { Webhook: [{ body: { accion: 'registrar' } }] });
check('registrar sin token = 401', r[0]._http === 401, r);
r = correr('dsp-verificar', SET, { Webhook: [{ body: { accion: 'registrar', token: MEXICO_SIN_EQUIPO, nombre_equipo: 'Tablet', scopes: ['kiosko:aprobar_equipo'] } }] });
check('registrar: scopes del JWT, no del cuerpo', r[0].ok && r[0].req.scopes.join() === 'kiosko:general' && r[0].req.actor === 'fts.mexico', r);
r = correr('dsp-verificar', SET, { Webhook: [{ body: { accion: 'renovar', refresh: 'abc', token: 'x' } }] });
check('renovar va sólo con el refresh', r[0].ok && Object.keys(r[0].req).join() === 'accion,refresh', r);
r = correr('dsp-verificar', SET, { Webhook: [{ body: { accion: 'borrar' } }] });
check('acción desconocida = 400', r[0]._http === 400, r);
const FILAS = [{ username: 'fts.mexico', nombre: 'Kiosko', activo: true, scopes: 'kiosko:general', hash: 'H-NO-DEBE-SALIR', salt: 'S-NO-DEBE-SALIR' },
  { username: 'zz.persona', nombre: 'Zz', activo: true, empleado_id: 501, scopes: '["kiosko:propio","miperfil:propio"]', hash: 'H2', salt: 'S2' }];
const fir = (base, filas) => correr('dsp-firmar', filas || FILAS, { 'Set - secreto': SET, 'Code - Tras base': [base] });
r = fir({ ok: true, username: 'fts.mexico', tipo: 'kiosko_general', dispositivo_id: 'd-9', refresh: 'f'.repeat(64) });
check('firma JWT de 1 h con el equipo', r[0].ok && r[0].expira_en === 3600, r);
check('ni hash ni sal salen del nodo', JSON.stringify(r).indexOf('NO-DEBE-SALIR') < 0);
const vk = correr('empleados-sesion', SET, { Webhook: [{ body: { token: r[0].token } }], 'Code - Filtrar y mapear': [ROSTER] });
check('el JWT firmado aquí lo acepta kiosk/empleados (mismo secreto, con dsp)', vk[0].total === 2 && vk[0].camino === 'general', vk);
const pl = JSON.parse(Buffer.from(r[0].token.split('.')[1], 'base64url').toString());
check('payload: 1 h, dsp, sin empleado_id en la cuenta de equipo', pl.exp - pl.iat === 3600 && pl.dsp === 'd-9' && pl.empleado_id === undefined, pl);
check('la firma cuadra con crypto de Node', crypto.createHmac('sha256', SEC).update(r[0].token.split('.').slice(0, 2).join('.')).digest('base64url') === r[0].token.split('.')[2]);
r = fir({ ok: true, username: 'zz.persona', tipo: 'personal', dispositivo_id: 'd-2', refresh: 'e'.repeat(64) });
check('equipo personal: empleado_id dentro del token', r[0].ok && r[0].usuario.empleado_id === 501, r);
r = fir({ ok: true, username: 'zz.persona', tipo: 'kiosko_general', dispositivo_id: 'd-2' });
check('equipo general con cuenta sin kiosko:general = 401', r[0]._http === 401 && r[0].error === 'SCOPES_CAMBIARON', r);
r = fir({ ok: true, username: 'fts.mexico', tipo: 'kiosko_general', dispositivo_id: 'd-1' }, [Object.assign({}, FILAS[0], { activo: false })]);
check('cuenta desactivada no renueva', r[0]._http === 401 && r[0].error === 'USUARIO_INACTIVO', r);
r = fir({ ok: true, username: 'fts.mexico', tipo: 'kiosko_general', dispositivo_id: 'd-1' }, [Object.assign({}, FILAS[0], { scopes: 'kiosko:general,miperfil:propio' })]);
check('kiosko:general + miperfil:propio no firma', r[0]._http === 403, r);

console.log('\n' + (fallan ? '✗' : '✓') + ' kiosko-sesion-servidor: ' + pasan + ' pasan, ' + fallan + ' fallan');
process.exit(fallan ? 1 : 0);
