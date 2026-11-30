"""PDF sintéticos de Chase que copian el acomodo MEDIDO en los estados reales (fts-chats#23):
posiciones x de cada columna, los marcadores invisibles *start*/*end*, títulos en negrita con
las letras dobles, descripciones de varios renglones, renglones de tipo de cambio y los señuelos
(«Total Card Purchases» del resumen de tarjeta de débito, «New Balance:» del cupón, la tabla de
intereses). Cuentas, nombres, comercios y montos son INVENTADOS."""
from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

MES = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
       "November", "December"]
EMPRESA = "FTS FULL TECHNOLOGY SYSTEMS LLC"


def m(v: Decimal, signo: bool = False, pesos: bool = False) -> str:
    s = f"{abs(v):,.2f}"
    if pesos:
        s = "$" + s
    if v < 0:
        return "-" + s
    return ("+" + s) if signo else s


class Hoja:
    """Escribe palabras en (x, top) como las mide pdfplumber: top = distancia desde arriba."""
    def __init__(self, cifrar: bool = False):
        self.buf = io.BytesIO()
        enc = None
        if cifrar:
            from reportlab.lib.pdfencrypt import StandardEncryption
            enc = StandardEncryption(userPassword="", ownerPassword="dueno-de-prueba", canPrint=1, strength=40)   # RC4, sin clave de apertura
        self.c = canvas.Canvas(self.buf, pagesize=letter, encrypt=enc)
        self.c.setFont("Helvetica", 7)
        self.alto = letter[1]

    def renglon(self, top: float, *palabras: tuple[float, str]):
        for x, t in palabras:
            self.c.drawString(x, self.alto - top - 6, t)

    def pagina(self):
        self.c.showPage()
        self.c.setFont("Helvetica", 7)

    def pdf(self) -> bytes:
        self.c.save()
        return self.buf.getvalue()


def _palabras(x: float, texto: str) -> list[tuple[float, str]]:
    from reportlab.pdfbase.pdfmetrics import stringWidth
    out, xx = [], x
    for w in texto.split(" "):
        out.append((xx, w))
        xx += stringWidth(w, "Helvetica", 7) + 3
    return out


# ── cheques ──
@dataclass
class MovChk:
    dia: tuple[int, int]
    texto: str
    monto: Decimal                       # positivo; el signo lo da la sección
    extra: list[str] = field(default_factory=list)


@dataclass
class Cheques:
    inicio: date
    fin: date
    saldo_inicial: Decimal
    secciones: dict[str, list[MovChk]]   # clave: título (DEPOSITS AND ADDITIONS, ATM & DEBIT CARD WITHDRAWALS, ELECTRONIC WITHDRAWALS, FEES)
    cuenta: str = "000000987650001"
    empresa: str = EMPRESA
    quitar_renglon: tuple[str, int] | None = None        # (título, índice) que se imprime en el resumen pero no en el detalle
    total_impreso_extra: dict[str, Decimal] = field(default_factory=dict)
    sin_bloque: str | None = None                         # sección del resumen que no se imprime
    partir_en_pagina: int = 8                             # renglones por página antes de seguir en la siguiente
    cifrar: bool = False
    saldo_diario: bool = True
    codigo_margen: tuple[str, int] | None = None          # (título, índice): código de control en el margen derecho, a la altura de ese renglón
    codigo_margen_solo: tuple[str, int] | None = None     # (título, índice): el código en su propia línea, justo debajo de ese renglón


SIGNO = {"DEPOSITS AND ADDITIONS": 1, "ATM & DEBIT CARD WITHDRAWALS": -1, "ELECTRONIC WITHDRAWALS": -1, "FEES": -1}
BLOQUE = {"DEPOSITS AND ADDITIONS": "depositsandadditions", "ATM & DEBIT CARD WITHDRAWALS": "atmdebitwithdrawal",
          "ELECTRONIC WITHDRAWALS": "electronicwithdrawal", "FEES": "feessection"}
ETIQUETA = {"DEPOSITS AND ADDITIONS": "Deposits and Additions", "ATM & DEBIT CARD WITHDRAWALS": "ATM & Debit Card Withdrawals",
            "ELECTRONIC WITHDRAWALS": "Electronic Withdrawals", "FEES": "Fees"}


def saldo_final_chk(e: Cheques) -> Decimal:
    return e.saldo_inicial + sum(SIGNO[t] * x.monto for t, xs in e.secciones.items() for x in xs)


