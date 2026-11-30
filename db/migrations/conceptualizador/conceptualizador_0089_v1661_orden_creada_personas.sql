-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0089 · V1.66.1 (fts-conceptualizador#50, paso F) · orden_creada_v166 POR PERSONA, no global
--
-- Decisión de Esteban (#50): prendido para ricardo.hernandez y francisco.montalvo; el global sigue sin renglón (apagado) hasta probar con
-- 3 casos reales. interruptores.js lee `interruptor:<nombre>@<usuario>` para los casos de esa persona (V1.64a parte 8).
-- Reversa: reversas/reversa_0089.sql.
-- ═══════════════════════════════════════════════════════════════════════════
INSERT INTO conceptualizador.config (clave, valor) VALUES
  ('interruptor:orden_creada_v166@ricardo.hernandez', '1'),
  ('interruptor:orden_creada_v166@francisco.montalvo', '1')
ON CONFLICT (clave) DO UPDATE SET valor = '1';
