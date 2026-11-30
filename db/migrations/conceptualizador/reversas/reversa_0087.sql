-- ═══════════════════════════════════════════════════════════════════════════
-- Reversa de conceptualizador_0087 (V1.66.1, fts-conceptualizador#50): api_motor vuelve a la de la 0086 y el interruptor se apaga.
-- interruptores_nombres(): volver a correr su bloque de la 0073. No toca los casos que ya quedaron apuntados (esa es la reversa del dato).
-- ═══════════════════════════════════════════════════════════════════════════
UPDATE conceptualizador.config SET valor = '0' WHERE clave = 'interruptor:orden_caso_v166';
DO $rv87$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'conceptualizador' AND p.proname = 'api_motor_0087prev') THEN
    DROP FUNCTION IF EXISTS conceptualizador.api_motor(jsonb);
    ALTER FUNCTION conceptualizador.api_motor_0087prev(jsonb) RENAME TO api_motor;
  END IF;
END
$rv87$;
DO $rg87$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conceptualizador_app') THEN
    GRANT EXECUTE ON FUNCTION conceptualizador.api_motor(jsonb) TO conceptualizador_app;
  END IF;
END
$rg87$;
