"""Estados de cuenta y CSV de Jeeves SINTÉTICOS (datos inventados) para las pruebas.

El acomodo imita lo descrito del PDF real (página 1 con el Balance Detail, páginas de detalle
con DATE/USER/MERCHANT/ACCOUNT/AMOUNT). Es un supuesto hasta tener el primer PDF real: el lector
no depende de posiciones fijas y V1 detecta cualquier lectura equivocada.
"""
from __future__ import annotations

import csv
import io
from decimal import Decimal

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

EMPRESA = "Servicios FTS SA de CV"

# Ciclo de agosto 2026 de la prueba a): los montos del resumen son los del caso descrito;
# los renglones son inventados y suman exactamente cada partida.
RESUMEN_AGO = {
    "Previous Balance": Decimal("-21014.03"), "Payments": Decimal("-168574.45"), "Cashback": Decimal("0.00"),
    # 1.2.0 (fts-chats#15): el cargo de Jeeves (150.00) va en el Ajuste, no en New Charges, como en los PDF reales
    "New Charges": Decimal("187787.92"), "Late Payment Penalty": Decimal("0.00"), "Jeeves Pay Fee": Decimal("0.00"),
    "Adjustment": Decimal("446.52"), "Amount Due": Decimal("-1354.04"),
}


def _consumos_ago() -> list[tuple]:
    """(fecha 'Mon DD, YYYY HH:MM', usuario, comercio, tarjeta, monto MXN, monto USD) que suman New Charges."""
    filas = [
        ("Jul 30, 2026 17:00", "Usuario Uno", "Ferreteria Prueba", "4548", Decimal("1250.00"), None),
        ("Jul 31, 2026 09:12", "Usuario Dos", "Material Electrico Demo", "4666", Decimal("3400.50"), None),
        ("Aug 03, 2026 10:15", "Usuario Uno", "Gasolinera Ficticia", "4548", Decimal("950.00"), None),
        ("Aug 05, 2026 12:40", "Usuario Tres", "Software Ejemplo Inc", "6831", Decimal("1790.10"), Decimal("99.00")),
        ("Aug 09, 2026 18:20", "Usuario Dos", "Ferreteria Prueba", "4666", Decimal("-860.98"), None),
        ("Aug 15, 2026 08:00", "Jeeves", "Jeeves Debit - Cargo por usuario extra", "6831", Decimal("150.00"), None),
    ]
    resto = RESUMEN_AGO["New Charges"] - sum(f[4] for f in filas if not f[2].startswith("Jeeves Debit"))
    # el resto se reparte en 40 consumos iguales + el residuo en el último, para tener varias páginas
    n = 40
    base = (resto / n).quantize(Decimal("0.01"))
    for i in range(n):
        m = base if i < n - 1 else resto - base * (n - 1)
        dia = 6 + (i % 22)
        filas.append((f"Aug {dia:02d}, 2026 {9 + i % 9:02d}:{(i * 7) % 60:02d}", f"Usuario {1 + i % 4}",
                      f"Comercio Sintetico {i + 1}", ["4548", "4666", "6831", "1242"][i % 4], m, None))
    return filas


def renglones_ago(quitar: int | None = None) -> list[tuple]:
    filas = _consumos_ago()
    filas.append(("Aug 16, 2026 11:00", "Jeeves", "Adjustment - Credit Line", "", Decimal("296.52"), None))
    filas.append(("Aug 31, 2026 13:00", "Jeeves", "Payment - 168,574.45 MXN Paid", "", Decimal("-168574.45"), None))
    if quitar is not None:
        filas.pop(quitar)
    return filas


def _m(v: Decimal) -> str:
    s = f"{abs(v):,.2f}"
    return f"$({s})" if v < 0 else f"${s}"


