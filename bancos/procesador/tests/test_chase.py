"""Lector de Chase (FTS Full Technology Systems LLC, USD) — fts-chats#23.

PDF sintéticos que copian el acomodo medido, con cuentas, nombres y montos inventados. Casos:
cuadra, falta un renglón, sección con total distinto, sección ausente, corte que cruza de año,
renglón de tipo de cambio, PDF cifrado, comercio con «pago» que es cargo, otra razón social,
cadena V3, cruce de pagos tarjeta↔cheques, aislamiento de Servicios FTS, diagnóstico sin escritura,
banco sin lector y reproceso por sha de un archivo que se rechazó antes de existir el lector."""
from dataclasses import replace
from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

import chase_fixtures as F
from fixtures import escenario, pdf_estado, pdf_texto
from fts_bancos import chase, pipeline
from fts_bancos.db import conexion


def _procesar(pdf, nombre):
    with conexion() as con:
        cat, reglas = pipeline.catalogo_db(con), pipeline.reglas_db(con)
        return pipeline.procesar_archivo(con, pdf, nombre, {"origen": "fixture"}, None, cat, reglas)[0]


def _uno(sql, *args):
    with conexion() as con, con.cursor() as cur:
        cur.execute(sql, args)
        return cur.fetchone()


# ── el lector solo ──
def test_cheques_cuadra_con_signo_por_seccion():
    e = F.cheques_base()
    est = chase.parsear(F.pdf_cheques(e))
    ok, det = chase.validar(est)
    assert ok, det["texto"]
    assert est.producto == "cheques" and est.cuenta_mask == "…0001" and est.ciclo == "2026-03" and est.empresa_ok
    assert est.saldo_final == F.saldo_final_chk(e)
    assert len(est.movimientos) == 8
    # «Pago Comercio …» está en retiros con tarjeta de débito: sale, sin importar la palabra
    pago = next(x for x in est.movimientos if "Pago Comercio" in x.descripcion)
    assert pago.monto == Decimal("-75.25") and pago.seccion == "atmdebitcardwithdrawals"
    # la devolución con tarjeta está en depósitos: entra
    assert next(x for x in est.movimientos if "Return" in x.descripcion).monto == Decimal("45.10")
    # los señuelos («Total Card Purchases», detalle de comisiones) no son movimientos
    assert {p["prueba"] for p in det["pruebas"]} >= {"V1 resumen", "V1 movimientos", "V2 número total", "V2 saldo diario"}


def test_tipo_de_cambio_es_parte_de_la_descripcion_no_un_movimiento():
    est = chase.parsear(F.pdf_cheques(F.cheques_base()))
    x = next(x for x in est.movimientos if "Comercio Prueba Uno Ciudad" in x.descripcion)
    assert "Exchg Rte" in x.descripcion and x.monto == Decimal("-120.00")
    t = chase.parsear(F.pdf_tarjeta(F.tarjeta_base()))
    h = next(x for x in t.movimientos if "HOTEL" in x.descripcion)
    assert "EXCHG RATE" in h.descripcion and h.monto == Decimal("150.00") and len(t.movimientos) == 6


def test_cheques_falta_un_renglon_no_cuadra_con_la_diferencia():
    e = F.cheques_base(quitar_renglon=("ATM & DEBIT CARD WITHDRAWALS", 2))   # el resumen lo cuenta, el detalle no lo trae
    ok, det = chase.validar(chase.parsear(F.pdf_cheques(e)))
    assert not ok
    assert "V1 movimientos" in det["texto"] and "310.40" in det["texto"]
    assert "número" in det["texto"]


def test_codigo_en_el_margen_a_la_altura_de_un_cargo_no_se_come_el_renglon():
    """fts-chats#23: un código de control de 20 dígitos impreso en el margen derecho (x0 = 601) cayó
    en la misma línea que un cargo; el monto dejó de ser la última palabra y el lector se saltó el
    renglón (cheques 2025-08, 2025-11 y 2026-02, diferencias 14.86, 16.92 y 68.68)."""
    from fts_bancos.bbva import _lineas
    from fts_bancos.bbva import abrir_pdf
    e = F.cheques_base(codigo_margen=("ATM & DEBIT CARD WITHDRAWALS", 1))
    pdf = F.pdf_cheques(e)
    # el caso de verdad ocurre: el código sale en el mismo renglón que el cargo, como última palabra
    with abrir_pdf(pdf) as doc:
        renglon = next(l for p in doc.pages for l in _lineas(p) if any("Pago" in w.texto for w in l))
    assert renglon[-1].texto == "10000000000000000001" and renglon[-1].x0 >= chase.MARGEN_DERECHO_X
    est = chase.parsear(pdf)
    ok, det = chase.validar(est)
    assert ok, det["texto"]
    assert len(est.movimientos) == 8
    pago = next(x for x in est.movimientos if "Pago Comercio" in x.descripcion)
    assert pago.monto == Decimal("-75.25") and "10000000000000000001" not in pago.descripcion
    assert est.parser_version == "chase-1.0.1"


