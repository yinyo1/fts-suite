-- reversa de la conceptualizador_0086 (#20 sesión 13): quita cotizo_vigia(). Antes, regresar el nodo «Postgres - Salud» de
-- conceptualizador/salud-diaria a su versión anterior (si no, el correo falla con FALLO en el SELECT). No toca datos.
DROP FUNCTION IF EXISTS conceptualizador.cotizo_vigia();
