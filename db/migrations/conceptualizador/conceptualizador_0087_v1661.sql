-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0087 · V1.66.1 (fts-conceptualizador#50) · el caso apunta a la orden que crea el agente
--
-- Lo que el agente escribe por su cuenta (hechas_agente, 0034) queda como acción hecha, pero el caso no apuntaba a la orden; el clic
-- (0002) y el robot (0041) sí. Sin la orden en el caso no hay PDF por la suite (cliente_ver: SIN_ORDEN) y la pantalla no sabe que existe.
--   · Interruptor orden_caso_v166 (lo prende esta misma migración, global). Con él, api_motor modo entregar apunta el caso a la orden de
--     cada crear_borrador hecho por el agente. Candado, igual que el robot (0041): la orden tiene que ser la que orden-odoo dejó en el
--     machote del caso (comercial.machote.odoo_so_id); nunca pisa otra orden (WHERE orden_id IS NULL OR orden_id = la misma).
--   · api_motor modo salud trae orden_caso_sin_apuntar: casos abiertos con un borrador hecho que tiene orden y el caso sin orden_id, de
--     más de 10 minutos, con lo que dice el machote (odoo_so_id) para comparar. Solo lectura; lo pinta salud-diaria como alarma.
--   · interruptores_nombres(): la de la 0073 más orden_caso_v166.
-- ORDEN: 0086 → 0087 (las 0083–0086 son de la V1.67, ya aplicadas). Aditiva e idempotente. Reversa: reversas/reversa_0087.sql.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION conceptualizador.interruptores_nombres() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $in87$
  SELECT ARRAY['estados_reales','cerrar_colgados','arranque_auto','saltar_sin_novedad','relevo_v152','aviso_motor_caido',
               'experimento_contexto','tope_v152','moneda_decreto','margen_por_seccion','un_solo_dato','menu_hoja',
               'robot_config_base',
               'bajar_solo_nuevo','contestar_guardado','acciones_sin_modelo','robot_al_100','motor_v153','supuesto_usd',
               'decretos_destino','duplicados','vista_decretos','salud_diaria',
               'leer_mas','bolita_acciones','tarjetas_colapsadas','pantalla_v153',
               'condiciones_caso','nucleo_chat','machote_chat','enviar_cliente','rastreo_respuestas',
               'cierre_tarjetas','resumen_v155','aprende_v155','ligas_v155','menos_texto','ficha_cliente',
               'arriendo_v157','alarmas_v157','git_v157','juntar_revisa','acuse_v157','recalculo_v157','tokens_v157',
               'regla15_v157','pago_decreto','horario_autor','tarjeta_v157','correo_v157','vista_cliente',
               'piso_v158','estado_odoo_v158','niveles_v158','menu_vista_v158','actualizar_v158','ligas_v158',
               'delegacion_v159','vendedor_v159','bom_observado_v159','tarjetas_v159',
               'lista_v160','chat_limpio_v160','seleccion_v160',
               'barra_v161',
               'cuadre_v162','tarjetas_v162','oportunidad_v162','n0_v162','ruido_v162',
               'guardar_agente_v162b','todo_hecho_v162b','pdf_v162b','revision_v162b',
               'barrido_v162',
               'pdf_menu_v163','flujo_v163','pdf_v163','vendedor_v163','rechazos_v163','una_orden_v163',
               'freno_robot_v163','oportunidad_v163','machote_n5_v163',
               'libro_v163','procura_v163','secciones_v163','oportunidad_nace_v163','aviso_personas_v163',
               'pdf_unico_v163',
               'fin_semana_v163e',
               'analisis_v163e','tarifas_usa_v163e','deshacer_v163e',
               'borrador_n5_v163e','borrador_robot_v163e',
               'machote_robot_v163e',
               'alarmas_robot_v163e',
               'terminos_robot_v163e','sin_avance_v163e',
               'equipo_estimado_v163e','viaticos_costo_v163e',
               'candados_v163f','supuesto20_v163f','precios_v163f','avance_robot_v163f',
               'voz_visor_v163g',
               'voz_directo_v163g',
               'estimados_v163h','sentido_v163h',
               'no_esperar_v163g4',
               'superadas_v163g5',
               'criterio_v163i','ruido_v163i','voz_previa_v163i','por_confirmar_v163i','un_paso_v163i','cambio_no_llegado_v163i',
               'frenos_v163i','regla_nueva_v163i','freno_arriba_v163i','fallas_odoo_v163i',
               'idioma_persona_v163i','mic_visible_v163i','rafaga_vacia_v163i',
               'rfc_usa_v163i','cliente_grupo_v163i',
               'ruido_chat_v163i','numero_directo_v163i',
               'sin_ciclo_v163i','alarma_ciclo_v163i','version_vigente_v163i','pdf_odoo_v163i',
               'viaje_oculto_v163i','candado_persona_v163i','pregunta_primero_v163i',
               'rayito_v163i',
               'limpieza_v163i',
               'voz_decide_v164','una_cotizacion_v164',
               'recotizar_v165','historia_v165','adoptar_orden_v165','chatter_orden_v165',
               'casos_propios_v164',
               'limpio_v164',
               'orden_caso_v166']
$in87$;


DO $ren87m$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'conceptualizador' AND p.proname = 'api_motor_0087prev') THEN
    ALTER FUNCTION conceptualizador.api_motor(jsonb) RENAME TO api_motor_0087prev;
  END IF;
END
$ren87m$;