def test_cheques_total_de_seccion_distinto_no_cuadra():
    e = F.cheques_base(total_impreso_extra={"ELECTRONIC WITHDRAWALS": Decimal("0.01")})
    ok, det = chase.validar(chase.parsear(F.pdf_cheques(e)))
    assert not ok and "total impreso" in det["texto"] and "0.01" in det["texto"]


def test_cheques_seccion_ausente_no_cuadra():
    e = F.cheques_base(sin_bloque="FEES")          # el resumen trae Fees y el detalle no
    ok, det = chase.validar(chase.parsear(F.pdf_cheques(e)))
    assert not ok and "Fees" in det["texto"] and "3.60" in det["texto"]


def test_cheques_seccion_que_sigue_en_otra_pagina():
    e = F.cheques_base(partir_en_pagina=1)         # cada renglón en su página, con *start* repetido
    est = chase.parsear(F.pdf_cheques(e))
    ok, det = chase.validar(est)
    assert ok, det["texto"]
    assert len(est.movimientos) == 8


def test_pdf_cifrado_sin_clave_de_apertura_se_lee():
    pdf = F.pdf_cheques(F.cheques_base(cifrar=True))
    assert b"/Encrypt" in pdf
    ok, det = chase.validar(chase.parsear(pdf))
    assert ok, det["texto"]


def test_tarjeta_cuadra_con_subtotales_por_tarjeta():
    t = F.tarjeta_base()
    est = chase.parsear(F.pdf_tarjeta(t))
    ok, det = chase.validar(est)
    assert ok, det["texto"]
    assert est.producto == "tarjeta" and est.cuenta_mask == "…4321" and est.ciclo == "2026-06"
    assert est.periodo_inicio == date(2026, 5, 18) and est.saldo_final == F.saldo_nuevo_tc(t)
    assert est.resumen["subtotales_modo"] == "despues"
    assert {x.tarjeta for x in est.movimientos} == {"1111", "2222"}
    # «PAGO TIENDA PRUEBA» es un cargo: el signo impreso manda, no la palabra
    assert next(x for x in est.movimientos if "PAGO TIENDA" in x.descripcion).monto == Decimal("19.99")
    # el cupón («New Balance:») y la tabla de intereses no se leen como resumen ni como movimientos
    assert est.resumen["purchases"] == Decimal("64.30") + Decimal("150.00") + Decimal("19.99")


def test_tarjeta_falta_un_renglon_no_cuadra():
    t = F.tarjeta_base(quitar=(1, 0))
    ok, det = chase.validar(chase.parsear(F.pdf_tarjeta(t)))
    assert not ok and "150.00" in det["texto"]


def test_tarjeta_corte_que_cruza_de_anio():
    t = F.tarjeta_base(apertura=date(2025, 12, 18), cierre=date(2026, 1, 17))
    est = chase.parsear(F.pdf_tarjeta(t))
    ok, det = chase.validar(est)
    assert ok, det["texto"]
    assert est.ciclo == "2026-01"
    fechas = sorted({x.fecha for x in est.movimientos})
    assert fechas[0] == date(2025, 12, 20) and fechas[-1] == date(2026, 1, 9)


def test_cheques_corte_que_cruza_de_anio():
    e = F.cheques_base(inicio=date(2025, 12, 1), fin=date(2025, 12, 31))
    est = chase.parsear(F.pdf_cheques(e))
    assert chase.validar(est)[0] and est.ciclo == "2025-12" and all(x.fecha.year == 2025 for x in est.movimientos)