def pdf_jeeves(resumen=None, renglones=None, empresa=EMPRESA, periodo=("Aug 01, 2026", "Aug 31, 2026"),
               statement_date="Sep 01, 2026") -> bytes:
    resumen = resumen or RESUMEN_AGO
    renglones = renglones if renglones is not None else renglones_ago()
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    w, h = letter
    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, h - 50, "Jeeves")
    c.setFont("Helvetica", 9)
    c.drawString(40, h - 64, "www.tryjeeves.com")
    c.drawString(40, h - 90, empresa)
    c.drawString(40, h - 104, "Monterrey, Nuevo Leon, Mexico")
    c.drawString(360, h - 90, f"Statement Date: {statement_date}")
    c.drawString(360, h - 104, f"Statement Period: {periodo[0]} - {periodo[1]}")
    c.drawString(360, h - 118, "Billing Method: Monthly")
    c.setFont("Helvetica-Bold", 11)
    c.drawString(40, h - 150, "Balance Detail")
    c.setFont("Helvetica", 10)
    y = h - 170
    for k, v in resumen.items():
        c.drawString(40, y, k)
        c.drawRightString(300, y, _m(v) + " MXN")
        y -= 16
    c.showPage()

    def encabezado():
        c.setFont("Helvetica-Bold", 9)
        yy = h - 60
        for x, t in ((40, "DATE"), (150, "USER"), (250, "MERCHANT"), (440, "ACCOUNT"), (520, "AMOUNT")):
            c.drawString(x, yy, t)
        c.setFont("Helvetica", 8)
        return yy - 16
    y = encabezado()
    for f in renglones:
        if y < 60:
            c.drawString(40, 40, f"Page {c.getPageNumber()} of --")
            c.showPage()
            y = encabezado()
        fecha, usuario, comercio, tarjeta, mxn, usd = f
        c.drawString(40, y, fecha)
        c.drawString(150, y, usuario)
        c.drawString(250, y, comercio)
        if tarjeta:
            c.drawString(440, y, "****" + tarjeta)
        c.drawRightString(575, y, _m(mxn))
        if usd is not None:
            y -= 11
            c.drawRightString(575, y, f"USD {usd:,.2f}")
        y -= 14
    c.showPage()
    c.save()
    return buf.getvalue()


# ── CSV ──
COLUMNAS_79 = [
    "Unique ID", "Credit or Debit", "Transaction Type", "Sub Transaction Type", "Created At UTC", "Posted At UTC", "User",
    "User Email", "Transaction Status", "Amount (origin currency)", "Currency", "Amount (destination currency)",
    "Exchange Rate", "FX Fees", "Payment Description", "Memo", "Payee", "Category", "Attachments", "Card Name",
    "Card Number (last four)", "Card Type", "SAT Uuid", "SAT Subtotal", "SAT Tax", "SAT Total", "SAT Issuer RFC",
    "SAT Issuer Name", "SAT Status",
] + [f"Extra Column {i}" for i in range(1, 51)]
assert len(COLUMNAS_79) == 79


def fila_csv(uid, cd="Debit", sub="Line of Credit Card Purchase", creado="30/07/2026 23:00", posted="01/08/2026 10:00",
             monto="1250.00", memo="", payee="Ferreteria Prueba", categoria="Hardware Stores", tarjeta="4548",
             sat_uuid="", sat_subtotal="", sat_tax="", sat_total="", moneda="MXN", monto_origen=None) -> dict:
    return {"Unique ID": uid, "Credit or Debit": cd, "Transaction Type": "Card" if "Settlement" not in sub else "Payment",
            "Sub Transaction Type": sub, "Created At UTC": creado, "Posted At UTC": posted, "User": "Usuario Uno",
            "User Email": "usuario@ejemplo.invalid", "Transaction Status": "Settled", "Amount (origin currency)": monto_origen or monto,
            "Currency": moneda, "Amount (destination currency)": monto, "Exchange Rate": "1", "FX Fees": "0",
            "Payment Description": "", "Memo": memo, "Payee": payee, "Category": categoria,
            "Attachments": "https://ejemplo.invalid/comprobante", "Card Name": "Tarjeta Prueba",
            "Card Number (last four)": tarjeta, "Card Type": "Virtual", "SAT Uuid": sat_uuid, "SAT Subtotal": sat_subtotal,
            "SAT Tax": sat_tax, "SAT Total": sat_total, "SAT Issuer RFC": "", "SAT Issuer Name": "", "SAT Status": "Vigente" if sat_uuid else ""}


def csv_jeeves(filas: list[dict]) -> bytes:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=COLUMNAS_79, extrasaction="ignore")
    w.writeheader()
    for f in filas:
        w.writerow(f)
    return ("﻿" + buf.getvalue()).encode("utf-8")


def csv_de_pdf(renglones=None, prefijo="U") -> list[dict]:
    """Las mismas transacciones del PDF en forma de CSV (sin el cargo de Jeeves ni el ajuste)."""
    import datetime as dt
    out = []
    meses = {"Jul": 7, "Aug": 8, "Sep": 9}
    for i, f in enumerate(renglones if renglones is not None else renglones_ago()):
        fecha, usuario, comercio, tarjeta, mxn, usd = f
        if comercio.startswith(("Jeeves Debit", "Adjustment")):
            continue
        mes, dia, _, hhmm = fecha.replace(",", "").split(" ")
        local = dt.datetime(2026, meses[mes], int(dia), int(hhmm[:2]), int(hhmm[3:]))
        utc = local + dt.timedelta(hours=6)
        # se liquida al día siguiente (los del 30-31 de julio se aplican en agosto)
        if local.month == 7:                      # comprados el 30-31 de julio, aplicados el 1 de agosto
            posted = dt.datetime(2026, 8, 1, 16, 0)
        elif local.day >= 28:                     # fin de mes: se aplica el mismo día
            posted = utc
        else:
            posted = utc + dt.timedelta(days=1)
        if comercio.startswith("Payment"):
            sub, cd = "Line of Credit Settlement", "Credit"
        elif mxn < 0:
            sub, cd = "Line of Credit Card Refund", "Credit"
        else:
            sub, cd = "Line of Credit Card Purchase", "Debit"
        out.append(fila_csv(f"{prefijo}{i:04d}", cd=cd, sub=sub, creado=utc.strftime("%d/%m/%Y %H:%M"),
                            posted=posted.strftime("%d/%m/%Y %H:%M"), monto=f"{abs(mxn):.2f}", payee=comercio, tarjeta=tarjeta or ""))
    return out


