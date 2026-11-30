-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador · REGISTRO EN LA BITÁCORA de 0082 a 0086 (fts-conceptualizador#50, 30-nov-2026). NO vuelve a correr su SQL.
--
-- Las 0082 a 0086 (V1.67) se aplicaron el 11-nov-2026 con workflows TMP (credencial fts_admin) que no escriben en
-- public.schema_migrations; la bitácora se quedó en 0081 y este runner se niega a aplicar las siguientes. El 30-nov se comprobó en la
-- base, solo con SELECT, que cada objeto que crean existe y es IDÉNTICO a su archivo: md5 del cuerpo de delegado_machote,
-- cotizo_banderas (el de la 0085, que reemplaza al de la 0083) y cotizo_vigia, SECURITY DEFINER, search_path y permisos (EXECUTE a
-- comercial_app y conceptualizador_app, USAGE del esquema y SELECT(archivado_at) sobre caso para comercial_app).
-- Este archivo solo anota esas cinco filas con el sha256 de cada archivo original. Lo aplica el runner con la versión 0082: su propia
-- fila choca con la que inserta aquí (ON CONFLICT DO NOTHING) y queda la del archivo real.
-- Reversa: reversas/reversa_registro_0082_0086.sql (borra solo estas cinco filas).
-- ═══════════════════════════════════════════════════════════════════════════
INSERT INTO public.schema_migrations (version, nombre, sha256) VALUES
  ('conceptualizador_0082', 'conceptualizador/conceptualizador_0082_v167.sql · aplicada el 11-nov-2026 por un workflow TMP, registrada aparte (fts-conceptualizador#50)', '7a8bc7888f410b8ab7fe8b4e2eda23c8528e859482cbb861163ad6524522acce'),
  ('conceptualizador_0083', 'fts-conceptualizador db/083_conceptualizador.sql (rama claude/b6-emision-por-perfil) · aplicada el 11-nov-2026 por un workflow TMP, registrada aparte (fts-conceptualizador#50)', '424340360bb906de53d1ffc50db90518a3d0127e1a85693554b6c03f5ddccba2'),
  ('conceptualizador_0084', 'fts-conceptualizador db/084_conceptualizador.sql (rama claude/b6-emision-por-perfil) · aplicada el 11-nov-2026 por un workflow TMP, registrada aparte (fts-conceptualizador#50)', '4a74dc84264d2c298aacd2fb074a327fb685cf4fdfb9b0f74e802f14eb46ecdb'),
  ('conceptualizador_0085', 'fts-conceptualizador db/085_conceptualizador.sql (rama claude/b6-emision-por-perfil) · aplicada el 11-nov-2026 por un workflow TMP, registrada aparte (fts-conceptualizador#50)', 'c76dcddf92564b9ee21ed770164954f413e6d036542f94731dc844a3fb6bc569'),
  ('conceptualizador_0086', 'fts-conceptualizador db/086_conceptualizador.sql (rama claude/b6-emision-por-perfil) · aplicada el 11-nov-2026 por un workflow TMP, registrada aparte (fts-conceptualizador#50)', 'e340b1b2b24e3dd3234474f5f7fc8773d5098fd6ab057bb06ebad3b19755044a')
ON CONFLICT (version) DO NOTHING;
