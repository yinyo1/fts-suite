-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0083 · V1.67 (fts-conceptualizador#20 B.2, Esteban 11-nov-2026) · «COTIZÓ» POR EMPLEADO Y LA BANDERA «cotiza»
--
-- conceptualizador/orden-odoo necesita la bandera «cotiza» del perfil (chats.perfil_banderas, fts-chats 0009) de quien pide y del
-- AUTOR del caso: (1) para dejar emitir a quien la tiene (Mauricio sale de EMISION_HABILITADA) y (2) para escribir «Cotizó» en la
-- oportunidad nueva solo si el autor cotiza. conceptualizador_app no ve el esquema chats (medido 11-nov 03:48 UTC: sin USAGE ni
-- EXECUTE), y no se le abre: esta función SECURITY DEFINER contesta SOLO lo necesario (booleanos, sin scopes ni perfiles).
--   · p_usuarios = [{u, s, a}] leídos de suite_usuarios (n8n) por el workflow: username, scopes (texto o arreglo), activo.
--   · Interruptor NUEVO, APAGADO (sin renglón = apagado): cotizo_v167 (prendido_para: caso → persona → global).
--   · El nombre del campo de crm.lead sale de config `cotizo_campo_odoo:crm.lead` (sin renglón = no se escribe).
-- ORDEN: antes del workflow (el workflow nuevo la llama). Aditiva e idempotente. Reversa: reversas/083_reversa.sql.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION conceptualizador.cotizo_banderas(p_quien text, p_machote text, p_usuarios jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $cz83$
DECLARE
  v_caso uuid; v_autor text; v_quien text := lower(btrim(coalesce(p_quien, '')));
  v_qc boolean := false; v_ac boolean := false;
BEGIN
  IF coalesce(p_machote, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT k.id, k.autor INTO v_caso, v_autor FROM conceptualizador.caso k
     WHERE k.machote_id = p_machote::uuid ORDER BY (k.archivado_at IS NULL) DESC, k.created_at DESC LIMIT 1;
  END IF;
  SELECT coalesce(bool_or(CASE WHEN u.un = v_quien THEN u.cz END), false), coalesce(bool_or(CASE WHEN u.un = v_autor THEN u.cz END), false)
    INTO v_qc, v_ac
    FROM (SELECT lower(x->>'u') AS un,
                 coalesce((chats.perfil_banderas(lower(x->>'u'),
                   CASE jsonb_typeof(x->'s') WHEN 'array' THEN x->'s'
                        WHEN 'string' THEN CASE WHEN left(btrim(x->>'s'), 1) = '[' THEN (x->>'s')::jsonb ELSE '[]'::jsonb END
                        ELSE '[]'::jsonb END)->>'cotiza')::boolean, false) AS cz
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_usuarios) = 'array' THEN p_usuarios ELSE '[]'::jsonb END) x
           WHERE coalesce((x->>'a')::boolean, false) AND lower(x->>'u') IN (v_quien, coalesce(v_autor, ''))) u;
  RETURN jsonb_build_object('quien', v_quien, 'autor', v_autor, 'caso_id', v_caso,
    'cotizo_v167', conceptualizador.prendido_para('cotizo_v167', v_caso, nullif(v_quien, '')),
    'quien_cotiza', v_qc, 'autor_cotiza', v_ac,
    'campo_lead', (SELECT c.valor FROM conceptualizador.config c WHERE c.clave = 'cotizo_campo_odoo:crm.lead'),
    'campo_orden', (SELECT c.valor FROM conceptualizador.config c WHERE c.clave = 'cotizo_campo_odoo:sale.order'));
END
$cz83$;
ALTER FUNCTION conceptualizador.cotizo_banderas(text, text, jsonb) SECURITY DEFINER SET search_path = conceptualizador, chats, public;
REVOKE ALL ON FUNCTION conceptualizador.cotizo_banderas(text, text, jsonb) FROM PUBLIC;

DO $gr83$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.cotizo_banderas(text, text, jsonb) TO conceptualizador_app;
  END IF;
END
$gr83$;
