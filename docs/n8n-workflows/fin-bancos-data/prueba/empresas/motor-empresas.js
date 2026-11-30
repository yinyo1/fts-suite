/* Pruebas del motor de Data Bancos con empresas (fts-chats#23). Corre los DOS workflows completos en local
 * (Code - Verificar → SQL como bancos_lector → Code - Armar respuesta) sobre una base sintética (sembrar.py),
 * con el motor de ANTES (REF_ANTES, leído de git) y con el de esta rama.
 *   NODE_PATH=<pg> BANCOS_TEST_DB=databancos_t node motor-empresas.js
 * Lo que exige: sin `empresas`, o con sólo Servicios FTS, la respuesta es IDÉNTICA byte por byte a la de antes. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const { Client, types } = require('pg');
types.setTypeParser(114, v => v);                       // json crudo: se compara el TEXTO que devuelve Postgres
const A = path.resolve(__dirname, '..', '..');
const REF_ANTES = process.env.REF_ANTES || '3ad46e67';   // main antes de fts-chats#23
const SECRETO = 'secreto-de-prueba-local-no-es-el-real-0123456789';
const leerAhora = f => fs.readFileSync(path.join(A, f), 'utf8');
const leerAntes = f => cp.execFileSync('git', ['show', REF_ANTES + ':docs/n8n-workflows/fin-bancos-data/' + f], { cwd: A, encoding: 'utf8', maxBuffer: 1 << 26 });
function motor(leer) {
  const mk = (alcance, sqlFin, armar) => ({
    verificar: leer('code/cripto_jwt.js') + leer('code/verificar.js').replace("const ALCANCE = '__ALCANCE__';", 'const ALCANCE = ' + JSON.stringify(alcance) + ';'),
    sql: leer('base.sql') + '\n' + leer(sqlFin), armar: leer(armar) });
  return { consulta: mk('consulta', 'consulta.sql', 'code/armar_consulta.js'), exportar: mk('exportar', 'exportar.sql', 'code/armar_exportar.js') };
}
const ANTES = motor(leerAntes), AHORA = motor(leerAhora);
const b64u = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function jwt(scopes, sub) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64u(JSON.stringify({ sub: sub || 'prueba', scopes, exp: Math.floor(Date.now() / 1000) + 600 }));
  return h + '.' + p + '.' + b64u(crypto.createHmac('sha256', SECRETO).update(h + '.' + p).digest());
}
const nodo = (code, entrada, refs) => new Function('$input', '$', 'return (async () => {' + code + '\n})()')(
  { first: () => ({ json: entrada }) }, n => ({ item: { json: refs[n] }, first: () => ({ json: refs[n] }) }));
let pg;
async function correr(M, alcance, cuerpo, scopes) {
  const w = M[alcance], body = Object.assign({ token: jwt(scopes) }, cuerpo);
  const v = (await nodo(w.verificar, { body, secret: SECRETO }, { 'Set - secreto': { secret: SECRETO } }))[0].json;
  if (!v.ok) return { http: v.http, cuerpo: v.cuerpo, texto: JSON.stringify(v.cuerpo), crudo: null };
  const i = w.sql.indexOf('SET LOCAL ROLE bancos_lector;'), resto = w.sql.slice(i + 'SET LOCAL ROLE bancos_lector;'.length);
  await pg.query('BEGIN'); await pg.query('SET LOCAL transaction_read_only = on'); await pg.query('SET LOCAL ROLE bancos_lector');
  let crudo; try { crudo = (await pg.query(resto, [v.filtro_b64])).rows[0].r; } finally { await pg.query('ROLLBACK'); }
  const a = (await nodo(w.armar, { r: JSON.parse(crudo) }, { 'Code - Verificar': v }))[0].json;
  return { http: a.http, cuerpo: a.cuerpo, texto: JSON.stringify(a.cuerpo), crudo };
}
const res = []; let fallos = 0;
function ck(n, ok, det) { res.push((ok ? '  ✓ ' : '  ✗ ') + n + (ok ? '' : '  → ' + JSON.stringify(det === undefined ? null : det).slice(0, 400))); if (!ok) fallos++; }
const c2 = x => Math.round(Number(x) * 100);
const parseCsv = csv => csv.replace(/^﻿/, '').split('\r\n').map(l => { const o = []; let c = '', q = false;
  for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; });

(async () => {
  pg = new Client({ host: '/tmp', port: 5433, user: 'postgres', database: process.env.BANCOS_TEST_DB || 'databancos_t' }); await pg.connect();
  const BASE = ['bancos_data:read'], DIR = ['bancos_data:read', 'suite:direccion'];
  const PAG = { cuentas: null, desde: '2026-01-01', hasta: '2026-12-31', dir: -1, offset: 0, sort: 'fecha', texto: '', tipo: '' };

  // ── A · Servicios FTS idéntico byte por byte (motor de antes contra el de ahora) ──
  const LEG = [['sin filtro', {}], ['pantalla al entrar', PAG], ['texto spei cargos', Object.assign({}, PAG, { texto: 'spei', tipo: 'cargo' })],
    ['orden monto', { sort: 'monto', dir: -1 }], ['orden desc asc', { sort: 'desc', dir: 1 }], ['orden periodo', { sort: 'periodo' }], ['orden emp sin LLC (cae en fecha)', { sort: 'emp', dir: 1 }],
    ['cero cuentas', { cuentas: [] }], ['una cuenta', { cuentas: ['jeeves'] }], ['offset', { offset: 20 }], ['fechas', { desde: '2026-03-01', hasta: '2026-03-31' }]];
  const VAR = [['', x => x], [" + empresas ['sfts']", x => Object.assign({}, x, { empresas: ['sfts'] })], [' + empresas []', x => Object.assign({}, x, { empresas: [] })],
               [" + empresas 'llc' (no es lista)", x => Object.assign({}, x, { empresas: 'llc' })]];
  let nA = 0, okA = 0, sinFilas = 0;
  for (const sc of [BASE, DIR]) for (const [n, b] of LEG) for (const [nv, fv] of VAR) for (const alc of ['consulta', 'exportar']) {
    for (const ext of (alc === 'exportar' ? [{ formato: 'csv' }, { formato: 'filas', cols: ['fecha', 'monto', 'desc', 'periodo', 'tipo'] }] : [{}])) {
      const antes = await correr(ANTES, alc, Object.assign({}, b, ext), sc), ahora = await correr(AHORA, alc, fv(Object.assign({}, b, ext)), sc);
      nA++; const ok = antes.http === 200 && antes.texto === ahora.texto && antes.crudo === ahora.crudo; if (ok) okA++;
      if (antes.cuerpo.total > 0) sinFilas++;
      if (!ok) ck('A idéntico: ' + n + nv + ' · ' + alc + ' · ' + (sc.length > 1 ? 'con' : 'sin') + ' dirección', false, [antes.http, ahora.http, antes.texto.length, ahora.texto.length]);
    }
  }
  ck('A · Servicios FTS idéntico byte por byte en ' + nA + ' pedidos (SQL crudo y respuesta final)', okA === nA, [okA, nA]);
  ck('A · la comparación no es vacía: hay pedidos con filas', sinFilas > nA / 2, sinFilas);
  const leg = (await correr(AHORA, 'consulta', {}, BASE)).cuerpo;
  ck('A · sin LLC no hay ninguna llave nueva', !('corte_llc' in leg) && leg.filas.every(f => !('emp' in f) && !('tras' in f)) && leg.catalogo.every(c => !('emp' in c)) && !('empresas' in leg.filtro));
  ck('A · sin LLC no aparece ninguna cuenta de Chase', leg.catalogo.every(c => c.banco !== 'Chase') && leg.filas.every(f => f.banco !== 'Chase'), leg.catalogo.map(c => c.cid));

  // ── B · usuario sin permiso ──
  for (const alc of ['consulta', 'exportar']) for (const e of [['llc'], ['sfts', 'llc']]) {
    const r = await correr(AHORA, alc, { empresas: e }, BASE);
    ck('B · sin suite:direccion pedir ' + JSON.stringify(e) + ' en ' + alc + ' → 403 EMPRESA_SIN_PERMISO, sin datos', r.http === 403 && r.cuerpo.error === 'EMPRESA_SIN_PERMISO' && !r.cuerpo.filas && !r.cuerpo.csv, [r.http, r.cuerpo.error]);
  }
  const sinScope = await correr(AHORA, 'consulta', { empresas: ['llc'] }, ['suite:direccion']);
  ck('B · suite:direccion sin bancos_data:read → 403 SCOPE_INSUFICIENTE', sinScope.http === 403 && sinScope.cuerpo.error === 'SCOPE_INSUFICIENTE', [sinScope.http, sinScope.cuerpo.error]);

  // camino directo (otras palabras, como superusuario de la base de pruebas)
  const D = (await pg.query(`SELECT (SELECT count(*) FROM bancos.v_chase_movimientos)::int AS n, (SELECT count(*) FROM bancos.chase_estados)::int AS est_todos,
     (SELECT count(*) FROM bancos.v_chase_estados)::int AS est_ok, (SELECT max(periodo_fin)::text FROM bancos.v_chase_estados) AS corte,
     (SELECT sum(monto)::text FROM bancos.v_chase_movimientos WHERE producto = 'cheques') AS neto_chk, (SELECT sum(-monto)::text FROM bancos.v_chase_movimientos WHERE producto = 'tarjeta') AS neto_tc,
     (SELECT count(*) FROM bancos.v_chase_movimientos WHERE producto = 'tarjeta')::int AS n_tc`)).rows[0];

  // ── C · sólo LLC ──
  const llc = (await correr(AHORA, 'consulta', { empresas: ['llc'] }, DIR)).cuerpo;
  ck('C · sólo LLC: 200 y total = movimientos de Chase validados', llc.ok && llc.total === D.n && D.n > 0, [llc.total, D.n]);
  ck('C · sólo LLC: las cuentas son las dos de Chase y nada más', llc.catalogo.map(c => c.cid).join() === 'chase-cheques-0001,chase-tarjeta-4321' && llc.catalogo.every(c => c.emp === 'llc' && c.mon === 'USD' && /^…\d{4}$/.test(c.masc)), llc.catalogo);
  ck('C · sólo LLC: todas las filas son de la LLC y en USD', llc.filas.length === D.n && llc.filas.every(f => f.emp === 'llc' && f.mon === 'USD' && f.banco === 'Chase'));
  ck('C · sólo LLC: un solo total, de la LLC en USD', llc.por_moneda.length === 1 && llc.por_moneda[0].emp === 'llc' && llc.por_moneda[0].mon === 'USD' && llc.por_moneda[0].n === D.n, llc.por_moneda);
  ck('C · sólo LLC: neto = cheques + tarjeta invertida (directo)', c2(llc.por_moneda[0].neto) === c2(D.neto_chk) + c2(D.neto_tc), [llc.por_moneda[0].neto, D.neto_chk, D.neto_tc]);
  ck('C · sólo LLC: sin «datos al» de Servicios FTS, con el último corte', llc.actualizado === null && llc.corte_llc === D.corte, [llc.actualizado, llc.corte_llc]);
  const tc = llc.filas.filter(f => f.cid === 'chase-tarjeta-4321'), chk = llc.filas.filter(f => f.cid === 'chase-cheques-0001');
  ck('C · tarjeta: una compra sale como cargo (negativo) y un pago como abono', tc.length === D.n_tc && tc.some(f => /COMERCIO PRUEBA UNO/.test(f.desc) && Number(f.monto) < 0 && f.tipo === 'cargo') && tc.some(f => /Payment Thank You/.test(f.desc) && Number(f.monto) === 1500 && f.tipo === 'abono'), tc.map(f => [f.desc.slice(0, 18), f.monto]));
  ck('C · tarjeta: «PAGO TIENDA» es cargo (el signo manda, no la palabra)', tc.some(f => /PAGO TIENDA/.test(f.desc) && Number(f.monto) < 0));

  // ── D · las dos ──
  const dos = (await correr(AHORA, 'consulta', { empresas: ['llc', 'sfts'] }, DIR)).cuerpo;
  ck('D · las dos: total = Servicios FTS + LLC', dos.total === leg.total + llc.total, [dos.total, leg.total, llc.total]);
  ck('D · las dos: cada fila trae su empresa y su moneda', dos.filas.every(f => (f.emp === 'sfts' || f.emp === 'llc') && /^[A-Z]{3}$/.test(f.mon)));
  ck('D · las dos: los totales salen por empresa y moneda, nunca mezclados', dos.por_moneda.map(o => o.emp + ':' + o.mon).join() === 'sfts:MXN,sfts:USD,llc:USD', dos.por_moneda.map(o => o.emp + ':' + o.mon));
  ck('D · las dos: los totales de Servicios FTS son los de siempre, al centavo', leg.por_moneda.every(o => { const x = dos.por_moneda.find(y => y.emp === 'sfts' && y.mon === o.mon); return x && x.n === o.n && x.abonos === o.abonos && x.cargos === o.cargos && x.neto === o.neto; }), [leg.por_moneda, dos.por_moneda]);
  ck('D · las dos: el total de la LLC es el mismo que viéndola sola', JSON.stringify(dos.por_moneda.find(o => o.emp === 'llc')) === JSON.stringify(llc.por_moneda[0]));
  ck('D · las dos: no existe un gran total', !('gran_total' in dos) && dos.por_moneda.every(o => o.emp && o.mon));
  ck('D · las dos: cuentas = las de siempre + las dos de Chase', dos.catalogo.length === leg.catalogo.length + 2 && dos.catalogo.filter(c => c.emp === 'llc').length === 2, dos.catalogo.map(c => c.cid));
  ck('D · las dos: el filtro que se devuelve dice las dos empresas', JSON.stringify(dos.filtro.empresas) === '["sfts","llc"]', dos.filtro.empresas);
  const soloChk = (await correr(AHORA, 'consulta', { empresas: ['sfts', 'llc'], cuentas: ['chase-cheques-0001'] }, DIR)).cuerpo;
  ck('D · filtro de cuentas con las dos empresas', soloChk.total === chk.length && soloChk.filas.every(f => f.cid === 'chase-cheques-0001'), soloChk.total);
  const ord = (await correr(AHORA, 'consulta', { empresas: ['sfts', 'llc'], sort: 'emp', dir: -1 }, DIR)).cuerpo;
  ck('D · ordenar por empresa', ord.filas[0].emp === 'llc' && ord.filas[ord.filas.length - 1].emp === 'sfts', [ord.filas[0].emp]);
  const txt = (await correr(AHORA, 'consulta', { empresas: ['sfts', 'llc'], texto: 'prueba', tipo: 'cargo' }, DIR)).cuerpo;
  ck('D · texto y tipo filtran las dos empresas', txt.total > 0 && txt.filas.every(f => f.tipo === 'cargo' && /prueba/i.test(f.desc + f.ref)) && txt.filas.some(f => f.emp === 'llc') && txt.filas.some(f => f.emp === 'sfts'), txt.total);

  // ── E · un estado que no cuadra no se muestra ──
  ck('E · la base tiene un estado de Chase que NO cuadra', D.est_todos === D.est_ok + 1, [D.est_todos, D.est_ok]);
  const tcCat = llc.catalogo.find(c => c.cid === 'chase-tarjeta-4321');
  ck('E · el ciclo que no cuadra (2026-04) no está en la cobertura ni en los cortes', tcCat.periodos.join() === '2026-03' && tcCat.cortes.join() === '2026-03-17', [tcCat.periodos, tcCat.cortes]);
  ck('E · ninguna fila viene del estado que no cuadra', tc.every(f => f.periodo === '2026-03' && f.corte === '2026-03-17'));

  // ── F · corte de la tarjeta ──
  ck('F · la tarjeta lleva su fecha de cierre; cheques no lleva corte', tc.every(f => f.corte === '2026-03-17') && chk.every(f => f.corte === null) && llc.catalogo.find(c => c.cid === 'chase-cheques-0001').cortes === null);
  ck('F · el corte no es fin de mes y hay movimientos de febrero en el ciclo de marzo', tc.some(f => f.fecha.slice(0, 7) === '2026-02' && f.periodo === '2026-03'), tc.map(f => f.fecha));

  // ── G · traspaso ──
  const tras = llc.filas.filter(f => f.tras);
  ck('G · traspaso: exactamente el par que el lector cruzó (sale de cheques, entra a la tarjeta)', tras.length === 2 && tras.some(f => f.cid === 'chase-cheques-0001' && Number(f.monto) === -1500) && tras.some(f => f.cid === 'chase-tarjeta-4321' && Number(f.monto) === 1500), tras.map(f => [f.cid, f.monto]));
  ck('G · una devolución de un comercio no es traspaso', tc.some(f => /DEVOLUCION/.test(f.desc) && f.tras === false));
  ck('G · Servicios FTS nunca lleva la marca', dos.filas.filter(f => f.emp === 'sfts').every(f => f.tras === false && f.corte === null));

  // ── H · descarga ──
  const csvR = await correr(AHORA, 'exportar', { empresas: ['sfts', 'llc'], formato: 'csv', cols: ['fecha', 'monto', 'desc', 'cuenta', 'periodo', 'tipo'] }, DIR);
  const filasCsv = parseCsv(csvR.cuerpo.csv), cab = filasCsv[0], cu = filasCsv.slice(1);
  ck('H · CSV: lleva Empresa y Moneda aunque la pantalla no las pida', cab.join() === 'Empresa,Fecha,Monto,Moneda,Descripción,Cuenta,Tipo,Mes del estado' && csvR.cuerpo.csv.charCodeAt(0) === 0xFEFF, cab);
  ck('H · CSV: trae todo lo seleccionado', cu.length === dos.total && csvR.cuerpo.total === dos.total, [cu.length, dos.total]);
  const sumas = {}; cu.forEach(f => { const k = f[0] + '|' + f[3]; sumas[k] = (sumas[k] || 0) + c2(f[2]); });
  const NOM = { sfts: 'Servicios FTS', llc: 'FTS LLC' };
  ck('H · CSV: sus sumas por empresa y moneda = los totales de la pantalla, al centavo', dos.por_moneda.every(o => sumas[NOM[o.emp] + '|' + o.mon] === c2(o.neto)) && Object.keys(sumas).length === dos.por_moneda.length, [sumas, dos.por_moneda]);
  ck('H · CSV: corte de la tarjeta y traspaso escritos', cu.some(f => f[7] === '2026-03 (corte 2026-03-17)') && cu.filter(f => f[6].indexOf('(traspaso)') > 0).length === 2);
  const filR = (await correr(AHORA, 'exportar', { empresas: ['llc'], formato: 'filas' }, DIR)).cuerpo;
  ck('H · filas para Excel: sólo la LLC, con Empresa primero', filR.cols.join() === 'emp,fecha,monto,mon,desc,banco,cuenta' && filR.filas.length === llc.total && filR.filas.every(f => f.emp === 'FTS LLC' && f.mon === 'USD'), filR.cols);

  console.log(res.join('\n')); console.log('\n  ' + (res.length - fallos) + '/' + res.length + (fallos ? '  ✗ ROJO' : '  ✓ verde'));
  await pg.end(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error('FALLO', e); process.exit(2); });
