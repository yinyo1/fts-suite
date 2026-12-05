"""POST /reprocesar/{sha}: relee un archivo guardado desde bancos.blobs, sin que el PDF viaje por HTTP.

Motivo (fts-chats#23): reprocesar mandando el PDF como bytes desde n8n lo corrompió y dejó dos
renglones nuevos rechazados («no es un PDF ni un ZIP»). Estas pruebas exigen tres cosas:
  1. no se crean renglones nuevos (archivos, blobs ni avistamientos);
  2. se valida sólo si cuadra al centavo: un estado que no cuadra sigue 'no_cuadra';
  3. lo que ya quedó bien (validado) no se toca.
Todo con PDF sintéticos: cuentas, nombres y montos inventados."""
import subprocess
from decimal import Decimal

from fastapi.testclient import TestClient
from fixtures import escenario, pdf_estado

from fts_bancos import bbva, pipeline
from fts_bancos.db import conexion


def _conteos():
    with conexion() as con, con.cursor() as cur:
        out = {}
        for t in ("archivos", "blobs", "avistamientos", "estados"):
            cur.execute(f"SELECT count(*) AS n FROM bancos.{t}")
            out[t] = cur.fetchone()["n"]
        return out


def _estado(sha):
    with conexion() as con, con.cursor() as cur:
        cur.execute("SELECT estado, motivo FROM bancos.archivos WHERE sha256=%s", (sha,))
        return cur.fetchone()


def _procesar(pdf, nombre):
    with conexion() as con:
        cat, reglas = pipeline.catalogo_db(con), pipeline.reglas_db(con)
        return pipeline.procesar_archivo(con, pdf, nombre, {"origen": "fixture"}, None, cat, reglas)[0]


def test_rechazado_se_valida_al_releer_sin_crear_renglones(base_limpia, monkeypatch):
    E = escenario()
    pdf = pdf_estado(E["general_2026-03"])
    real = bbva.parsear

    def falla(_):
        raise bbva.ErrorParser("MARCADOR_AUSENTE", "lector viejo que no entendía este estado")
    monkeypatch.setattr(bbva, "parsear", falla)
    it = _procesar(pdf, "GEN 03.pdf")
    assert it.estado == "rechazado"
    monkeypatch.setattr(bbva, "parsear", real)

    antes = _conteos()
    from fts_bancos.app import app
    r = TestClient(app).post(f"/reprocesar/{it.sha256}").json()
    assert r["ok"] and r["reprocesado"] and r["estado_antes"] == "rechazado" and r["estado_despues"] == "validado", r
    despues = _conteos()
    assert {k: despues[k] for k in ("archivos", "blobs", "avistamientos")} == {k: antes[k] for k in ("archivos", "blobs", "avistamientos")}
    assert despues["estados"] == antes["estados"] + 1      # el estado leído, sobre el MISMO archivo
    assert _estado(it.sha256)["estado"] == "validado"


def test_no_cuadra_no_se_valida_al_releer(base_limpia):
    E = escenario()
    e = E["general_2026-04"]
    e.corromper_total_cargos = Decimal("0.01")              # un centavo de diferencia en el resumen
    it = _procesar(pdf_estado(e), "GEN 04.pdf")
    assert it.estado == "no_cuadra"
    antes = _conteos()
    from fts_bancos.app import app
    r = TestClient(app).post(f"/reprocesar/{it.sha256}").json()
    assert r["ok"] and r["estado_despues"] == "no_cuadra", r
    assert _conteos()["archivos"] == antes["archivos"] and _conteos()["avistamientos"] == antes["avistamientos"]
    assert _estado(it.sha256)["estado"] == "no_cuadra"


def test_validado_no_se_toca_y_errores_con_nombre(base_limpia):
    E = escenario()
    it = _procesar(pdf_estado(E["general_2026-05"]), "GEN 05.pdf")
    assert it.estado == "validado"
    from fts_bancos.app import app
    c = TestClient(app)
    antes = _conteos()
    r = c.post(f"/reprocesar/{it.sha256}").json()
    assert r["ok"] and r["reprocesado"] is False and r["estado_despues"] == "validado"
    assert _conteos() == antes
    assert c.post("/reprocesar/" + "0" * 64).status_code == 404
    assert c.post("/reprocesar/no-es-un-sha").status_code == 400


def test_blob_que_no_corresponde_a_su_sha_no_se_lee(base_limpia):
    """Si el contenido guardado no da su sha256, no se lee: es justo el caso de un archivo corrupto."""
    from conftest import PG
    E = escenario()
    e = E["general_2026-06"]
    e.corromper_total_cargos = Decimal("0.01")
    it = _procesar(pdf_estado(e), "GEN 06.pdf")
    subprocess.run(["psql", f"{PG} dbname={base_limpia}", "-v", "ON_ERROR_STOP=1", "-q", "-c",
                    f"UPDATE bancos.blobs SET contenido = contenido || 'x'::bytea WHERE sha256 = '{it.sha256}'"],
                   check=True, capture_output=True)
    from fts_bancos.app import app
    r = TestClient(app).post(f"/reprocesar/{it.sha256}").json()
    assert r["ok"] is False and r["codigo"] == "BLOB_NO_COINCIDE"
    assert _estado(it.sha256)["estado"] == "no_cuadra"
