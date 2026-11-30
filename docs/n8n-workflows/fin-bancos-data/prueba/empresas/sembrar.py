"""Siembra una base LOCAL de pruebas para el motor de Data Bancos con empresas (fts-chats#23).

Todo es SINTÉTICO: usa los fixtures del procesador (cuentas, comercios y montos inventados) y el pipeline real,
así las vistas quedan como en producción. Necesita un checkout de la rama del procesador (fts-bancos):
    BANCOS_WT=<checkout> BANCOS_TEST_PG="host=/tmp port=5433 user=postgres" python sembrar.py <nombre_base>
Deja: BBVA 3 cuentas × 8 meses, Jeeves 1 ciclo, Chase cheques 2 meses (cadena), Chase tarjeta 1 ciclo validado
(con su pago cruzado contra cheques) y 1 ciclo de tarjeta que NO cuadra (no debe verse en ninguna consulta)."""
import os
import subprocess
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

WT = Path(os.environ["BANCOS_WT"]).resolve()
PROC = WT / "bancos" / "procesador"
sys.path.insert(0, str(PROC))
sys.path.insert(0, str(PROC / "tests"))
PG = os.environ.get("BANCOS_TEST_PG", "host=/tmp port=5433 user=postgres")
nombre = sys.argv[1]


def psql(db, *args):
    return subprocess.run(["psql", f"{PG} dbname={db}", "-v", "ON_ERROR_STOP=1", "-q", *args], check=True, capture_output=True, text=True)


psql("postgres", "-c", f"DROP DATABASE IF EXISTS {nombre} WITH (FORCE)")
psql("postgres", "-c", f"CREATE DATABASE {nombre}")
for m in sorted((WT / "db" / "migrations" / "bancos").glob("bancos_*.sql")):
    psql(nombre, "-1", "-f", str(m))

from fixtures import CUENTAS_JSON, escenario, pdf_estado  # noqa: E402
import chase_fixtures as F  # noqa: E402
import jeeves_fixtures as J  # noqa: E402

os.environ.update(DATABASE_URL=f"{PG} dbname={nombre}", BANCOS_DB_ROLE="bancos_app", BANCOS_CUENTAS_JSON=CUENTAS_JSON,
                  BANCOS_PERIODO_INICIO="2026-01")
from fts_bancos.sinteticos import rfc  # noqa: E402
os.environ["BANCOS_RFC"] = rfc()
os.environ.pop("BANCOS_HMAC_SECRET", None)
from fts_bancos import pipeline  # noqa: E402
from fts_bancos.cuentas import cargar_de_entorno  # noqa: E402
from fts_bancos.db import conexion  # noqa: E402

with conexion() as con:
    pipeline.sembrar(con, cargar_de_entorno())

archivos = {f"{k}.pdf": pdf_estado(e) for k, e in escenario().items()}
archivos["SERVICIOS_FTS_SA_DE_CV_2026-08.pdf"] = J.pdf_jeeves_es()
feb = F.cheques_base(inicio=date(2026, 2, 1), fin=date(2026, 2, 28))
mar = F.cheques_base(saldo=F.saldo_final_chk(feb))
archivos["chk-feb.pdf"] = F.pdf_cheques(feb)
archivos["chk-mar.pdf"] = F.pdf_cheques(mar)
t = F.tarjeta_base(apertura=date(2026, 2, 18), cierre=date(2026, 3, 17))
t.grupos[0][2][0] = F.MovTc((3, 14), "Payment Thank You-Mobile", Decimal("-1500.00"))   # su par sale de cheques el 12-mar
archivos["tc-mar.pdf"] = F.pdf_tarjeta(t)
archivos["tc-abr-no-cuadra.pdf"] = F.pdf_tarjeta(F.tarjeta_base(apertura=date(2026, 3, 18), cierre=date(2026, 4, 17), quitar=(1, 0)))

with conexion() as con:
    cid = pipeline.abrir_corrida(con, "fixture")
res = {}
for n, datos in archivos.items():
    with conexion() as con:
        cat, reglas = pipeline.catalogo_db(con), pipeline.reglas_db(con)
        it = pipeline.procesar_archivo(con, datos, n, {"origen": "fixture"}, cid, cat, reglas)[0]
        res[n] = (it.estado, it.tipo)
with conexion() as con:
    pipeline.cerrar_corrida(con, cid, pipeline.catalogo_db(con), graph_ok=True, hoy=date(2026, 9, 15))
estados = {}
for n, (e, tipo) in res.items():
    estados[(tipo, e)] = estados.get((tipo, e), 0) + 1
print("sembrado", nombre, sorted(estados.items()))
assert res["tc-abr-no-cuadra.pdf"][0] == "no_cuadra", res["tc-abr-no-cuadra.pdf"]
assert res["tc-mar.pdf"][0] == "validado" and res["chk-mar.pdf"][0] == "validado", res
