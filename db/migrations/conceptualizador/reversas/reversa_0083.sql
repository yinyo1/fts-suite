-- Reversa de conceptualizador_0083 (V1.67, #20 B.2). ORDEN: primero regresar conceptualizador/orden-odoo a la versión anterior
-- (restore_workflow_version al activeVersionId leído antes del cambio; si no, «Postgres - Bandera cotiza» falla), luego esto.
DROP FUNCTION IF EXISTS conceptualizador.cotizo_banderas(text, text, jsonb);
