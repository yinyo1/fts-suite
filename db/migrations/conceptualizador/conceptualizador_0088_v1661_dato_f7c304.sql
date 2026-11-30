-- ═══════════════════════════════════════════════════════════════════════════
-- conceptualizador_0088 · V1.66.1 (fts-conceptualizador#50, paso D) · dato de un solo caso: el caso apunta a la orden que ya creó el agente
--
-- El 29-nov el agente creó la orden 12171 (SO11972) para el caso f7c30404-74b3-4c25-bfc9-67a522ffedd0 antes de que existiera la 0087, y
-- el caso se quedó sin orden_id: la descarga del PDF por la suite contesta SIN_ORDEN. salud-diaria (ejecución 1851936, ensayo) lo marca con
-- «el machote COT-0096 dice la misma orden: se puede apuntar».
-- Candado: solo escribe si el machote del caso dice odoo_so_id = 12171 y el caso no tiene orden. Si no toca EXACTAMENTE un renglón, lanza
-- y la transacción se deshace (el runner no anota la bitácora). No toca Odoo, ni el machote, ni otro caso.
-- Reversa: reversas/reversa_0088.sql.
-- ═══════════════════════════════════════════════════════════════════════════
DO $d88$
DECLARE v_n int;
BEGIN
  UPDATE conceptualizador.caso c SET orden_id = 12171, orden_nombre = 'SO11972'
   WHERE c.id = 'f7c30404-74b3-4c25-bfc9-67a522ffedd0'::uuid
     AND c.orden_id IS NULL
     AND EXISTS (SELECT 1 FROM comercial.machote m WHERE m.id = c.machote_id AND m.odoo_so_id = 12171);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'conceptualizador_0088: se esperaba 1 renglon y fueron %', v_n;
  END IF;
END
$d88$;