# ── PDF en ESPAÑOL con el acomodo REAL (fts-chats#15) ──
# Posiciones tomadas del diagnóstico enmascarado (/diag/estructura) de los PDF reales de septiembre y
# octubre 2026: A4, «Período del Estado de / Cuenta:» con las fechas abajo, «Detalle de Saldo», encabezado
# MONTO arriba de FECHA/USUARIO/COMERCIO/CUENTA y «(MXN)» abajo, y cada movimiento en TRES renglones.
# Todos los nombres, comercios y montos son INVENTADOS.
from reportlab.lib.pagesizes import A4

MES_ES = ["", "ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
RESUMEN_ES_ROT = [("Saldo Anterior", "previous_balance"), ("Pagos", "payments"), ("Cashback", "cashback"),
                  ("Nuevos Cargos", "new_charges"), ("Penalidad por Pago Tardío", "late_fee"),
                  ("Comisión Jeeves Pay", "pay_fee"), ("Ajuste", "adjustment"), ("Monto Adeudado", "amount_due")]


def _m_es(v: Decimal) -> str:
    s = f"{abs(v):,.2f}"
    return f"({s})" if v < 0 else s


def resumen_es_ago(ajuste=Decimal("0.00"), extra_cargos=Decimal("0.00")) -> dict:
    """Como en los PDF reales: el «Ajuste» es la suma de los cargos de Jeeves (aquí 150.00). 'ajuste' es lo que el
    resumen trae ADEMÁS de esos cargos (y que ningún renglón explica); 'extra_cargos', consumos añadidos al detalle."""
    r = {"previous_balance": Decimal("-21014.03"), "payments": Decimal("-168574.45"), "cashback": Decimal("0.00"),
         "new_charges": Decimal("187787.92") + extra_cargos, "late_fee": Decimal("0.00"), "pay_fee": Decimal("0.00"),
         "adjustment": Decimal("150.00") + ajuste}
    r["amount_due"] = sum(r.values(), Decimal("0"))
    return r


def renglones_es_ago(quitar: int | None = None) -> list[tuple]:
    """Los de agosto SIN el renglón de ajuste (el PDF real no trae un renglón rotulado «Ajuste»)."""
    filas = [f for f in renglones_ago() if not f[2].startswith("Adjustment")]
    if quitar is not None:
        filas.pop(quitar)
    return filas


def pdf_jeeves_es(resumen=None, renglones=None, empresa="Servicios Fts Sa De Cv", inicio=(1, 8, 2026), fin=(31, 8, 2026),
                  fecha_estado=(1, 9, 2026)) -> bytes:
    resumen = resumen or resumen_es_ago()
    renglones = renglones if renglones is not None else renglones_es_ago()
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    W, H = A4
    T = lambda top: H - top - 7            # 'top' de pdfplumber → y de reportlab (cuerpo 7 pt)
    fe = lambda d, m, a: f"{d:02d} {MES_ES[m]} {a}"
    paginas_total = 99

    def pie(n):
        c.setFont("Helvetica", 7)
        c.drawString(277, T(818), f"Page {n} of {paginas_total}")

    # página 1: dos columnas de texto que se entrelazan al extraer
    c.setFont("Helvetica", 8)
    c.drawString(380, T(107), "Fecha del Estado de")
    c.drawString(95, T(110), empresa)
    c.drawString(380, T(121), "Cuenta:")
    c.drawString(95, T(132), "Calle Inventada 1234 Centro")
    c.drawString(380, T(135), fe(*fecha_estado))
    c.drawString(95, T(143), "Monterrey, NLE 64000")
    c.drawString(380, T(148), "Período del Estado de")
    c.drawString(95, T(153), "Mexico")
    c.drawString(380, T(161), "Cuenta:")
    c.drawString(380, T(176), fe(*inicio) + " - " + fe(*fin))
    c.drawString(380, T(188), "Método de")
    c.drawString(380, T(202), "Facturación:")
    c.drawString(380, T(216), "Moneda Única")
    c.drawString(380, T(232), "Todas las fechas en UTC.")
    c.drawString(198, T(235), "Resumen del Estado de Cuenta")
    c.drawString(376, T(260), "Total")
    c.drawString(445, T(260), "Tarjeta/Local")
    c.drawString(86, T(279), "Fecha de Vencimiento")
    c.drawString(445, T(279), f"9 {MES_ES[fecha_estado[1]].capitalize()} {fecha_estado[2]}")
    c.drawString(86, T(302), "Monto adeudado (MXN)")
    c.drawString(376, T(302), _m_es(resumen["amount_due"]))           # señuelo: antes del Detalle de Saldo
    c.drawString(445, T(302), _m_es(resumen["amount_due"]))
    c.drawString(85, T(391), "Contáctenos en (soporte@tryjeeves.com ) con preguntas o comentarios.")
    c.drawString(248, T(435), "Detalle de Saldo")
    c.drawString(477, T(460), "MXN")
    top = 480
    for rot, k in RESUMEN_ES_ROT:
        c.drawString(101 if k in ("previous_balance", "amount_due") else 124, T(top), rot)
        c.drawRightString(506, T(top), _m_es(resumen[k]))
        top += 24
    c.drawString(240, T(690), "Opciones de Pago")
    c.drawString(86, T(749), "Pagar MXN")
    c.drawString(369, T(749), _m_es(abs(resumen["amount_due"]) + Decimal("1000")))   # señuelo: otro número después
    pie(1)
    c.showPage()

    def encabezado(primera):
        if primera:
            c.setFont("Helvetica-Bold", 9)
            c.drawString(233, T(84), "Detalle Tarjeta/Local")
        c.setFont("Helvetica-Bold", 7)
        base = 108 if primera else 39
        c.drawString(478, T(base), "MONTO")
        c.drawString(86, T(base + 5), "FECHA")
        c.drawString(150, T(base + 5), "USUARIO")
        c.drawString(242, T(base + 5), "COMERCIO")
        c.drawString(342, T(base + 5), "CUENTA")
        c.drawString(478, T(base + 10), "(MXN)")
        c.setFont("Helvetica", 7)
        return base + 37

    pag = 2
    top = encabezado(True)
    MESES_EN = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    for i, (fecha, usuario, comercio, tarjeta, mxn, usd) in enumerate(renglones):
        if top > 760:
            pie(pag)
            c.showPage()
            pag += 1
            top = encabezado(False)
        mes, dia, anio, hm = fecha.replace(",", "").split()
        envuelto = i % 7 == 3 and len(comercio) > 12            # algunos comercios empiezan un renglón arriba
        partes = comercio.split(" - ", 1) if usuario == "Jeeves" else [comercio]
        if usuario == "Jeeves" and comercio.startswith("Payment"):
            c.drawString(86, T(top), f"{mes} {dia}, {anio}")
            c.drawString(150, T(top), "Payment")
            c.drawRightString(508, T(top + 4), _m_es(mxn))
            c.drawString(86, T(top + 9), hm + ":00")
            c.drawString(150, T(top + 9), f"- {abs(mxn):.1f} MXN Paid")
        elif usuario == "Jeeves":
            c.drawString(86, T(top), f"{mes} {dia}, {anio}")
            c.drawString(150, T(top), "Jeeves Debit")
            c.drawString(86, T(top + 9), hm + ":00")
            c.drawString(150, T(top + 9), "- " + (partes[1] if len(partes) > 1 else partes[0]))
            c.drawRightString(508, T(top + 4), _m_es(mxn))
        else:
            if envuelto:
                c.drawString(242, T(top - 5), comercio[:12])
                resto = comercio[12:].strip()
            else:
                c.drawString(242, T(top), comercio)
                resto = ""
            c.drawString(86, T(top), f"{mes} {dia}, {anio}")
            c.drawString(150, T(top + 4), usuario)
            if resto:
                c.drawString(242, T(top + 4), resto)
            if tarjeta:
                c.drawString(342, T(top + 4), tarjeta)
            c.drawRightString(508, T(top + 4), _m_es(mxn))
            c.drawString(86, T(top + 9), hm + ":00")
            c.drawString(242, T(top + 9), "MONTERREY NL MEX")
        top += 49
    pie(pag)
    c.showPage()
    # páginas finales: instrucciones de pago y preguntas (no son detalle)
    c.setFont("Helvetica", 8)
    c.drawString(226, T(62), "Instrucciones de Pago")
    c.drawString(85, T(243), "Por favor, envíe el pago de MXN utilizando las instrucciones de pago anteriores.")
    c.drawString(90, T(449), "el Monto Adeudado completo para ese producto. Fecha y comercio: no aplica.")
    pie(pag + 1)
    c.showPage()
    c.save()
    return buf.getvalue()
