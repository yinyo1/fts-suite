-- Reversa de conceptualizador_0084 (V1.67, #20 B.2, sesión 11). Con cotizo_v167 apagado no afecta nada; con él prendido la bandera
-- «cotiza» vuelve a salir falsa (la 0083 queda como estaba).
REVOKE EXECUTE ON FUNCTION conceptualizador.cotizo_banderas(text, text, jsonb) FROM comercial_app;
REVOKE SELECT (archivado_at) ON conceptualizador.caso FROM comercial_app;
