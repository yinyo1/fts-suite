"""Solicitud y acuse de Chase (bancos_0014, fts-chats#23). Datos SINTÉTICOS.

Chase es de FTS Full Technology Systems LLC: se pide desde noviembre 2026 (lo de antes ya llegó),
en USD, y se cierra con un estado validado en bancos.chase_estados, no en las tablas de Servicios FTS."""
from datetime import date

import chase_fixtures as F
from test_solicitud import correr, q, render, uno


def _chase(hoy):
    return [(f["fuente"], f["periodo"], f["motivo"], f["moneda"])
            for f in q("SELECT fuente, periodo, motivo, moneda FROM bancos.f_faltantes(%s) WHERE fuente LIKE 'chase%%' ORDER BY fuente, periodo", hoy)]


def test_se_pide_desde_noviembre_2026_en_usd(base):
    assert _chase("2026-11-30") == []                          # noviembre todavía no se puede pedir
    assert _chase("2026-12-03") == [("chase_cheques", "2026-11", "faltante", "USD"),
                                    ("chase_tarjeta", "2026-11", "faltante", "USD")]


def test_un_estado_validado_cierra_lo_que_se_pide_y_el_acuse_lo_nombra(base):
    chk = F.cheques_base(inicio=date(2026, 11, 1), fin=date(2026, 11, 30))
    tc = F.tarjeta_base(apertura=date(2026, 10, 18), cierre=date(2026, 11, 17))
    cid = correr({"cheques.pdf": F.pdf_cheques(chk), "tarjeta.pdf": F.pdf_tarjeta(tc)}, hoy=date(2026, 12, 3))
    assert _chase("2026-12-03") == []
    d = uno("SELECT bancos.f_acuse(%s, '2026-12-03', 'prueba')", cid)
    tipos = {v["tipo"]: v for v in d["validados"]}
    assert tipos["chase_cheques"]["cuenta"] == "Chase cheques, FTS LLC" and tipos["chase_cheques"]["moneda"] == "USD"
    assert tipos["chase_tarjeta"]["cuenta"] == "Chase tarjeta, FTS LLC (estado general)"
    assert tipos["chase_tarjeta"]["periodo"] == "2026-11"


def test_no_cuadra_se_vuelve_a_pedir_como_no_cuadra(base):
    chk = F.cheques_base(inicio=date(2026, 11, 1), fin=date(2026, 11, 30), sin_bloque="FEES")
    correr({"cheques.pdf": F.pdf_cheques(chk)}, hoy=date(2026, 12, 3))
    assert ("chase_cheques", "2026-11", "no_cuadra", "USD") in _chase("2026-12-03")


def test_instrucciones_dicen_como_bajarlos_y_que_la_llc_va_al_mismo_buzon(base):
    html = uno("SELECT cuerpo_html FROM bancos.plantillas_correo WHERE clave='instrucciones'")
    assert "Chase (FTS Full Technology Systems LLC)" in html and "More y luego a Statements" in html
    assert "estado GENERAL de la cuenta" in html and "van al mismo buzón" in html
    assert html.count("<b>Jeeves</b>") == 1                     # el bloque de Jeeves sigue una sola vez