# ── en el pipeline ──
def test_pipeline_valida_y_lo_guarda_aparte_de_servicios_fts(base_limpia):
    it = _procesar(F.pdf_cheques(F.cheques_base()), "20260331-statements-0001-.pdf")
    assert it.estado == "validado", it.motivo
    assert it.tipo == "chase_cheques" and it.periodo == "2026-03"
    assert it.carpeta_destino.startswith("01 Estados de cuenta originales - FTS Full Technology Systems LLC/")
    assert it.nombre_destino == "Chase_Cheques-USD_FTS-LLC_0001_2026-03.pdf"
    a = _uno("SELECT estado, empresa, tipo_detectado FROM bancos.archivos WHERE sha256=%s", it.sha256)
    assert a["empresa"] == "FTS Full Technology Systems LLC" and a["tipo_detectado"] == "chase_cheques"
    assert _uno("SELECT count(*) AS n FROM bancos.chase_movimientos")["n"] == 8
    # nada entra a las tablas ni vistas de Servicios FTS
    for t in ("estados", "movimientos", "v_estados_validados", "v_movimientos_validados"):
        assert _uno(f"SELECT count(*) AS n FROM bancos.{t}")["n"] == 0, t
    # mismo mes, mismo contenido en otro archivo: duplicado, no un segundo validado
    dup = _procesar(F.pdf_cheques(F.cheques_base(cifrar=True)), "copia.pdf")
    assert dup.estado == "duplicado"


def test_pipeline_no_cuadra_queda_con_la_diferencia(base_limpia):
    it = _procesar(F.pdf_cheques(F.cheques_base(sin_bloque="FEES")), "x.pdf")
    assert it.estado == "no_cuadra" and "3.60" in it.motivo
    assert _uno("SELECT count(*) AS n FROM bancos.v_chase_estados")["n"] == 0


def test_pipeline_otra_razon_social(base_limpia):
    it = _procesar(F.pdf_cheques(F.cheques_base(empresa="OTRA EMPRESA DE PRUEBA LLC")), "x.pdf")
    assert it.estado == "rechazado" and it.accion == "otras" and "FTS Full Technology Systems LLC" in it.motivo


def test_cadena_v3_y_cruce_de_pagos(base_limpia):
    feb = F.cheques_base(inicio=date(2026, 2, 1), fin=date(2026, 2, 28))
    mar = F.cheques_base(saldo=F.saldo_final_chk(feb))
    for e, n in ((feb, "feb.pdf"), (mar, "mar.pdf")):
        assert _procesar(F.pdf_cheques(e), n).estado == "validado"
    # el pago de la tarjeta (1,500.00) sale de cheques el 12-mar y entra a la tarjeta el 14-mar
    t = F.tarjeta_base(apertura=date(2026, 2, 18), cierre=date(2026, 3, 17))
    t.grupos[0][2][0] = F.MovTc((3, 14), "Payment Thank You-Mobile", Decimal("-1500.00"))
    assert _procesar(F.pdf_tarjeta(t), "tc.pdf").estado == "validado"
    with conexion() as con, con.cursor() as cur:
        cur.execute("SELECT producto, ciclo, v3 FROM bancos.v_chase_cadena ORDER BY producto, ciclo")
        assert [tuple(r.values()) for r in cur.fetchall()] == [("cheques", "2026-02", "sin_anterior"), ("cheques", "2026-03", "ok"),
                                                              ("tarjeta", "2026-03", "sin_anterior")]
        cur.execute("SELECT monto, cheques_fecha FROM bancos.v_chase_cruce_pagos ORDER BY monto")
        filas = cur.fetchall()
    assert [(str(r["monto"]), str(r["cheques_fecha"])) for r in filas] == [("12.00", "None"), ("1500.00", "2026-03-12")]


def test_diag_chase_no_escribe_y_explica(base_limpia, monkeypatch):
    """Un estado de Chase que se rechazó antes de existir el lector: el diagnóstico lo lee sin escribir,
    y después el reproceso por sha lo valida sobre el MISMO archivo."""
    pdf = F.pdf_cheques(F.cheques_base())
    with monkeypatch.context() as mp:
        mp.setattr(chase, "detectar", lambda t: None)                 # el lector todavía no existía
        it = _procesar(pdf, "20260331-statements-0001-.pdf")
    assert it.estado == "rechazado" and it.motivo == "el PDF no es un estado de cuenta"
    from fts_bancos.app import app
    c = TestClient(app)
    antes = _uno("SELECT (SELECT count(*) FROM bancos.archivos) AS a, (SELECT count(*) FROM bancos.chase_estados) AS e")
    d = c.get(f"/diag/chase/{it.sha256}").json()
    assert d["ok"] and d["validado_si_se_reprocesa"] and d["producto"] == "cheques" and d["movimientos"] == 8
    assert all("descripcion" not in str(k) for k in d)                 # sin descripciones ni comercios
    todos = c.get("/diag/chase").json()
    assert len(todos["archivos"]) == 1 and todos["cadena"][0]["v3"] == "sin_anterior"
    assert _uno("SELECT (SELECT count(*) FROM bancos.archivos) AS a, (SELECT count(*) FROM bancos.chase_estados) AS e") == antes
    r = c.post(f"/reprocesar/{it.sha256}").json()
    assert r["estado_antes"] == "rechazado" and r["estado_despues"] == "validado", r
    assert _uno("SELECT count(*) AS n FROM bancos.archivos")["n"] == antes["a"]


