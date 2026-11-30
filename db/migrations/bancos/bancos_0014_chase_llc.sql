-- ═══════════════════════════════════════════════════════════════════════════
-- bancos_0014 · Chase de FTS Full Technology Systems LLC: otra empresa en el mismo buzón (fts-chats#23)
--
-- Chase es de la LLC, en USD. NO es de Servicios FTS: sus estados viven en tablas propias
-- (chase_estados, chase_movimientos) y ninguna vista de Servicios FTS (v_estados_validados,
-- v_movimientos_validados, Data Bancos, estado de resultados, cotejo) las lee. Nada se suma con pesos.
--
--   1. bancos.archivos.empresa: la empresa como dato de cada archivo. Se llena Servicios FTS en lo ya identificado
--      (BBVA, Jeeves, Payana); lo no identificado queda vacío hasta leerse (los de Chase, al reprocesarse).
--   2. chase_estados + chase_movimientos: un estado por archivo y versión del lector, con V1/V2 y su detalle.
--      monto de chase_movimientos = efecto en el saldo de ESA cuenta:
--        cheques: + entra, − sale · tarjeta: + cargo (sube la deuda), − pago o crédito.
--   3. Vistas de sólo lectura: chase_estados_vigentes, v_chase_estados (validados), v_chase_movimientos,
--      v_chase_cadena (V3: saldo inicial = saldo final del anterior, por cuenta; el primero queda
--      «sin_anterior») y v_chase_cruce_pagos (cada crédito de la tarjeta contra un retiro de cheques del
--      mismo monto en ±5 días; es verificación, no bloquea nada).
--   4. Solicitud: dos fuentes nuevas, 'chase_cheques' (diario 122) y 'chase_tarjeta' (diario 123), desde
--      noviembre 2026. f_faltantes las resuelve contra chase_estados; f_acuse las nombra y en USD.
--      Instrucciones del correo: cómo bajarlos, y que los de la LLC SÍ van al mismo buzón.
--
-- ⚠️ SE APLICA ANTES del merge del lector (mitad tolerante, CLAUDE.md §8): sin el lector, las tablas
-- quedan vacías y nada cambia; sin la migración, el lector deja el archivo como «falta la migración».
-- Sin datos bancarios (repo público): ni números de cuenta ni montos. Etiquetas de dólar con nombre (§20 #10).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. empresa de cada archivo ──
ALTER TABLE bancos.archivos ADD COLUMN IF NOT EXISTS empresa text;
ALTER TABLE bancos.archivos DROP CONSTRAINT IF EXISTS archivos_empresa_valida;
ALTER TABLE bancos.archivos ADD CONSTRAINT archivos_empresa_valida
  CHECK (empresa IS NULL OR empresa IN ('Servicios FTS SA de CV', 'FTS Full Technology Systems LLC'));
-- bancos_app escribe archivos por COLUMNA (bancos_0001): la columna nueva necesita su propio permiso
GRANT UPDATE (empresa) ON bancos.archivos TO bancos_app;
COMMENT ON COLUMN bancos.archivos.empresa IS 'Empresa dueña del estado de cuenta. Vacía = todavía sin identificar (un PDF que no se pudo leer o de un banco sin lector).';
-- Lo ya identificado como de Servicios FTS (BBVA, Jeeves, Payana) se llena; lo ajeno por RFC o razón social y lo no
-- identificado (pdf, desconocido, de otro banco: ahí están los de Chase recibidos antes del lector) queda vacío.
UPDATE bancos.archivos SET empresa = 'Servicios FTS SA de CV'
 WHERE empresa IS NULL AND tipo_detectado IN ('bbva_estado', 'jeeves', 'jeeves_csv', 'payana')
   AND coalesce(motivo, '') !~* '(RFC distinto|otra razón social|no es de una cuenta de Servicios FTS)';

-- ── 2. estados y movimientos de Chase ──
CREATE TABLE IF NOT EXISTS bancos.chase_estados (
  id              bigserial     PRIMARY KEY,
  archivo_id      bigint        NOT NULL REFERENCES bancos.archivos(id),
  parser_version  text          NOT NULL,
  empresa         text          NOT NULL CHECK (empresa = 'FTS Full Technology Systems LLC'),
  producto        text          NOT NULL CHECK (producto IN ('cheques','tarjeta')),
  cuenta_mask     text          NOT NULL,                 -- últimos 4; el número completo no se guarda
  ciclo           char(7)       NOT NULL CHECK (ciclo ~ '^[0-9]{4}-(0[1-9]|1[0-2])'),   -- mes del cierre
  periodo_inicio  date          NOT NULL,
  periodo_fin     date          NOT NULL,
  moneda          char(3)       NOT NULL CHECK (moneda = 'USD'),
  saldo_inicial   numeric(18,2) NOT NULL,
  saldo_final     numeric(18,2) NOT NULL,
  resumen         jsonb         NOT NULL DEFAULT '{}'::jsonb,
  num_movimientos integer       NOT NULL,
  paginas         integer       NOT NULL,
  v_ok            boolean       NOT NULL,                 -- V1 y V2 al centavo
  v_detalle       jsonb         NOT NULL DEFAULT '{}'::jsonb,
  huella          text          NOT NULL,
  corrida_id      bigint        REFERENCES bancos.corridas(id),
  creado_at       timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (archivo_id, parser_version),
  CHECK (periodo_fin >= periodo_inicio)
);
CREATE INDEX IF NOT EXISTS chase_estados_cuenta_ciclo ON bancos.chase_estados (producto, cuenta_mask, ciclo);

CREATE TABLE IF NOT EXISTS bancos.chase_movimientos (
  id          bigserial     PRIMARY KEY,
  estado_id   bigint        NOT NULL REFERENCES bancos.chase_estados(id),
  renglon     integer       NOT NULL,
  pagina      integer       NOT NULL,
  seccion     text          NOT NULL,       -- cheques: partida del resumen; tarjeta: cargos o creditos, o su título
  fecha       date          NOT NULL,
  descripcion text,
  monto       numeric(18,2) NOT NULL,       -- efecto en el saldo de esa cuenta (ver encabezado)
  tarjeta     char(4),                      -- tarjeta: últimos 4 del tarjetahabiente
  hash        text          NOT NULL,
  UNIQUE (estado_id, renglon)
);
CREATE INDEX IF NOT EXISTS chase_movimientos_estado ON bancos.chase_movimientos (estado_id);

-- ── 3. vistas ──
CREATE OR REPLACE VIEW bancos.chase_estados_vigentes AS
SELECT DISTINCT ON (e.archivo_id) e.* FROM bancos.chase_estados e ORDER BY e.archivo_id, e.id DESC;

CREATE OR REPLACE VIEW bancos.v_chase_estados AS
SELECT e.id AS estado_id, e.empresa, e.producto, e.cuenta_mask, e.ciclo, e.periodo_inicio, e.periodo_fin, e.moneda,
       e.saldo_inicial, e.saldo_final, e.num_movimientos, e.paginas, e.parser_version, a.nombre_canonico, a.sha256
FROM bancos.chase_estados_vigentes e JOIN bancos.archivos a ON a.id = e.archivo_id
WHERE a.estado = 'validado' AND e.v_ok;

CREATE OR REPLACE VIEW bancos.v_chase_movimientos AS
SELECT m.id AS movimiento_id, v.estado_id, v.empresa, v.producto, v.cuenta_mask, v.ciclo, v.moneda,
       m.renglon, m.pagina, m.seccion, m.fecha, m.descripcion, m.monto, m.tarjeta
FROM bancos.chase_movimientos m JOIN bancos.v_chase_estados v ON v.estado_id = m.estado_id;

-- V3: cada estado contra el anterior de la MISMA cuenta. El primero de la cadena queda «sin_anterior».
CREATE OR REPLACE VIEW bancos.v_chase_cadena AS
SELECT x.*, CASE WHEN x.ciclo_anterior IS NULL THEN 'sin_anterior'
                 WHEN to_char(to_date(x.ciclo_anterior || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM') <> x.ciclo THEN 'hueco'
                 WHEN x.saldo_inicial = x.saldo_final_anterior THEN 'ok' ELSE 'descuadre' END AS v3,
       x.saldo_inicial - x.saldo_final_anterior AS diferencia
FROM (SELECT v.*, lag(v.ciclo) OVER w AS ciclo_anterior, lag(v.saldo_final) OVER w AS saldo_final_anterior
      FROM bancos.v_chase_estados v WINDOW w AS (PARTITION BY v.producto, v.cuenta_mask ORDER BY v.ciclo)) x;

-- Cruce entre cuentas: un crédito de la tarjeta (monto negativo) contra un retiro de cheques del mismo monto, ±5 días.
-- Es verificación: no bloquea ninguna validación. Un crédito sin par puede ser una devolución de un comercio.
CREATE OR REPLACE VIEW bancos.v_chase_cruce_pagos AS
SELECT t.movimiento_id AS tarjeta_movimiento_id, t.ciclo AS tarjeta_ciclo, t.fecha AS tarjeta_fecha, -t.monto AS monto,
       c.movimiento_id AS cheques_movimiento_id, c.fecha AS cheques_fecha, c.seccion AS cheques_seccion
FROM bancos.v_chase_movimientos t
LEFT JOIN LATERAL (SELECT c.* FROM bancos.v_chase_movimientos c
                    WHERE c.producto = 'cheques' AND c.monto = t.monto AND abs(c.fecha - t.fecha) <= 5
                    ORDER BY abs(c.fecha - t.fecha), c.movimiento_id LIMIT 1) c ON true
WHERE t.producto = 'tarjeta' AND t.monto < 0;

-- ── 4. solicitud ──
ALTER TABLE bancos.fuentes_solicitud DROP CONSTRAINT IF EXISTS fuentes_solicitud_tipo_check;
ALTER TABLE bancos.fuentes_solicitud ADD CONSTRAINT fuentes_solicitud_tipo_check CHECK (tipo IN ('bbva','payana','jeeves','chase'));
INSERT INTO bancos.fuentes_solicitud (clave, etiqueta, tipo, journal_odoo, tipo_archivo, periodo_inicio, orden) VALUES
  ('chase_cheques', 'Chase cheques, FTS LLC (USD)', 'chase', 122, 'chase_cheques', '2026-11', 7),
  ('chase_tarjeta', 'Chase tarjeta, FTS LLC, estado general de la cuenta (USD)', 'chase', 123, 'chase_tarjeta', '2026-11', 8)
ON CONFLICT (clave) DO NOTHING;

UPDATE bancos.plantillas_correo SET version = version + 1, actualizado_at = now(), cuerpo_html = replace(cuerpo_html,
$viejo$
<p style="margin:0 0 6px"><b>Jeeves</b></p>$viejo$,
$nuevo$
<p style="margin:0 0 6px"><b>Chase (FTS Full Technology Systems LLC)</b></p>
<ol style="margin:0 0 10px">
<li>Entrar a chase.com con el usuario de la empresa.</li>
<li>En la cuenta, ir a More y luego a Statements.</li>
<li>Cheques: descargar el estado del mes en PDF.</li>
<li>Tarjeta: descargar el estado GENERAL de la cuenta (el de todos los tarjetahabientes), no el de una persona. Su corte no es fin de mes.</li>
</ol>
<p style="margin:0 0 10px">Los estados de la LLC van al mismo buzón: el sistema reconoce la empresa por el contenido y los guarda aparte. No se mezclan con los de Servicios FTS.</p>
<p style="margin:0 0 6px"><b>Jeeves</b></p>$nuevo$)
WHERE clave = 'instrucciones' AND cuerpo_html NOT LIKE '%Chase (FTS Full Technology Systems LLC)%';

CREATE OR REPLACE FUNCTION bancos.f_faltantes(p_hoy date)
RETURNS TABLE (fuente text, etiqueta text, tipo text, orden integer, cuenta_id integer, numero_mask text, moneda char(3),
               periodo char(7), motivo text, detalle text, disponible_desde date, dias_habiles integer,
               es_mes_reciente boolean, archivo text, sha256 text, pagina integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = bancos, pg_temp AS $fn$
WITH lim AS (SELECT bancos.periodo_exigible(p_hoy) AS ultimo),
fu AS (
  SELECT f.*, c.id AS cuenta_id, c.numero_mask, coalesce(c.moneda, CASE WHEN f.clave = 'usd' OR f.tipo = 'chase' THEN 'USD' ELSE 'MXN' END)::char(3) AS moneda
  FROM bancos.fuentes_solicitud f
  LEFT JOIN LATERAL (SELECT * FROM bancos.cuentas c WHERE c.journal_odoo = f.journal_odoo AND c.activa ORDER BY c.id LIMIT 1) c ON true
  WHERE f.activa
),
-- #352: Jeeves se puede pedir desde el primer día hábil DESPUÉS de la Statement Date (el día 1), así que su último mes exigible puede ir un mes atrás
ult AS (
  SELECT fu.clave, CASE WHEN fu.tipo = 'jeeves' AND p_hoy < bancos.disponible_jeeves(lim.ultimo)
                        THEN to_char(to_date(lim.ultimo || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM')::char(7) ELSE lim.ultimo END AS ultimo
  FROM fu, lim
),
per AS (
  SELECT fu.*, to_char(g, 'YYYY-MM')::char(7) AS periodo, u.ultimo
  FROM fu JOIN ult u ON u.clave = fu.clave,
       generate_series(to_date(fu.periodo_inicio || '-01', 'YYYY-MM-DD'), to_date(u.ultimo || '-01', 'YYYY-MM-DD'), interval '1 month') g
  WHERE coalesce(fu.tipo_archivo, '') <> 'jeeves_csv'
  UNION ALL
  -- el CSV de Jeeves es un archivo por año: un renglón por año (diciembre en los años cerrados, el último mes exigible en el año en curso)
  SELECT fu.*, CASE WHEN y < extract(year FROM to_date(u.ultimo || '-01', 'YYYY-MM-DD'))::int THEN (y::text || '-12')::char(7) ELSE u.ultimo END, u.ultimo
  FROM fu JOIN ult u ON u.clave = fu.clave,
       generate_series(substr(fu.periodo_inicio, 1, 4)::int, extract(year FROM to_date(u.ultimo || '-01', 'YYYY-MM-DD'))::int) y
  WHERE fu.tipo_archivo = 'jeeves_csv'
),
bbva AS (
  SELECT p.clave, p.periodo,
    (SELECT jsonb_build_object('estado_id', e.id, 'v3', v3.resultado, 'archivo', a.nombre_canonico, 'sha', a.sha256)
       FROM bancos.estados_vigentes e JOIN bancos.archivos a ON a.id = e.archivo_id
       LEFT JOIN LATERAL (SELECT resultado FROM bancos.validaciones_v3 v WHERE v.estado_id = e.id ORDER BY v.id DESC LIMIT 1) v3 ON true
      WHERE e.cuenta_id = p.cuenta_id AND e.periodo = p.periodo AND a.estado = 'validado' AND e.v1_ok AND e.v2_ok
      ORDER BY e.id LIMIT 1) AS val,
    (SELECT jsonb_build_object('archivo', a.nombre_original, 'sha', a.sha256, 'motivo', a.motivo)
       FROM bancos.archivos a JOIN bancos.estados_vigentes e ON e.archivo_id = a.id
       JOIN bancos.duplicados_logicos d ON d.estado_id = e.id AND NOT d.mismo_contenido
      WHERE a.cuenta_id = p.cuenta_id AND a.periodo = p.periodo
        AND NOT EXISTS (SELECT 1 FROM bancos.revisiones_manuales r WHERE r.fuente = p.clave AND r.periodo = p.periodo
                          AND r.motivo = 'conflicto_version' AND r.creado_at > a.recibido_at)
      ORDER BY a.id DESC LIMIT 1) AS conflicto,
    (SELECT jsonb_build_object('archivo', a.nombre_original, 'sha', a.sha256, 'motivo', a.motivo)
       FROM bancos.archivos a WHERE a.cuenta_id = p.cuenta_id AND a.periodo = p.periodo AND a.estado = 'no_cuadra'
      ORDER BY a.id DESC LIMIT 1) AS no_cuadra,
    (SELECT jsonb_build_object('diferencia', h.monto_diferencia) FROM bancos.huecos h
      WHERE h.cuenta_id = p.cuenta_id AND h.periodo = p.periodo AND h.motivo = 'continuidad' AND h.resuelto_en IS NULL LIMIT 1) AS continuidad
  FROM per p WHERE p.tipo = 'bbva'
),
estado AS (
  SELECT p.*,
    CASE
      WHEN p.tipo_archivo = 'jeeves_csv' THEN
        CASE WHEN EXISTS (SELECT 1 FROM bancos.jeeves_csv_cargas cg JOIN bancos.archivos a ON a.id = cg.archivo_id AND a.estado = 'validado'
                            WHERE cg.anio = substr(p.periodo, 1, 4)::int AND cg.fecha_descarga >= bancos.disponible_jeeves(p.periodo)) THEN NULL
             ELSE 'csv_anual' END
      WHEN p.tipo = 'jeeves' AND EXISTS (SELECT 1 FROM bancos.archivos a WHERE a.tipo_detectado = 'jeeves' AND a.periodo = p.periodo AND a.estado = 'validado') THEN NULL
      WHEN p.tipo = 'jeeves' AND EXISTS (SELECT 1 FROM bancos.archivos a WHERE a.tipo_detectado = 'jeeves' AND a.periodo = p.periodo AND a.estado = 'no_cuadra') THEN 'no_cuadra'
      -- fts-chats#23: Chase (FTS LLC) se valida en bancos.chase_estados, por producto y ciclo
      WHEN p.tipo = 'chase' AND EXISTS (SELECT 1 FROM bancos.chase_estados ce JOIN bancos.archivos a ON a.id = ce.archivo_id
                                          WHERE 'chase_' || ce.producto = p.tipo_archivo AND ce.ciclo = p.periodo AND a.estado = 'validado') THEN NULL
      WHEN p.tipo = 'chase' AND EXISTS (SELECT 1 FROM bancos.archivos a WHERE a.tipo_detectado = p.tipo_archivo AND a.periodo = p.periodo
                                          AND a.estado = 'no_cuadra') THEN 'no_cuadra'
      WHEN p.tipo = 'chase' THEN 'faltante'
      WHEN p.tipo <> 'bbva' THEN
        CASE WHEN EXISTS (SELECT 1 FROM bancos.archivos a WHERE a.tipo_detectado = p.tipo_archivo AND a.periodo = p.periodo
                            AND a.estado IN ('validado','formato_no_soportado')) THEN NULL
             WHEN EXISTS (SELECT 1 FROM bancos.archivos a WHERE a.tipo_detectado = p.tipo_archivo AND a.periodo IS NULL
                            AND a.estado = 'formato_no_soportado'
                            AND (a.recibido_at AT TIME ZONE 'America/Monterrey')::date >= bancos.disponible_desde(p.periodo)) THEN 'recibido_sin_lector'
             ELSE 'faltante' END
      WHEN p.cuenta_id IS NULL THEN 'faltante'
      WHEN b.conflicto IS NOT NULL THEN 'conflicto_version'
      WHEN b.val IS NULL AND b.no_cuadra IS NOT NULL THEN 'no_cuadra'
      WHEN b.val IS NULL THEN 'faltante'
      WHEN (b.val->>'v3') = 'descuadre' OR b.continuidad IS NOT NULL THEN 'continuidad'
      WHEN (b.val->>'v3') IS NULL THEN 'en_validacion'
      WHEN (b.val->>'v3') IN ('ok','primero','hueco','sin_anterior') THEN NULL
      ELSE 'en_validacion'
    END AS motivo,
    b.val, b.conflicto, b.no_cuadra, b.continuidad
  FROM per p LEFT JOIN bbva b ON b.clave = p.clave AND b.periodo = p.periodo
)
SELECT s.clave, s.etiqueta, s.tipo, s.orden, s.cuenta_id, coalesce(s.numero_mask, ''), s.moneda, s.periodo, s.motivo,
  CASE s.motivo
    WHEN 'faltante'          THEN 'no ha llegado'
    WHEN 'no_cuadra'         THEN 'llegó pero no cuadra contra el resumen del banco: ' || coalesce(s.no_cuadra->>'motivo', '')
    WHEN 'conflicto_version' THEN 'llegaron dos versiones distintas del mismo mes; la primera no se reemplaza'
    WHEN 'continuidad'       THEN 'el saldo inicial no es el saldo final del mes anterior'
    WHEN 'en_validacion'     THEN 'recibido; falta la prueba de continuidad, se completa sola en la siguiente corrida'
    WHEN 'csv_anual'         THEN 'falta el CSV de transacciones de ' || substr(s.periodo, 1, 4) ||
                                  CASE WHEN s.periodo = s.ultimo THEN ' descargado a partir del ' || to_char(bancos.disponible_jeeves(s.periodo), 'DD-MM-YYYY') || ' (el del año en curso se vuelve a pedir cada mes)'
                                       ELSE ' (el año completo)' END
    WHEN 'recibido_sin_lector' THEN 'ya llegó un archivo de este tipo, pero el sistema todavía no lee ese formato ni sabe de qué mes es; no hay que hacer nada'
  END,
  CASE WHEN s.tipo = 'jeeves' THEN bancos.disponible_jeeves(s.periodo) ELSE bancos.disponible_desde(s.periodo) END,
  greatest(bancos.dias_habiles(CASE WHEN s.tipo = 'jeeves' THEN bancos.disponible_jeeves(s.periodo) ELSE bancos.disponible_desde(s.periodo) END, p_hoy), 0),
  s.periodo = s.ultimo,
  coalesce(s.conflicto->>'archivo', s.no_cuadra->>'archivo', s.val->>'archivo'),
  coalesce(s.conflicto->>'sha', s.no_cuadra->>'sha', s.val->>'sha'),
  NULL::integer
FROM estado s
WHERE s.motivo IS NOT NULL
ORDER BY s.orden, s.periodo
$fn$;

CREATE OR REPLACE FUNCTION bancos.f_acuse(p_corrida bigint, p_hoy date, p_modo text DEFAULT 'real')
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = bancos, pg_temp AS $fn$
WITH nuevos AS (
  SELECT a.*, z.nombre_original AS zip_nombre, c.numero_mask, c.banco, c.alias, c.moneda
  FROM bancos.archivos a LEFT JOIN bancos.archivos z ON z.id = a.zip_origen_id LEFT JOIN bancos.cuentas c ON c.id = a.cuenta_id
  WHERE a.corrida_id = p_corrida AND a.estado <> 'contenedor'
),
exactos AS (   -- mismo contenido (sha256) que algo ya recibido, en esta tanda o antes
  SELECT v.nombre, a.nombre_canonico, a.nombre_original, a.estado
  FROM bancos.avistamientos v JOIN bancos.archivos a ON a.id = v.archivo_id
  WHERE v.corrida_id = p_corrida AND a.estado <> 'contenedor'
    AND v.id > (SELECT min(v2.id) FROM bancos.avistamientos v2 WHERE v2.archivo_id = v.archivo_id)
),
piezas AS (    -- piezas de un ZIP apartadas sin abrirse (zip slip, contraseña, tamaño…)
  SELECT ev.datos->>'pieza' AS pieza, a.nombre_original AS zip, ev.codigo, ev.mensaje
  FROM bancos.corrida_eventos ev JOIN bancos.archivos a ON a.sha256 = ev.archivo_sha
  WHERE ev.corrida_id = p_corrida AND ev.nivel = 'rechazo' AND ev.datos ? 'pieza'
    AND (ev.codigo LIKE 'ZIP%' OR ev.codigo = 'ARCHIVO_DEMASIADO_GRANDE')
),
fal AS (SELECT * FROM bancos.f_faltantes(p_hoy))
SELECT jsonb_build_object(
  'corrida_id', p_corrida, 'hoy', p_hoy,
  'corrida', (SELECT to_jsonb(k) FROM (SELECT id, origen, iniciada_at, terminada_at, leidos, validados, rechazados, duplicados, graph_ok
                                        FROM bancos.corridas WHERE id = p_corrida) k),
  'validados', coalesce((SELECT jsonb_agg(jsonb_build_object('archivo', n.nombre_original, 'zip', n.zip_nombre,
       'cuenta', coalesce(n.banco || ' ' || n.alias || ' ' || n.numero_mask,
                          CASE n.tipo_detectado WHEN 'jeeves' THEN 'Jeeves, estado de cuenta'
                            WHEN 'chase_cheques' THEN 'Chase cheques, FTS LLC'
                            WHEN 'chase_tarjeta' THEN 'Chase tarjeta, FTS LLC (estado general)'
                            WHEN 'jeeves_csv' THEN 'Jeeves, CSV de transacciones ' || (SELECT cg.anio FROM bancos.jeeves_csv_cargas cg WHERE cg.archivo_id = n.id) END),
       'tipo', n.tipo_detectado, 'moneda', coalesce(n.moneda, CASE WHEN n.tipo_detectado LIKE 'chase%' THEN 'USD' ELSE 'MXN' END), 'periodo', n.periodo,
       'csv', (SELECT jsonb_build_object('anio', cg.anio, 'filas', cg.filas, 'nuevas', cg.nuevas, 'versiones_nuevas', cg.versiones_nuevas, 'repetidas', cg.repetidas)
               FROM bancos.jeeves_csv_cargas cg WHERE cg.archivo_id = n.id),
       'aviso', (SELECT ev.mensaje FROM bancos.corrida_eventos ev WHERE ev.archivo_sha = n.sha256 AND ev.corrida_id = p_corrida
                  AND ev.codigo = 'NOMBRE_OTRO_PERIODO' ORDER BY ev.id DESC LIMIT 1),
       'v3', (SELECT v.resultado FROM bancos.estados_vigentes e JOIN bancos.validaciones_v3 v ON v.estado_id = e.id
               WHERE e.archivo_id = n.id ORDER BY v.id DESC LIMIT 1)) ORDER BY n.cuenta_id, n.periodo)
     FROM nuevos n WHERE n.estado = 'validado'), '[]'::jsonb),
  'duplicados', coalesce((SELECT jsonb_agg(x) FROM (
       SELECT jsonb_build_object('archivo', e.nombre, 'copia_de', coalesce(e.nombre_canonico, e.nombre_original), 'tipo', 'exacto') AS x FROM exactos e
       UNION ALL
       SELECT jsonb_build_object('archivo', n.nombre_original, 'zip', n.zip_nombre,
                                 'copia_de', substring(n.motivo FROM '''([^'']+)'''), 'tipo', 'mismo_mes_mismo_contenido')
       FROM nuevos n WHERE n.estado = 'duplicado') t), '[]'::jsonb),
  'rechazados', coalesce((SELECT jsonb_agg(x) FROM (
       SELECT jsonb_build_object('archivo', n.nombre_original, 'zip', n.zip_nombre, 'estado', n.estado, 'motivo', n.motivo,
         'codigo', (SELECT ev.codigo FROM bancos.corrida_eventos ev WHERE ev.archivo_sha = n.sha256 AND ev.corrida_id = p_corrida
                     AND ev.nivel IN ('rechazo','aviso') AND ev.codigo NOT IN ('VALIDADO','INSTRUCCION','AVISO','NOMBRE_OTRO_PERIODO') ORDER BY ev.id DESC LIMIT 1),
         'instruccion', (SELECT ev.mensaje FROM bancos.corrida_eventos ev WHERE ev.archivo_sha = n.sha256 AND ev.corrida_id = p_corrida
                     AND ev.codigo = 'INSTRUCCION' ORDER BY ev.id DESC LIMIT 1),
         'cuenta', CASE WHEN n.numero_mask IS NOT NULL THEN n.banco || ' ' || n.alias || ' ' || n.numero_mask
                        WHEN n.tipo_detectado IN ('jeeves','jeeves_csv') THEN 'Jeeves' WHEN n.tipo_detectado = 'payana' THEN 'Payana' END, 'periodo', n.periodo) AS x
       FROM nuevos n WHERE n.estado IN ('rechazado','no_cuadra','sospechoso','formato_no_soportado')
       UNION ALL
       SELECT jsonb_build_object('archivo', p.pieza, 'zip', p.zip, 'estado', 'rechazado', 'motivo', p.mensaje, 'codigo', p.codigo) FROM piezas p) t), '[]'::jsonb),
  'total', (SELECT count(*) FROM fal),
  'mas_antiguo_dias', (SELECT coalesce(max(dias_habiles), 0) FROM fal),
  'faltantes', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.orden, f.periodo) FROM fal f), '[]'::jsonb),
  'periodo_reciente', bancos.periodo_exigible(p_hoy),
  'siguiente_disponible', bancos.disponible_desde(to_char(to_date(bancos.periodo_exigible(p_hoy) || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM')),
  'hilo', bancos.f_hilo(p_modo), 'modo', p_modo,
  'para', (SELECT valor FROM bancos.parametros WHERE clave = 'correo_para'),
  'cc', (SELECT valor FROM bancos.parametros WHERE clave = 'correo_cc'),
  'buzon', (SELECT valor FROM bancos.parametros WHERE clave = 'buzon_nombre'),
  'pie', (SELECT cuerpo_html FROM bancos.plantillas_correo WHERE clave = 'pie'))
$fn$;

-- ── 5. permisos ──
-- bancos_app (servicio): SELECT e INSERT por los privilegios por defecto de bancos_0001; nada de UPDATE ni DELETE.
REVOKE ALL ON bancos.chase_estados, bancos.chase_movimientos FROM bancos_lector;
GRANT SELECT ON bancos.v_chase_estados, bancos.v_chase_movimientos, bancos.v_chase_cadena, bancos.v_chase_cruce_pagos TO bancos_lector;
DO $auditor$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bancos_auditor') THEN
    GRANT SELECT ON bancos.chase_estados, bancos.chase_estados_vigentes, bancos.chase_movimientos, bancos.v_chase_estados,
                    bancos.v_chase_movimientos, bancos.v_chase_cadena, bancos.v_chase_cruce_pagos TO bancos_auditor;
  END IF;
END
$auditor$;
REVOKE DELETE, TRUNCATE ON bancos.chase_estados, bancos.chase_movimientos FROM bancos_app, bancos_lector;
COMMENT ON TABLE bancos.chase_estados IS 'Estados de Chase de FTS Full Technology Systems LLC (USD). Otra empresa: ninguna vista de Servicios FTS los lee.';
