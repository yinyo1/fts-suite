-- Reversa de conceptualizador_0089 (fts-conceptualizador#50, paso F): quita los dos renglones por persona de orden_creada_v166.
DELETE FROM conceptualizador.config
 WHERE clave IN ('interruptor:orden_creada_v166@ricardo.hernandez', 'interruptor:orden_creada_v166@francisco.montalvo');
