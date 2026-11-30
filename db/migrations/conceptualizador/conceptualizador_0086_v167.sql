-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0086 · V1.67 (fts-conceptualizador#20 paso 2, sesión 13, 11-nov-2026) · vigía de «Cotizó» para el correo diario
--
-- Función NUEVA `cotizo_vigia()` (no toca api_motor ni nada existente). La lee `conceptualizador/salud-diaria` en su nodo
-- «Postgres - Salud», junto a api_motor('salud'). Detrás de `vigia_cotizo_v167` (sin renglón = apagado → devuelve NULL y el
-- correo no lleva la línea). Prendido devuelve:
--   { desde:    cuándo se prendió cotizo_v167 global (último renglón de config_cambio que lo pasó a '1'),
--     personas: {actor: empleado_id} de la config `vigia_cotizo_personas` («actor:empleado,actor:empleado»); si el actor tiene
--               firma con empleado, manda la firma (es lo que usa orden-odoo),
--     ordenes:  [{orden_id, so, autor}] ligadas al crear (machote_orden origen 'al_crear') desde entonces, de casos reales
--               (sin demo, sin autor zz.*) }.
-- La oportunidad la saca el workflow de la propia orden en Odoo (opportunity_id), no de aquí.
-- ORDEN: 0085 → 0086. Aditiva e idempotente. Reversa: reversas/086_reversa.sql.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION conceptualizador.cotizo_vigia() RETURNS jsonb
LANGUAGE plpgsql STABLE AS $cv86$
DECLARE
  v_desde timestamptz;
  v_pers  jsonb;
  v_ord   jsonb;
BEGIN
  IF NOT conceptualizador.prendido('vigia_cotizo_v167') THEN RETURN NULL; END IF;
  SELECT max(c.created_at) INTO v_desde FROM conceptualizador.config_cambio c
   WHERE c.clave = 'interruptor:cotizo_v167' AND btrim(coalesce(c.despues, '')) = '1';
  SELECT coalesce(jsonb_object_agg(x.actor, coalesce(f.empleado_id, x.emp)), '{}'::jsonb) INTO v_pers
    FROM (SELECT lower(btrim(split_part(t, ':', 1))) AS actor, nullif(btrim(split_part(t, ':', 2)), '')::int AS emp
            FROM unnest(string_to_array(coalesce((SELECT valor FROM conceptualizador.config WHERE clave = 'vigia_cotizo_personas'), ''), ',')) t
           WHERE btrim(t) <> '') x
    LEFT JOIN conceptualizador.firma f ON f.actor = x.actor AND f.empleado_id IS NOT NULL;
  IF v_desde IS NULL THEN
    RETURN jsonb_build_object('desde', NULL, 'personas', v_pers, 'ordenes', '[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('orden_id', o.odoo_so_id, 'so', o.odoo_so_name, 'autor', o.autor) ORDER BY o.odoo_so_id), '[]'::jsonb) INTO v_ord
    FROM (SELECT DISTINCT ON (mo.odoo_so_id) mo.odoo_so_id, mo.odoo_so_name, k.autor
            FROM comercial.machote_orden mo
            JOIN conceptualizador.caso k ON k.machote_id = mo.machote_id
           WHERE mo.origen = 'al_crear' AND mo.ligado_at >= v_desde AND mo.odoo_so_id IS NOT NULL
             AND NOT coalesce(k.demo, false) AND k.autor NOT LIKE 'zz.%'
           ORDER BY mo.odoo_so_id, k.created_at DESC) o;
  RETURN jsonb_build_object('desde', v_desde, 'personas', v_pers, 'ordenes', v_ord);
END
$cv86$;
ALTER FUNCTION conceptualizador.cotizo_vigia() SECURITY DEFINER SET search_path = conceptualizador, public;
REVOKE ALL ON FUNCTION conceptualizador.cotizo_vigia() FROM PUBLIC;
DO $gr86$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.cotizo_vigia() TO conceptualizador_app;
  END IF;
END
$gr86$;