def pdf_cheques(e: Cheques) -> bytes:
    h = Hoja(e.cifrar)
    periodo = f"{MES[e.inicio.month]} {e.inicio.day:02d}, {e.inicio.year} through {MES[e.fin.month]} {e.fin.day:02d}, {e.fin.year}"
    def encabezado():
        h.renglon(48, *_palabras(365, periodo))
        h.renglon(61, (362, "Account"), (393, "Number:"), (436, e.cuenta))
    encabezado()
    h.renglon(55, *_palabras(59, "JPMorgan Chase Bank, N.A."))
    h.renglon(142, *_palabras(55, e.empresa))
    h.renglon(270, (35, "*start*afteraddressmessagearea1"))
    h.renglon(283, *_palabras(35, "Please review the updated Total Fees disclosure on chase.com"))
    h.renglon(300, (35, "*end*afteraddressmessagearea1"))
    h.renglon(320, (34, "*start*summary"))
    h.renglon(330, *_palabras(40, "CHECKING SUMMARY Chase Platinum Business Checking"))
    h.renglon(350, (219, "INSTANCES"), (346, "AMOUNT"))
    h.renglon(360, (40, "Beginning"), (87, "Balance"), (326, m(e.saldo_inicial, pesos=True)))
    top, total_n = 373, 0
    for t, xs in e.secciones.items():
        s = SIGNO[t] * sum((x.monto for x in xs), Decimal("0"))
        h.renglon(top, *_palabras(40, ETIQUETA[t]), (254, str(len(xs))), (336, m(s)))
        total_n += len(xs)
        top += 13
    h.renglon(top, (40, "Ending"), (73, "Balance"), (249, str(total_n)), (326, m(saldo_final_chk(e), pesos=True)))
    h.renglon(top + 20, (34, "*end*summary"))
    h.renglon(764, (466, "Page"), (482, "1"))
    h.pagina()
    encabezado()
    top = 90
    for t, xs in e.secciones.items():
        if t == e.sin_bloque:
            continue
        b = BLOQUE[t]
        h.renglon(top, (30, f"*start*{b}")); top += 8
        h.renglon(top, *_palabras(34, t)); top += 20
        h.renglon(top, (36, "DATE"), (84, "DESCRIPTION"), (502, "AMOUNT")); top += 12
        impresos = 0
        for i, x in enumerate(xs):
            if e.quitar_renglon == (t, i):
                continue
            if impresos and impresos % e.partir_en_pagina == 0:
                h.renglon(top + 4, (30, f"*end*{b}"))
                h.renglon(764, (466, "Page"), (482, "2"))
                h.pagina(); encabezado(); top = 90
                h.renglon(top, (30, f"*start*{b}")); top += 12
                h.renglon(top, (36, "DATE"), (84, "DESCRIPTION"), (502, "AMOUNT")); top += 12
            margen = [(601, "10000000000000000001")] if e.codigo_margen == (t, i) else []
            h.renglon(top, (34, f"{x.dia[0]:02d}/{x.dia[1]:02d}"), *_palabras(84, x.texto), (492, m(x.monto, pesos=(i == 0))), *margen)
            top += 10
            for ex in x.extra:
                h.renglon(top, *_palabras(84, ex)); top += 10
            if e.codigo_margen_solo == (t, i):
                h.renglon(top, (601, "10000000000000000002")); top += 10
            top += 3
            impresos += 1
        tot = sum((x.monto for x in xs), Decimal("0")) + e.total_impreso_extra.get(t, Decimal("0"))
        h.renglon(top, *_palabras(34, "Total " + ETIQUETA[t]), (487, m(tot, pesos=True))); top += 12
        h.renglon(top, (29, f"*end*{b}")); top += 14
        if t == "ATM & DEBIT CARD WITHDRAWALS":
            # señuelo medido: el resumen de la tarjeta de débito repite totales que no son movimientos
            h.renglon(top, (30, "*start*atmanddebitcardsummary")); top += 10
            h.renglon(top, *_palabras(39, "ATM & DEBIT CARD SUMMARY")); top += 12
            h.renglon(top, *_palabras(135, "Total Card Purchases"), (491, m(tot, pesos=True))); top += 12
            h.renglon(top, (30, "*end*atmanddebitcardsummary")); top += 14
        if top > 640:
            h.renglon(764, (466, "Page"), (482, "3"))
            h.pagina(); encabezado(); top = 90
    if e.saldo_diario:
        h.renglon(top, (28, "*start*dailyendingbalance2")); top += 8
        h.renglon(top, *_palabras(35, "DAILY ENDING BALANCE")); top += 14
        h.renglon(top, (34, "DATE"), (140, "AMOUNT"), (217, "DATE"), (324, "AMOUNT")); top += 12
        saldo, dias = e.saldo_inicial, {}
        for t, xs in e.secciones.items():
            for x in xs:
                dias[x.dia] = dias.get(x.dia, Decimal("0")) + SIGNO[t] * x.monto
        orden = sorted(dias, key=lambda d: (0 if d[0] >= e.inicio.month and e.inicio.year != e.fin.year and d[0] > e.fin.month else 1, d))
        pares = []
        for d in orden:
            saldo += dias[d]
            pares.append((d, saldo))
        for i in range(0, len(pares), 2):
            ws = []
            for j, (d, s) in enumerate(pares[i:i + 2]):
                ws += [(31 + 183 * j, f"{d[0]:02d}/{d[1]:02d}"), (122 + 188 * j, m(s))]
            h.renglon(top, *ws); top += 16
        h.renglon(top, (28, "*end*dailyendingbalance2")); top += 14
    # señuelo medido: detalle de comisiones por servicio, sin fechas de movimiento
    h.renglon(top, (28, "*start*servicechargedetail2")); top += 8
    h.renglon(top, *_palabras(34, "SERVICE CHARGE DETAIL")); top += 12
    h.renglon(top, *_palabras(34, "Subtotal Other Service Charges (Will be assessed on 1/2/27)"), (502, "$15.00")); top += 12
    h.renglon(top, (28, "*end*servicechargedetail2"))
    h.renglon(764, (466, "Page"), (482, "9"))
    return h.pdf()


