-- ═══════════════════════════════════════════════════════════════════════════
-- Reversa de conceptualizador_0083 (V1.66.1, fts-conceptualizador#50): api_motor vuelve a la de la 0082 y el interruptor se apaga.
-- interruptores_nombres(): volver a correr su bloque de la 0073. No toca los casos que ya quedaron apuntados (esa es la reversa del dato).
-- ═══════════════════════════════════════════════════════════════════════════
UPDATE conceptualizador.config SET valor = '0' WHERE clave = 'interruptor:orden_caso_v166';
DO $rv83$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'conceptualizador' AND p.proname = 'api_motor_0083prev') THEN
    DROP FUNCTION IF EXISTS conceptualizador.api_motor(jsonb);
    ALTER FUNCTION conceptualizador.api_motor_0083prev(jsonb) RENAME TO api_motor;
  END IF;
END
$rv83$;
DO $rg83$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.api_motor(jsonb) TO conceptualizador_app;
  END IF;
END
$rg83$;