CREATE OR REPLACE FUNCTION conceptualizador.api_motor(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $mot87$
DECLARE
  v_r    jsonb;
  v_resp jsonb := CASE WHEN jsonb_typeof(p->'respuesta') = 'object' THEN p->'respuesta' ELSE '{}'::jsonb END;
  v_caso uuid;
  v_mach uuid;
  v_msm  bigint;
  v_so   bigint;
  v_nom  text;
  v_n    int;
  v_out  jsonb := '[]'::jsonb;
  x      jsonb;
BEGIN
  v_r := conceptualizador.api_motor_0087prev(p);

  -- entregar · el caso apunta a la orden que creó el agente
  IF p->>'modo' = 'entregar' AND coalesce((v_r->>'ok')::boolean, false) AND NOT coalesce((v_r->>'ya_estaba')::boolean, false)
     AND conceptualizador.prendido('orden_caso_v166') AND jsonb_typeof(v_resp->'hechas_agente') = 'array' THEN
    SELECT tr.caso_id, c.machote_id INTO v_caso, v_mach
      FROM conceptualizador.trabajo tr JOIN conceptualizador.caso c ON c.id = tr.caso_id
     WHERE tr.id = conceptualizador.a_entero(p->>'trabajo_id');
    IF v_caso IS NOT NULL THEN
      FOR x IN SELECT * FROM jsonb_array_elements(v_resp->'hechas_agente') LOOP
        CONTINUE WHEN coalesce(x->>'tipo', '') <> 'crear_borrador' OR jsonb_typeof(x->'resultado') IS DISTINCT FROM 'object';
        v_so := conceptualizador.a_entero(x->'resultado'->>'orden_id');
        CONTINUE WHEN v_so IS NULL OR v_so <= 0;
        v_msm := NULL;
        IF v_mach IS NOT NULL THEN SELECT m.odoo_so_id INTO v_msm FROM comercial.machote m WHERE m.id = v_mach; END IF;
        IF v_msm IS DISTINCT FROM v_so THEN
          v_out := v_out || jsonb_build_array(jsonb_build_object('orden_id', v_so, 'apuntado', false, 'por', 'NO_ES_LA_ORDEN_DEL_MACHOTE', 'machote_so', v_msm));
          CONTINUE;
        END IF;
        v_nom := nullif(left(btrim(coalesce(x->'resultado'->>'orden_nombre', '')), 40), '');
        UPDATE conceptualizador.caso SET orden_id = v_so, orden_nombre = coalesce(v_nom, orden_nombre)
         WHERE id = v_caso AND (orden_id IS NULL OR orden_id = v_so);
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_out := v_out || jsonb_build_array(jsonb_build_object('orden_id', v_so, 'apuntado', v_n > 0, 'por', CASE WHEN v_n > 0 THEN 'ok' ELSE 'OTRA_ORDEN' END));
      END LOOP;
      IF jsonb_array_length(v_out) > 0 THEN v_r := v_r || jsonb_build_object('orden_caso', v_out); END IF;
    END IF;
  END IF;

  -- salud · casos con borrador hecho del que el caso no sabe (solo lectura)
  IF p->>'modo' = 'salud' AND coalesce((v_r->>'ok')::boolean, false) AND jsonb_typeof(v_r->'salud') = 'object' THEN
    v_r := jsonb_set(v_r, '{salud,orden_caso_sin_apuntar}', coalesce((
      SELECT jsonb_agg(jsonb_build_object('caso_id', c.id, 'titulo', c.titulo, 'autor', c.autor, 'machote_folio', c.machote_folio,
               'orden_id', b.so, 'orden_nombre', b.nom, 'hecha_at', b.hecha_at, 'machote_so', m.odoo_so_id,
               'cuadra', m.odoo_so_id IS NOT DISTINCT FROM b.so) ORDER BY b.hecha_at)
        FROM conceptualizador.caso c
        JOIN LATERAL (SELECT conceptualizador.a_entero(a.resultado->>'orden_id') AS so, a.resultado->>'orden_nombre' AS nom, a.hecha_at
                        FROM conceptualizador.accion a
                       WHERE a.caso_id = c.id AND a.tipo = 'crear_borrador' AND a.estado = 'hecha'
                         AND conceptualizador.a_entero(a.resultado->>'orden_id') > 0
                       ORDER BY a.id DESC LIMIT 1) b ON true
        LEFT JOIN comercial.machote m ON m.id = c.machote_id
       WHERE c.orden_id IS NULL AND c.estado IN ('abierto', 'enviada') AND c.archivado_at IS NULL
         AND b.hecha_at < now() - interval '10 minutes'), '[]'::jsonb));
  END IF;
  RETURN v_r;
END
$mot87$;
ALTER FUNCTION conceptualizador.api_motor(jsonb) SECURITY DEFINER SET search_path = conceptualizador, public;
ALTER FUNCTION conceptualizador.api_motor_0087prev(jsonb) SECURITY DEFINER SET search_path = conceptualizador, public;
REVOKE ALL ON FUNCTION conceptualizador.api_motor_0087prev(jsonb) FROM PUBLIC;
DO $gr87$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    REVOKE ALL ON FUNCTION conceptualizador.api_motor_0087prev(jsonb) FROM conceptualizador_app;
    GRANT EXECUTE ON FUNCTION conceptualizador.api_motor(jsonb) TO conceptualizador_app;
  END IF;
END
$gr87$;

-- Prendido global (decisión de Esteban, fts-conceptualizador#50): el candado de arriba exige que la orden sea la del machote del caso.
INSERT INTO conceptualizador.config (clave, valor) VALUES ('interruptor:orden_caso_v166', '1')
ON CONFLICT (clave) DO UPDATE SET valor = '1';
