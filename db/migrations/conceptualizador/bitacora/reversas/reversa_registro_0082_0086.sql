-- Reversa del registro en la bitácora de 0082 a 0086 (fts-conceptualizador#50). Borra solo las cinco filas que puso ese archivo
-- (las reconoce por su nombre). No toca ningún objeto de la base.
DELETE FROM public.schema_migrations
 WHERE version IN ('conceptualizador_0082', 'conceptualizador_0083', 'conceptualizador_0084', 'conceptualizador_0085', 'conceptualizador_0086')
   AND nombre LIKE '%registrada aparte (fts-conceptualizador#50)';
