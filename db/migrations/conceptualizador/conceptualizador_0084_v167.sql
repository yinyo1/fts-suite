-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0084 · V1.67 (fts-conceptualizador#20 B.2, sesión 11, 11-nov-2026) · PERMISOS QUE FALTABAN A comercial_app
--
-- conceptualizador/orden-odoo corre TODOS sus nodos Postgres con la credencial «fts-suite-db · comercial_app». La 0083 dio EXECUTE de
-- cotizo_banderas solo a conceptualizador_app, y «Postgres - Autor del caso» ordena por caso.archivado_at, que comercial_app no
-- puede leer. Medido 11-nov 04:20 UTC (fts_admin): has_function_privilege(comercial_app, cotizo_banderas) = false ·
-- has_column_privilege(comercial_app, caso.archivado_at) = false (autor, machote_id y created_at: true).
-- Sin esto, con cotizo_v167 prendido los dos nodos fallan (onError: continueRegularOutput) y la bandera «cotiza» sale falsa en
-- silencio. Con el interruptor apagado no cambia nada visible.
--   · EXECUTE de la función: contesta solo booleanos y nombres de campo (SECURITY DEFINER, sin scopes ni perfiles).
--   · SELECT de UNA columna (archivado_at), como las demás columnas mínimas que ya tiene (db/027, db/028).
-- ORDEN: antes de publicar el workflow. Aditiva e idempotente. Reversa: reversas/084_reversa.sql.
-- ═══════════════════════════════════════════════════════════════════════════
DO $gr84$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'comercial_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.cotizo_banderas(text, text, jsonb) TO comercial_app;
    GRANT SELECT (archivado_at) ON conceptualizador.caso TO comercial_app;
  END IF;
END
$gr84$;
