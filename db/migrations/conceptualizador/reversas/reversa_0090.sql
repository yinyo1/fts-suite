-- Reversa de conceptualizador_0090 (V1.68). Regresa api_suite a la de la 0081 y quita puede_decidir_caso.
-- ORDEN: primero apagar decide_delegado_v168 (borrar sus renglones interruptor:decide_delegado_v168*); luego esto. La pantalla sin el
-- campo `puede_decidir` vuelve sola a lo de antes (dueño o admin), y el motor con el interruptor apagado también.
DO $rv90$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'conceptualizador' AND p.proname = 'api_suite_0090prev') THEN
    DROP FUNCTION IF EXISTS conceptualizador.api_suite(jsonb);
    ALTER FUNCTION conceptualizador.api_suite_0090prev(jsonb) RENAME TO api_suite;
  END IF;
END
$rv90$;
ALTER FUNCTION conceptualizador.api_suite(jsonb) SECURITY DEFINER SET search_path = conceptualizador, public;
DO $gr90r$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.api_suite(jsonb) TO conceptualizador_app;
  END IF;
END
$gr90r$;
DROP FUNCTION IF EXISTS conceptualizador.puede_decidir_caso(text, uuid);
DELETE FROM conceptualizador.config WHERE clave LIKE 'interruptor:decide\_delegado\_v168%';
