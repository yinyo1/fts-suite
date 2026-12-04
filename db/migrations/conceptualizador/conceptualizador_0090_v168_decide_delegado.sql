-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0090 · V1.68 (fts-conceptualizador, decisión del 4-dic-2026) · EL DELEGADO DECIDE EN EL CASO AJENO
--
-- Qué pasaba: la base ya dejaba a un delegado (puede_mover:<usuario>, detrás de delegacion_v159) escribir el chat de un caso ajeno
-- (puede_escribir_caso, db/075) y mover su machote (machote-guardar, orden-odoo). Pero la LISTA de casos (casos_de, db/005 y 013) marca
-- `puede_editar = autor OR admin`, sin delegación; la pantalla gobierna con eso todos los botones que deciden (corregir un supuesto,
-- confirmar, pausar, cerrar, el rayito, la tarjeta de la orden) y los pinta en gris con «Solo el dueño del caso (…) o el admin pueden
-- cambiar esto». Y el motor (reemplazos.js, procesa.js, sin-ciclo.js, numero-directo.js) rechazaba la decisión con «Solo <dueño> (autor
-- del caso) o el admin pueden …». Dos reglas distintas de la de la base.
--
-- Con esto hay UNA regla, en la base: puede_decidir_caso(actor, caso) = el dueño, un admin, o —con el interruptor nuevo— un delegado del
-- dueño (puede_mover, que a su vez exige delegacion_v159). La pantalla la recibe ya calculada en `puede_decidir` (lista y hilo) y el motor
-- aplica la misma (herramientas/motor/permisos.js puedeDecidir, leyendo la misma config).
--
-- NO da renombrar, archivar, fijar por otro, compartir ni ceder: `puede_editar` NO cambia (es lo que gobierna esas puertas) y las
-- funciones que archivan y ceden no se tocan.
--
-- Interruptor NUEVO, APAGADO (sin renglón = apagado): decide_delegado_v168 (prendido_para: caso, persona QUE ACTÚA, global).
--   Apagado: puede_decidir_caso = dueño o admin (lo de hoy) y api_suite no agrega nada: respuestas idénticas a la 0081.
-- Nada con nombres de personas. Ninguna tabla nueva. ORDEN: 0089 → 0090. Aditiva e idempotente. Reversa: reversas/reversa_0090.sql.
-- Reglas del runner: sin llaves dobles, sin dos dólares juntos, sin dólar antes de comilla, ampersand, acento grave o dígito.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── la regla, en un solo lugar ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION conceptualizador.puede_decidir_caso(p_actor text, p_caso uuid) RETURNS boolean
LANGUAGE sql STABLE AS $pd90$
  SELECT coalesce(p_actor IS NOT NULL AND btrim(p_actor) <> '' AND EXISTS (
    SELECT 1 FROM conceptualizador.caso k
     WHERE k.id = p_caso
       AND (k.autor = p_actor
         OR conceptualizador.es_admin(p_actor)
         OR (conceptualizador.prendido_para('decide_delegado_v168', k.id, p_actor) AND conceptualizador.puede_mover(p_actor, k.autor)))), false)
$pd90$;
ALTER FUNCTION conceptualizador.puede_decidir_caso(text, uuid) SECURITY DEFINER SET search_path = conceptualizador, public;
REVOKE ALL ON FUNCTION conceptualizador.puede_decidir_caso(text, uuid) FROM PUBLIC;

-- ── api_suite: la lista y el hilo traen `puede_decidir` (solo del caso ajeno que el delegado sí puede decidir) ──
DO $ren90s$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'conceptualizador' AND p.proname = 'api_suite_0090prev') THEN
    ALTER FUNCTION conceptualizador.api_suite(jsonb) RENAME TO api_suite_0090prev;
  END IF;
END
$ren90s$;

CREATE OR REPLACE FUNCTION conceptualizador.api_suite(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $sui90$
DECLARE
  v_actor text := nullif(btrim(coalesce(p->>'actor', '')), '');
  v_modo  text := p->>'modo';
  v_r     jsonb;
  v_caso  uuid;
BEGIN
  v_r := conceptualizador.api_suite_0090prev(p);
  IF v_actor IS NULL OR NOT coalesce((v_r->>'ok')::boolean, false) THEN RETURN v_r; END IF;

  -- lista: a cada caso AJENO que el delegado puede decidir se le agrega puede_decidir, delegado y de (puede_editar no se toca)
  IF v_modo = 'casos' AND jsonb_typeof(v_r->'casos') = 'array' THEN
    v_r := jsonb_set(v_r, ARRAY['casos'], coalesce((
      SELECT jsonb_agg(CASE
        WHEN a.x->>'autor' IS DISTINCT FROM v_actor AND coalesce(a.x->>'id', '') ~ '^[0-9a-f-]{36}\Z'
             AND conceptualizador.puede_decidir_caso(v_actor, (a.x->>'id')::uuid)
        THEN a.x || jsonb_build_object('puede_decidir', true, 'delegado', NOT conceptualizador.es_admin(v_actor),
                                       'de', coalesce(a.x->>'de', a.x->>'autor'), 'de_nombre', coalesce(a.x->>'de_nombre', a.x->>'autor_nombre'))
        ELSE a.x END ORDER BY a.o)
        FROM jsonb_array_elements(v_r->'casos') WITH ORDINALITY AS a(x, o)), '[]'::jsonb));
  END IF;

  -- hilo: el caso abierto dice lo mismo (la pantalla lo usa si el caso no viene en la lista)
  IF v_modo = 'hilo' AND jsonb_typeof(v_r->'hilo'->'caso') = 'object' THEN
    v_caso := conceptualizador.a_uuid(p->>'caso_id');
    IF v_caso IS NOT NULL AND v_r->'hilo'->'caso'->>'autor' IS DISTINCT FROM v_actor AND conceptualizador.puede_decidir_caso(v_actor, v_caso) THEN
      v_r := jsonb_set(v_r, ARRAY['hilo', 'caso'], (v_r->'hilo'->'caso') || jsonb_build_object('puede_decidir', true, 'delegado', NOT conceptualizador.es_admin(v_actor)));
    END IF;
  END IF;
  RETURN v_r;
END
$sui90$;

ALTER FUNCTION conceptualizador.api_suite(jsonb) SECURITY DEFINER SET search_path = conceptualizador, public;
ALTER FUNCTION conceptualizador.api_suite_0090prev(jsonb) SECURITY DEFINER SET search_path = conceptualizador, public;
REVOKE ALL ON FUNCTION conceptualizador.api_suite_0090prev(jsonb) FROM PUBLIC;
DO $gr90$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    REVOKE ALL ON FUNCTION conceptualizador.api_suite_0090prev(jsonb) FROM conceptualizador_app;
    GRANT EXECUTE ON FUNCTION conceptualizador.api_suite(jsonb) TO conceptualizador_app;
    GRANT EXECUTE ON FUNCTION conceptualizador.puede_decidir_caso(text, uuid) TO conceptualizador_app;
  END IF;
END
$gr90$;