def cheques_base(inicio=date(2026, 3, 1), fin=date(2026, 3, 31), saldo=Decimal("10000.00"), **kw) -> Cheques:
    mm = fin.month
    secciones = {
        "DEPOSITS AND ADDITIONS": [
            MovChk((mm, 3), "Orig CO Name:Cliente Prueba Uno Orig ID:1112223334", Decimal("25000.00"),
                   ["Descr:Payments Sec:CCD Trace#:111111111111111", "Ind Name:Fts Full Technol Trn: 1234567890Tc"]),
            MovChk((mm, 9), "Card Purchase Return 03/08 Comercio Prueba Retorno Card 1111", Decimal("45.10")),
        ],
        "ATM & DEBIT CARD WITHDRAWALS": [
            MovChk((mm, 4), "Card Purchase 03/03 Comercio Prueba Uno Ciudad Card 1111", Decimal("120.00"),
                   ["Mx Nu Peso", "2,000.00 X 0.06000000 (Exchg Rte)"]),
            MovChk((mm, 10), "Card Purchase 03/09 Pago Comercio Prueba Dos Card 1111", Decimal("75.25")),
            MovChk((mm, 15), "Card Purchase 03/14 Ferreteria Prueba Card 1111", Decimal("310.40")),
        ],
        "ELECTRONIC WITHDRAWALS": [
            MovChk((mm, 12), "Payment To Chase Card Ending IN 4321", Decimal("1500.00")),
            MovChk((mm, 20), "Orig CO Name:Proveedor Prueba Orig ID:9998887776 Desc Date: CO Entry", Decimal("2200.00"),
                   ["Descr:Ach Pmt Sec:CCD Trace#:222222222222222"]),
        ],
        "FEES": [
            MovChk((mm, 31 if fin.day == 31 else fin.day), "Foreign Exch Rt ADJ Fee 03/03 Comercio Prueba Uno Card 1111", Decimal("3.60")),
        ],
    }
    return Cheques(inicio, fin, saldo, secciones, **kw)


# ── tarjeta ──
@dataclass
class MovTc:
    dia: tuple[int, int]
    texto: str
    monto: Decimal                         # con su signo: crédito negativo
    extra: list[str] = field(default_factory=list)


@dataclass
class Tarjeta:
    apertura: date
    cierre: date
    saldo_anterior: Decimal
    grupos: list[tuple[str, str, list[MovTc]]]   # (tarjetahabiente inventado, últimos 4, renglones)
    cuenta4: str = "4321"
    empresa: str = EMPRESA
    fees: Decimal = Decimal("0.00")              # parte de los cargos que el resumen pone en Fees Charged
    interes: Decimal = Decimal("0.00")
    quitar: tuple[int, int] | None = None
    cifrar: bool = False


def saldo_nuevo_tc(e: Tarjeta) -> Decimal:
    return e.saldo_anterior + sum((x.monto for _, _, xs in e.grupos for x in xs), Decimal("0"))


def _doble(t: str) -> str:
    return " ".join("".join(c * 2 for c in w) for w in t.split(" "))


