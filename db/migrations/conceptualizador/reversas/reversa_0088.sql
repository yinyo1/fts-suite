-- Reversa de conceptualizador_0088 (fts-conceptualizador#50, paso D): el caso vuelve a quedar sin orden. Solo si sigue apuntando a 12171.
UPDATE conceptualizador.caso SET orden_id = NULL, orden_nombre = NULL
 WHERE id = 'f7c30404-74b3-4c25-bfc9-67a522ffedd0'::uuid AND orden_id = 12171;