def test_estado_de_banco_sin_lector_no_es_no_es_estado(base_limpia):
    pdf = pdf_texto(["Statement of account", "Opening Balance 1,000.00", "Closing Balance 900.00", "Banco Ficticio de Prueba"])
    it = _procesar(pdf, "otro.pdf")
    assert it.estado == "formato_no_soportado" and it.motivo == "recibido, todavía no hay lector de este banco"
    factura = _procesar(pdf_texto(["FACTURA A123", "Total 1,000.00"]), "factura.pdf")
    assert factura.estado == "rechazado" and factura.motivo == "el PDF no es un estado de cuenta"


def test_bbva_sigue_igual_con_el_lector_de_chase(base_limpia):
    it = _procesar(pdf_estado(escenario()["general_2026-03"]), "GEN 03.pdf")
    assert it.estado == "validado" and it.tipo == "bbva_estado"
    assert _uno("SELECT empresa FROM bancos.archivos WHERE sha256=%s", it.sha256)["empresa"] == "Servicios FTS SA de CV"


def test_migracion_llena_la_empresa_solo_en_lo_identificado():
    """bancos_0014 sobre una base con archivos ya existentes: BBVA/Jeeves/Payana → Servicios FTS; lo ajeno por RFC
    y lo no identificado (aquí van los de Chase recibidos antes del lector) quedan vacíos."""
    import uuid
    from conftest import MIGRACIONES, _psql
    db = "t_" + uuid.uuid4().hex[:10]
    _psql("postgres", "-c", f"CREATE DATABASE {db}")
    try:
        previas = [m for m in MIGRACIONES if m.name < "bancos_0014"]
        for m in previas:
            _psql(db, "-1", "-f", str(m))
        filas = [("bbva_estado", "validado", None), ("bbva_estado", "rechazado", "el estado no es de una cuenta de Servicios FTS (RFC distinto)"),
                 ("jeeves", "validado", None), ("jeeves_csv", "validado", None), ("payana", "formato_no_soportado", None),
                 ("pdf", "rechazado", "el PDF no es un estado de cuenta"), ("pdf_otro_banco", "formato_no_soportado", None)]
        for i, (t, e, mo) in enumerate(filas):
            sha = f"{i:064x}"
            _psql(db, "-c", f"INSERT INTO bancos.blobs (sha256, bytes, contenido) VALUES ('{sha}', 1, 'x'::bytea);"
                            f"INSERT INTO bancos.archivos (sha256, nombre_original, origen, tipo_detectado, estado, motivo) "
                            f"VALUES ('{sha}', 'a{i}.pdf', 'buzon', '{t}', '{e}', {'NULL' if mo is None else repr(mo)})")
        _psql(db, "-1", "-f", str([m for m in MIGRACIONES if m.name.startswith("bancos_0014")][0]))
        out = _psql(db, "-At", "-c", "SELECT tipo_detectado || '/' || estado || '=' || coalesce(empresa, 'VACIA') FROM bancos.archivos ORDER BY id").stdout.strip().split("\n")
        assert out == ["bbva_estado/validado=Servicios FTS SA de CV", "bbva_estado/rechazado=VACIA", "jeeves/validado=Servicios FTS SA de CV",
                       "jeeves_csv/validado=Servicios FTS SA de CV", "payana/formato_no_soportado=Servicios FTS SA de CV",
                       "pdf/rechazado=VACIA", "pdf_otro_banco/formato_no_soportado=VACIA"]
    finally:
        _psql("postgres", "-c", f"DROP DATABASE IF EXISTS {db} WITH (FORCE)")
