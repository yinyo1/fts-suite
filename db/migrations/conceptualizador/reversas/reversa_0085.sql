-- Reversa de conceptualizador_0085 (#20 B.4, sesión 12): vuelve cotizo_banderas a la definición de la 0083 (scopes solo como arreglo JSON).
-- Se aplica corriendo de nuevo la parte CREATE OR REPLACE + ALTER de db/083_conceptualizador.sql (los GRANT no cambian).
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
