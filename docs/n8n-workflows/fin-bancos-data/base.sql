-- ═══ fin/bancos-data · la base común de las dos consultas (issue #370) ═══
-- SÓLO LECTURA, como bancos_lector y sobre vistas. Este módulo jamás escribe en el esquema bancos.
-- Parámetro 1 = el filtro en JSON, codificado en base64 por `Code - Verificar` (una lista separada por comas
-- no aguanta un JSON; base64 no lleva comas). Ningún valor del usuario se concatena al SQL.
--
-- u   : BBVA (v_movimientos_validados) + Jeeves (PDF de ciclos validados) en una sola forma. Jeeves
--       hoy tiene 0 filas; el día que haya ciclos validados, sus tarjetas entran solas al catálogo.
--       Convención de la pantalla: cargo NEGATIVO, abono POSITIVO. En Jeeves monto_mxn positivo es
--       cargo, por eso se invierte. Jeeves es UNA cuenta (un estado por ciclo); la tarjeta de cada
--       movimiento va enmascarada a 4 dígitos en Referencia.
-- flt : el filtro del usuario. Cuentas NULL = todas; [] = ninguna.
--
-- EMPRESAS (fts-chats#23). `empresas` sólo llega en el filtro cuando el usuario pidió FTS LLC y su token trae
-- suite:direccion (lo decide `Code - Verificar`). Sin esa llave todo corre como antes: las ramas de la LLC
-- no devuelven filas y el JSON se arma con las MISMAS llaves en el MISMO orden (la respuesta es idéntica).
-- Con la llave (modo ext): Chase de la LLC entra desde v_chase_* (otra empresa, USD), cada fila lleva su
-- empresa, el corte de la tarjeta y la marca de traspaso; los totales salen por EMPRESA y moneda.
-- Chase tarjeta guarda + cargo: aquí se invierte, como Jeeves. Traspaso = par que el lector ya cruzó
-- (v_chase_cruce_pagos: mismo monto, ±5 días, contra un retiro electrónico de cheques).
SET LOCAL ROLE bancos_lector;
WITH p AS (SELECT q.f,
                  jsonb_typeof(q.f->'empresas') = 'array' AS ext,
                  (jsonb_typeof(q.f->'empresas') IS DISTINCT FROM 'array' OR q.f->'empresas' ? 'sfts') AS v_sfts,
                  (jsonb_typeof(q.f->'empresas') = 'array' AND q.f->'empresas' ? 'llc') AS v_llc
           FROM (SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS f) q),
par AS (SELECT c.tarjeta_movimiento_id AS t, c.cheques_movimiento_id AS c
        FROM bancos.v_chase_cruce_pagos c
        WHERE (SELECT v_llc FROM p) AND c.cheques_movimiento_id IS NOT NULL AND c.cheques_seccion = 'electronicwithdrawals'),
u AS (
  SELECT 'B' AS src, m.movimiento_id AS ord, m.fecha_operacion AS fecha, (m.abono - m.cargo) AS monto, m.moneda::text AS mon,
         coalesce(m.descripcion, '') AS descr, m.banco, m.alias, m.numero_mask AS masc,
         lower(regexp_replace(m.banco || '-' || m.alias || '-' || right(m.numero_mask, 4), '[^A-Za-z0-9]+', '-', 'g')) AS cid,
         coalesce(m.referencia, '') AS ref, m.periodo, m.archivo AS fuente, m.sha256,
         'sfts' AS emp, NULL::date AS corte, false AS tras
  FROM bancos.v_movimientos_validados m
  WHERE (SELECT v_sfts FROM p)
  UNION ALL
  SELECT 'J', j.movimiento_id, coalesce(j.fecha, j.fecha_hora::date), -j.monto_mxn, 'MXN',
         coalesce(j.comercio, ''), 'Jeeves', 'Tarjeta corporativa', '',
         'jeeves', coalesce('Tarjeta …' || j.tarjeta, ''), j.ciclo, c.archivo, c.sha256,
         'sfts', NULL::date, false
  FROM bancos.v_jeeves_movimientos_pdf j JOIN bancos.v_jeeves_ciclos c ON c.ciclo = j.ciclo
  WHERE (SELECT v_sfts FROM p)
  UNION ALL
  SELECT 'C', k.movimiento_id, k.fecha, CASE WHEN k.producto = 'tarjeta' THEN -k.monto ELSE k.monto END, k.moneda::text,
         coalesce(k.descripcion, ''), 'Chase', CASE WHEN k.producto = 'tarjeta' THEN 'Tarjeta' ELSE 'Cheques' END, k.cuenta_mask,
         lower(regexp_replace('chase-' || k.producto || '-' || right(k.cuenta_mask, 4), '[^A-Za-z0-9]+', '-', 'g')),
         coalesce('Tarjeta …' || k.tarjeta, ''), k.ciclo::text, e.nombre_canonico, e.sha256,
         'llc', CASE WHEN k.producto = 'tarjeta' THEN e.periodo_fin END,
         (k.movimiento_id IN (SELECT t FROM par) OR k.movimiento_id IN (SELECT c FROM par))
  FROM bancos.v_chase_movimientos k JOIN bancos.v_chase_estados e ON e.estado_id = k.estado_id
  WHERE (SELECT v_llc FROM p)
),
x AS (SELECT u.*, CASE WHEN u.monto < 0 THEN 'cargo' ELSE 'abono' END AS tipo, trim(u.alias || ' ' || u.masc) AS cuenta FROM u),
flt AS (
  SELECT x.* FROM x CROSS JOIN p
  WHERE (p.f->>'desde' IS NULL OR x.fecha >= (p.f->>'desde')::date)
    AND (p.f->>'hasta' IS NULL OR x.fecha <= (p.f->>'hasta')::date)
    AND (jsonb_typeof(p.f->'cuentas') IS DISTINCT FROM 'array' OR x.cid IN (SELECT jsonb_array_elements_text(p.f->'cuentas')))
    AND (coalesce(p.f->>'tipo', '') = '' OR x.tipo = p.f->>'tipo')
    AND (coalesce(p.f->>'texto', '') = '' OR strpos(lower(x.descr), lower(p.f->>'texto')) > 0
                                          OR strpos(lower(x.ref), lower(p.f->>'texto')) > 0)
),
por_moneda AS (
  SELECT coalesce(json_agg(json_build_object('mon', mon, 'n', n, 'abonos', abonos, 'cargos', cargos, 'neto', neto) ORDER BY mon), '[]') AS j
  FROM (SELECT mon, count(*) AS n,
               coalesce(sum(monto) FILTER (WHERE monto > 0), 0)::text AS abonos,
               coalesce(sum(monto) FILTER (WHERE monto < 0), 0)::text AS cargos,
               coalesce(sum(monto), 0)::text AS neto
        FROM flt GROUP BY mon) s
),
-- modo ext: los totales por EMPRESA y moneda (los dólares de BBVA y los de Chase son de dos empresas)
por_empresa AS (
  SELECT coalesce(json_agg(json_build_object('emp', emp, 'mon', mon, 'n', n, 'abonos', abonos, 'cargos', cargos, 'neto', neto)
                           ORDER BY CASE emp WHEN 'sfts' THEN 0 ELSE 1 END, mon), '[]') AS j
  FROM (SELECT emp, mon, count(*) AS n,
               coalesce(sum(monto) FILTER (WHERE monto > 0), 0)::text AS abonos,
               coalesce(sum(monto) FILTER (WHERE monto < 0), 0)::text AS cargos,
               coalesce(sum(monto), 0)::text AS neto
        FROM flt GROUP BY emp, mon) s
)