def pdf_tarjeta(e: Tarjeta) -> bytes:
    h = Hoja(e.cifrar)
    todos = [x for _, _, xs in e.grupos for x in xs]
    cred = sum((x.monto for x in todos if x.monto < 0), Decimal("0"))
    carg = sum((x.monto for x in todos if x.monto > 0), Decimal("0"))
    compras = carg - e.fees - e.interes
    nuevo = saldo_nuevo_tc(e)
    h.renglon(55, (162, "New"), (180, "Balance"))
    h.renglon(79, (162, m(nuevo, pesos=True)))
    h.renglon(272, *_palabras(18, _doble("ACCOUNT SUMMARY")))
    h.renglon(276, (18, "Account"), (52, "Number:"), (89, "XXXX"), (112, "XXXX"), (136, "XXXX"), (159, e.cuenta4))
    filas = [("Previous Balance", m(e.saldo_anterior, pesos=True)), ("Payment, Credits", m(cred, pesos=True)),
             ("Purchases", m(compras, signo=True, pesos=True)), ("Cash Advances", "$0.00"), ("Balance Transfers", "$0.00"),
             ("Fees Charged", m(e.fees, signo=e.fees > 0, pesos=True)), ("Interest Charged", m(e.interes, signo=e.interes > 0, pesos=True)),
             ("New Balance", m(nuevo, pesos=True))]
    top = 290
    for et, v in filas:
        h.renglon(top, *_palabras(18, et), (220, v)); top += 12
    h.renglon(top, (18, "Opening/Closing"), (78, "Date"), (181, e.apertura.strftime("%m/%d/%y")), (213, "-"), (218, e.cierre.strftime("%m/%d/%y")))
    h.renglon(top + 12, (18, "Revolving"), (54, "Credit"), (77, "Amount"), (224, "$25,000"))
    # señuelos del cupón
    h.renglon(830, (270, "New"), (294, "Balance:"), (481, m(nuevo, pesos=True)))
    h.renglon(900, *_palabras(64, e.empresa))
    h.pagina()
    h.renglon(91, *_palabras(26, _doble("ACCOUNT ACTIVITY")))
    h.renglon(99, (37, "Date"), (55, "of"))
    h.renglon(109, (29, "Transaction"), (182, "Merchant"), (219, "Name"), (452, "$"), (458, "Amount"))
    top = 130
    for gi, (nombre, t4, xs) in enumerate(e.grupos):
        for i, x in enumerate(xs):
            if e.quitar == (gi, i):
                continue
            h.renglon(top, (27, f"{x.dia[0]:02d}/{x.dia[1]:02d}"), *_palabras(112, x.texto), (453, m(x.monto)))
            top += 10
            for ex in x.extra:
                h.renglon(top, *_palabras(115, ex)); top += 10
            top += 3
        sub = sum((x.monto for x in xs), Decimal("0"))
        h.renglon(top, *_palabras(125, nombre)); top += 9
        h.renglon(top, (125, "TRANSACTIONS"), (188, "THIS"), (208, "CYCLE"), (236, "(CARD"), (265, f"{t4})"),
                  (287, f"${abs(sub):.2f}" + ("-" if sub < 0 else "")))
        top += 10
        if gi == 0:
            h.renglon(top, (125, "INCLUDING"), (170, "PAYMENTS"), (215, "RECEIVED")); top += 10
        top += 12
    h.renglon(top, (222, "2026"), (244, "Totals"), (270, "Year-to-Date")); top += 12
    h.renglon(top, *_palabras(166, "Total fees charged in 2026"), (346, "$0.00")); top += 30
    h.renglon(top, *_palabras(26, _doble("INTEREST CHARGES"))); top += 20
    h.renglon(top, (26, "PURCHASES")); top += 12
    h.renglon(top, (34, "Purchases"), (194, "20.49%"), (225, "(d)"), (334, "-"), (339, "0"), (345, "-"))
    return h.pdf()


def tarjeta_base(apertura=date(2026, 5, 18), cierre=date(2026, 6, 17), saldo=Decimal("850.00"), **kw) -> Tarjeta:
    a, c = apertura.month, cierre.month
    grupos = [
        ("PERSONA UNO", "1111", [
            MovTc((a, 20), "Payment Thank You-Mobile", Decimal("-850.00")),
            MovTc((c, 2), "COMERCIO PRUEBA UNO CIUDAD TX", Decimal("64.30")),
        ]),
        ("PERSONA DOS", "2222", [
            MovTc((a, 25), "HOTEL PRUEBA Ciudad de Mex", Decimal("150.00"), ["05/24 MEXICAN PESO", "2,500.00 X 0.060000000 (EXCHG RATE)"]),
            MovTc((a, 25), "FOREIGN TRANSACTION FEE", Decimal("4.50")),
            MovTc((c, 5), "PAGO TIENDA PRUEBA", Decimal("19.99")),        # trae «pago» y es un cargo: el signo manda
            MovTc((c, 9), "DEVOLUCION COMERCIO PRUEBA", Decimal("-12.00")),
        ]),
    ]
    return Tarjeta(apertura, cierre, saldo, grupos, fees=Decimal("4.50"), **kw)
