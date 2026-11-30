"""Lector de estados de cuenta de Chase (FTS Full Technology Systems LLC, en USD) — fts-chats#23.

Es OTRA EMPRESA: nada de lo que lee este módulo entra a las tablas de Servicios FTS (estados,
movimientos) ni a Data Bancos ni al estado de resultados. Vive en bancos.chase_*.

Dos documentos, calibrados con /diag/estructura sobre los PDF reales (dígitos enmascarados) en seis
meses distintos. Todo lo de abajo es lo MEDIDO, no supuesto:

  Cheques («CHECKING SUMMARY»)
    · Encabezado de cada página: «<Mes> DD, AAAA through <Mes> DD, AAAA» y «Account Number: …».
    · El banco marca cada bloque con texto invisible «*start*<nombre>» … «*end*<nombre>». Un bloque
      que sigue en la página siguiente vuelve a abrir con el mismo nombre.
    · Resumen (bloque summary): Beginning Balance, una partida por sección con su número de
      movimientos (INSTANCES) y su monto con signo, y Ending Balance con el total de movimientos.
    · Cada sección de movimientos trae su título, el renglón «DATE DESCRIPTION AMOUNT», renglones
      con fecha MM/DD a la izquierda y el monto a la derecha (sin signo), descripciones de varios
      renglones (incluidos los de tipo de cambio «… X 9.99999999 (Exchg Rte)») y un «Total …».
    · DAILY ENDING BALANCE: saldo al cierre de cada día con movimientos.
    · Bloques que NO son movimientos: mensajes, resumen de tarjeta de débito (subtotales por
      tarjeta), resumen y detalle de comisiones por servicio («Will be assessed on …»).
  Tarjeta (estado general de la cuenta, «ACCOUNT SUMMARY»)
    · Página 1: Previous Balance, Payment/Credits, Purchases, Cash Advances, Balance Transfers,
      Fees Charged, Interest Charged, New Balance (con signo impreso) y Opening/Closing Date.
    · ACCOUNT ACTIVITY: renglones con fecha MM/DD y monto con signo (los créditos con «-»),
      agrupados por tarjetahabiente con su subtotal «TRANSACTIONS THIS CYCLE (CARD 9999) $X»
      («$X-» si es negativo). Termina en «Totals Year-to-Date» / INTEREST CHARGES.

Reglas:
  · El signo de cada movimiento sale de su SECCIÓN (cheques) o del signo IMPRESO (tarjeta), nunca
    de palabras de la descripción (lección del lector de Jeeves: «pago» clasificó mal un cargo).
  · El año sale del periodo: una fecha MM/DD posterior al cierre es del año anterior (cortes que
    cruzan de año).
  · V1, V2 y los subtotales tienen que cuadrar al centavo para que el estado quede «validado».
    Si algo no cuadra, el estado queda «no_cuadra» con el monto de la diferencia.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from .bbva import abrir_pdf, _lineas
from .util import sha256_bytes

PARSER_VERSION = "chase-1.0.1"
# Margen derecho de las páginas de cheques: ahí el banco imprime un código de control de 20
# dígitos (medido en x0 = 601, fuera de la tabla, cuyos montos terminan antes de x ≈ 530). En una
# página, ese código cayó a la altura de un movimiento y pasó a ser la «última palabra» del
# renglón, así que el lector se saltó el cargo (cheques 2025-08, 2025-11 y 2026-02, fts-chats#23).
# Lo que está a partir de este x no es contenido del estado: se descarta antes de leer.
MARGEN_DERECHO_X = 560
EMPRESA = "FTS Full Technology Systems LLC"
MONEDA = "USD"
CERO = Decimal("0.00")

RE_EMPRESA = re.compile(r"FTS\s+FULL\s+TECHNOLOGY\s+SYSTEMS\s+LLC", re.I)
RE_MONTO = re.compile(r"^[+-]?\$?[+-]?[\d,]*\.\d{2}-?$")
RE_FECHA = re.compile(r"^(\d{2})/(\d{2})$")
MESES_EN = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                         "september", "october", "november", "december"], 1)}
RE_PERIODO_CHK = re.compile(r"([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s+through\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})", re.I)
RE_PERIODO_TC = re.compile(r"Opening/Closing\s+Date\s+(\d{2})/(\d{2})/(\d{2})\s*-\s*(\d{2})/(\d{2})/(\d{2})", re.I)

# Bloques de cheques que no traen movimientos (medidos). Cualquier otro bloque que traiga el
# encabezado DATE … AMOUNT tiene que casar con una partida del resumen, o el estado no se valida.
NO_MOVIMIENTOS = {"summary", "afteraddressmessagearea", "postsummarymessage", "atmanddebitcardsummary",
                  "dailyendingbalance", "servicechargesummary", "servicechargesummarypart", "servicechargedetail",
                  "dreportraitdisclosuremessagearea"}

# Tarjeta: renglones del ACCOUNT SUMMARY (pág. 1), por su rótulo.
PARTIDAS_TC = [("previous_balance", r"Previous\s+Balance"), ("payments_credits", r"Payment,?\s*Credits"),
               ("purchases", r"Purchases"), ("cash_advances", r"Cash\s+Advances"),
               ("balance_transfers", r"Balance\s+Transfers"), ("fees", r"Fees\s+Charged"),
               ("interest", r"Interest\s+Charged"), ("new_balance", r"New\s+Balance")]
# Si algún día el detalle de la tarjeta trae títulos de sección, cada renglón toma la partida de su título.
TITULOS_TC = {r"PAYMENTS\s+AND\s+OTHER\s+CREDITS": "payments_credits", r"^PURCHASES?$": "purchases",
              r"CASH\s+ADVANCES?": "cash_advances", r"BALANCE\s+TRANSFERS?": "balance_transfers",
              r"FEES\s+CHARGED": "fees", r"INTEREST\s+CHARGED": "interest"}


class ErrorChase(Exception):
    def __init__(self, codigo: str, mensaje: str):
        super().__init__(mensaje)
        self.codigo, self.mensaje = codigo, mensaje


@dataclass
class MovChase:
    pagina: int
    renglon: int
    seccion: str                 # cheques: nombre del bloque; tarjeta: partida (o 'cargos'/'creditos')
    fecha: date
    descripcion: str
    monto: Decimal               # efecto en el saldo: cheques + entra / − sale; tarjeta + cargo / − crédito
    tarjeta: str | None = None   # tarjeta: últimos 4 del grupo del tarjetahabiente


@dataclass
class EstadoChase:
    producto: str                # 'cheques' | 'tarjeta'
    cuenta_mask: str             # '…' + últimos 4
    periodo_inicio: date
    periodo_fin: date
    saldo_inicial: Decimal
    saldo_final: Decimal
    empresa_ok: bool
    paginas: int
    resumen: dict = field(default_factory=dict)
    totales_seccion: dict = field(default_factory=dict)
    movimientos: list[MovChase] = field(default_factory=list)
    saldos_diarios: dict = field(default_factory=dict)
    subtotales_tarjeta: list = field(default_factory=list)
    secciones_vistas: list = field(default_factory=list)
    avisos: list = field(default_factory=list)
    parser_version: str = PARSER_VERSION

    @property
    def ciclo(self) -> str:
        return f"{self.periodo_fin.year:04d}-{self.periodo_fin.month:02d}"

    @property
    def tipo_detectado(self) -> str:
        return f"chase_{self.producto}"


# ── utilidades ──
def monto(t: str) -> Decimal:
    """'$1,234.56' · '-9,999.99' · '+$99.99' · '-$99.99' · '$9999.99-' (crédito con el signo al final)."""
    s = t.strip()
    neg = s.startswith("-") or s.endswith("-") or s.startswith("+-") or "$-" in s or s.startswith("-$")
    s = s.replace("$", "").replace(",", "").replace("+", "").replace("-", "")
    if not re.fullmatch(r"\d*\.\d{2}", s):
        raise ErrorChase("MONTO_ILEGIBLE", f"monto ilegible: {t!r}")
    d = Decimal(s)
    return -d if neg else d


def es_monto(t: str) -> bool:
    return bool(RE_MONTO.match(t.strip()))


def _texto(linea) -> str:
    return " ".join(w.texto for w in linea)


def _fecha_md(mm: str, dd: str, fin: date) -> date:
    """El año sale del periodo: una fecha posterior al cierre es del año anterior."""
    m, d = int(mm), int(dd)
    try:
        f = date(fin.year, m, d)
    except ValueError:
        raise ErrorChase("FECHA_INVALIDA", f"fecha {mm}/{dd} inválida")
    if f > fin:
        f = date(fin.year - 1, m, d)
    return f


def _sin_doble(w: str) -> str:
    """'AACCCCOOUUNNTT' → 'ACCOUNT'. Sólo si TODA la palabra viene con cada letra doble."""
    if len(w) >= 4 and len(w) % 2 == 0 and w[0::2] == w[1::2] and re.search(r"[A-Za-z]", w):
        return w[0::2]
    return w


def _norm(t: str) -> str:
    return re.sub(r"[^a-z]", "", t.lower())


def detectar(texto: str) -> str | None:
    """Por CONTENIDO, nunca por el nombre del archivo."""
    if not re.search(r"chase", texto, re.I):
        return None
    # \s* y no \s+: el texto corrido de pdfminer junta palabras cuando el espacio es chico
    if re.search(r"CHECKING\s*SUMMARY", texto) and re.search(r"Beginning\s*Balance", texto) and re.search(r"Ending\s*Balance", texto):
        return "cheques"
    if (re.search(r"Opening/Closing\s*Date", texto) and re.search(r"Previous\s*Balance", texto)
            and re.search(r"New\s*Balance", texto) and re.search(r"Payment,?\s*Credits", texto)):
        return "tarjeta"
    return None


def _ultimos4(texto: str, producto: str) -> str:
    if producto == "cheques":
        m = re.search(r"Account\s+Number:\s*(\d{6,20})", texto)
        if not m:
            raise ErrorChase("SIN_CUENTA", "no se encontró «Account Number» en el encabezado")
        return "…" + m.group(1)[-4:]
    m = re.search(r"Account\s+Number:\s*(?:X{4}\s+){3}(\d{4})", texto)
    if not m:
        raise ErrorChase("SIN_CUENTA", "no se encontró «Account Number: XXXX XXXX XXXX 9999»")
    return "…" + m.group(1)


def parsear(contenido: bytes) -> EstadoChase:
    with abrir_pdf(contenido) as pdf:
        paginas = [_lineas(p) for p in pdf.pages]
        npag = len(pdf.pages)
    if not paginas:
        raise ErrorChase("SIN_TEXTO", "el PDF no tiene páginas")
    texto1 = "\n".join(_texto(l) for l in paginas[0])
    producto = detectar("\n".join(_texto(l) for p in paginas[:3] for l in p))
    if producto is None:
        raise ErrorChase("NO_ES_CHASE", "no es un estado de cuenta de Chase reconocible")
    if producto == "cheques":
        paginas = [_sin_margen(p) for p in paginas]
        return _parsear_cheques(paginas, npag, texto1)
    return _parsear_tarjeta(paginas, npag, texto1)


def _sin_margen(lineas):
    """Quita las palabras del margen derecho; un renglón que sólo traía eso desaparece."""
    fuera = []
    for l in lineas:
        dentro = [w for w in l if w.x0 < MARGEN_DERECHO_X]
        if dentro:
            fuera.append(dentro)
    return fuera


# ── cheques ──
def _bloques(paginas):
    """Recorre los renglones y devuelve [(bloque, página, renglón)] para todo lo que está entre
    *start*X y *end*X. El nombre se normaliza (sin espacios ni el dígito final)."""
    actual = None
    for n, lineas in enumerate(paginas, 1):
        for l in lineas:
            t = "".join(w.texto for w in l)
            if t.startswith("*start*"):
                actual = re.sub(r"\d", "", t[len("*start*"):])   # 'postsummarymessage9', 'servicechargesummary9part9'…
                continue
            if t.startswith("*end*"):
                actual = None
                continue
            if actual:
                yield actual, n, l


def _parsear_cheques(paginas, npag, texto1) -> EstadoChase:
    m = RE_PERIODO_CHK.search(texto1)
    if not m:
        raise ErrorChase("SIN_PERIODO", "no se encontró «<mes> DD, AAAA through <mes> DD, AAAA»")
    try:
        ini = date(int(m.group(3)), MESES_EN[m.group(1).lower()], int(m.group(2)))
        fin = date(int(m.group(6)), MESES_EN[m.group(4).lower()], int(m.group(5)))
    except (KeyError, ValueError):
        raise ErrorChase("SIN_PERIODO", f"periodo ilegible: {m.group(0)!r}")
    mask = _ultimos4(texto1, "cheques")
    partidas: dict[str, dict] = {}
    saldo_ini = saldo_fin = None
    total_instancias = None
    por_bloque: dict[str, list] = {}
    for bloque, pag, l in _bloques(paginas):
        por_bloque.setdefault(bloque, []).append((pag, l))
    if "summary" not in por_bloque:
        raise ErrorChase("SIN_RESUMEN", "no se encontró el bloque CHECKING SUMMARY")
    for _, l in por_bloque["summary"]:
        if not l or not es_monto(l[-1].texto):
            continue
        etiqueta = " ".join(w.texto for w in l if w.x0 < 200)
        inst = [w for w in l[:-1] if 200 <= w.x0 < 300 and re.fullmatch(r"\d+", w.texto)]
        valor = monto(l[-1].texto)
        k = _norm(etiqueta)
        if k == "beginningbalance":
            saldo_ini = valor
        elif k == "endingbalance":
            saldo_fin = valor
            total_instancias = int(inst[0].texto) if inst else None
        elif k:
            partidas[k] = {"etiqueta": etiqueta, "n": int(inst[0].texto) if inst else None, "monto": valor}
    if saldo_ini is None or saldo_fin is None:
        raise ErrorChase("SIN_SALDOS", "el resumen no trae Beginning Balance y Ending Balance")
    est = EstadoChase("cheques", mask, ini, fin, saldo_ini, saldo_fin, bool(RE_EMPRESA.search(texto1)), npag,
                      resumen={"saldo_inicial": saldo_ini, "saldo_final": saldo_fin, "partidas": partidas,
                               "total_movimientos": total_instancias})
    renglon = 0
    for bloque, filas in por_bloque.items():
        est.secciones_vistas.append(bloque)
        if bloque == "dailyendingbalance":
            for _, l in filas:
                ws = list(l)
                for i in range(len(ws) - 1):
                    f = RE_FECHA.match(ws[i].texto)
                    if f and es_monto(ws[i + 1].texto):
                        est.saldos_diarios[_fecha_md(f.group(1), f.group(2), fin)] = monto(ws[i + 1].texto)
            continue
        if bloque in NO_MOVIMIENTOS:
            continue
        tiene_encabezado = any("DATE" in [w.texto for w in l] and "AMOUNT" in [w.texto for w in l] for _, l in filas)
        if not tiene_encabezado:
            continue
        # título: el primer renglón en mayúsculas sin fecha (DEPOSITS AND ADDITIONS, FEES…)
        titulo = next((_texto(l) for _, l in filas if _texto(l).isupper() and not RE_FECHA.match(l[0].texto)
                       and "DATE" not in _texto(l)), bloque)
        k = _norm(titulo)
        if k not in partidas:
            raise ErrorChase("SECCION_SIN_RESUMEN", f"la sección '{titulo}' no tiene partida en el resumen; no se puede validar")
        signo = -1 if partidas[k]["monto"] < 0 else 1
        actual = None
        for pag, l in filas:
            t = _texto(l)
            if re.match(r"Total\s", t) and es_monto(l[-1].texto):
                est.totales_seccion[k] = monto(l[-1].texto)
                actual = None
                continue
            if RE_FECHA.match(l[0].texto) and l[0].x0 < 60 and len(l) > 1 and es_monto(l[-1].texto) and l[-1].x0 >= 440:
                f = RE_FECHA.match(l[0].texto)
                renglon += 1
                actual = MovChase(pag, renglon, k, _fecha_md(f.group(1), f.group(2), fin),
                                  " ".join(w.texto for w in l[1:-1]), signo * abs(monto(l[-1].texto)))
                est.movimientos.append(actual)
            elif actual is not None and l[0].x0 >= 60 and not ("DATE" in t and "AMOUNT" in t):
                actual.descripcion = (actual.descripcion + " " + t).strip()
    return est


# ── tarjeta ──
def _parsear_tarjeta(paginas, npag, texto1) -> EstadoChase:
    m = RE_PERIODO_TC.search(texto1)
    if not m:
        raise ErrorChase("SIN_PERIODO", "no se encontró «Opening/Closing Date MM/DD/AA - MM/DD/AA»")
    try:
        ini = date(2000 + int(m.group(3)), int(m.group(1)), int(m.group(2)))
        fin = date(2000 + int(m.group(6)), int(m.group(4)), int(m.group(5)))
    except ValueError:
        raise ErrorChase("SIN_PERIODO", f"periodo ilegible: {m.group(0)!r}")
    mask = _ultimos4(texto1, "tarjeta")
    resumen: dict[str, Decimal] = {}
    for l in paginas[0]:
        if not l or not es_monto(l[-1].texto) or l[0].x0 > 60:
            continue
        etiqueta = " ".join(w.texto for w in l[:-1] if w.x0 < 200)
        for clave, patron in PARTIDAS_TC:
            if clave not in resumen and re.fullmatch(patron, etiqueta, re.I):
                resumen[clave] = monto(l[-1].texto)
    faltan = [c for c, _ in PARTIDAS_TC if c not in resumen]
    if faltan:
        raise ErrorChase("SIN_RESUMEN", f"el ACCOUNT SUMMARY no trae: {', '.join(faltan)}")
    est = EstadoChase("tarjeta", mask, ini, fin, resumen["previous_balance"], resumen["new_balance"],
                      bool(RE_EMPRESA.search(texto1)), npag, resumen=dict(resumen))
    en_detalle, renglon, actual, partida = False, 0, None, None
    for pag, lineas in enumerate(paginas, 1):
        for l in lineas:
            t = _texto(l)
            plano = " ".join(_sin_doble(w.texto) for w in l)   # los títulos en negrita salen con cada letra doble
            if re.search(r"ACCOUNT\s+ACTIVITY", plano):
                en_detalle = True
                continue
            if re.search(r"Totals\s+Year-to-Date|INTEREST\s+CHARGES", plano):
                en_detalle = False
                actual = None
                continue
            if not en_detalle:
                continue
            sub = re.search(r"TRANSACTIONS\s+THIS\s+CYCLE\s+\(CARD\s+(\d{4})\)\s+(\S+)", t)
            if sub:
                est.subtotales_tarjeta.append({"tarjeta": sub.group(1), "monto": monto(sub.group(2)), "despues_de": renglon})
                actual = None
                continue
            for patron, clave in TITULOS_TC.items():
                if re.search(patron, t.strip()) and not RE_FECHA.match(l[0].texto):
                    partida = clave
            if RE_FECHA.match(l[0].texto) and l[0].x0 < 60 and len(l) > 1 and es_monto(l[-1].texto) and l[-1].x0 >= 430:
                f = RE_FECHA.match(l[0].texto)
                valor = monto(l[-1].texto)
                renglon += 1
                actual = MovChase(pag, renglon, partida or ("creditos" if valor < 0 else "cargos"),
                                  _fecha_md(f.group(1), f.group(2), fin), " ".join(w.texto for w in l[1:-1]), valor)
                est.movimientos.append(actual)
            elif actual is not None and l[0].x0 >= 100 and (re.search(r"EXCHG\s+RATE", t, re.I) or RE_FECHA.match(l[0].texto)):
                # sólo los renglones de tipo de cambio («99/99 MEXICAN PESO», «… X 9.999 (EXCHG RATE)») son del
                # movimiento de arriba; el nombre del tarjetahabiente y «INCLUDING PAYMENTS RECEIVED» no
                actual.descripcion = (actual.descripcion + " " + t).strip()
    _asignar_tarjetas(est)
    return est


def _asignar_tarjetas(est: EstadoChase) -> None:
    """Cada subtotal «TRANSACTIONS THIS CYCLE (CARD 9999)» cubre un grupo de renglones. Si el subtotal
    va antes o después de su grupo no se supone: se prueban las dos y se queda la que cuadra al
    centavo en TODOS los grupos. Si ninguna cuadra, se anota y V2 lo reporta."""
    subs = est.subtotales_tarjeta
    if not subs:
        return
    cortes = [s["despues_de"] for s in subs]
    movs = est.movimientos
    # después: el subtotal cierra los renglones que le preceden
    despues = []
    previo = 0
    for c in cortes:
        despues.append([x for x in movs if previo < x.renglon <= c])
        previo = c
    sobran_despues = [x for x in movs if x.renglon > previo]
    # antes: el subtotal abre los renglones que le siguen
    antes = []
    for i, c in enumerate(cortes):
        hasta = cortes[i + 1] if i + 1 < len(cortes) else 10 ** 9
        antes.append([x for x in movs if c < x.renglon <= hasta])
    sobran_antes = [x for x in movs if x.renglon <= cortes[0]]
    def cuadra(grupos, sobran):
        return not sobran and all(sum((x.monto for x in g), CERO) == s["monto"] for g, s in zip(grupos, subs))
    for modo, grupos, sobran in (("despues", despues, sobran_despues), ("antes", antes, sobran_antes)):
        if cuadra(grupos, sobran):
            for g, s in zip(grupos, subs):
                for x in g:
                    x.tarjeta = s["tarjeta"]
            est.resumen["subtotales_modo"] = modo
            return
    est.resumen["subtotales_modo"] = None


# ── validaciones ──
def _d(x: Decimal) -> str:
    return f"{x:,.2f}"


def validar(est: EstadoChase) -> tuple[bool, dict]:
    """V1 (saldo inicial + movimientos = saldo final) y V2 (cada partida = suma de sus renglones,
    número de movimientos igual al del resumen, saldos diarios, subtotales por tarjeta).
    Devuelve (ok, detalle). El detalle explica de dónde sale cada número."""
    det: dict = {"producto": est.producto, "pruebas": []}
    def prueba(nombre, esperado, calculado, explicacion):
        ok = esperado == calculado
        det["pruebas"].append({"prueba": nombre, "ok": ok, "esperado": str(esperado), "calculado": str(calculado),
                               "diferencia": str(calculado - esperado) if isinstance(esperado, Decimal) else None,
                               "explicacion": explicacion})
        return ok
    ok = True
    suma_movs = sum((x.monto for x in est.movimientos), CERO)
    if est.producto == "cheques":
        partidas = est.resumen["partidas"]
        suma_resumen = sum((p["monto"] for p in partidas.values()), CERO)
        ok &= prueba("V1 resumen", est.saldo_final, est.saldo_inicial + suma_resumen,
                     "Beginning Balance + suma de las partidas del resumen = Ending Balance")
        ok &= prueba("V1 movimientos", est.saldo_final, est.saldo_inicial + suma_movs,
                     "Beginning Balance + suma de todos los renglones leídos (con el signo de su sección) = Ending Balance")
        for k, p in partidas.items():
            renglones = [x for x in est.movimientos if x.seccion == k]
            s = sum((x.monto for x in renglones), CERO)
            ok &= prueba(f"V2 {p['etiqueta']} · monto", p["monto"], s,
                         f"partida del resumen = suma de los {len(renglones)} renglones de la sección")
            if p["n"] is not None:
                ok &= prueba(f"V2 {p['etiqueta']} · número", p["n"], len(renglones),
                             "INSTANCES del resumen = renglones leídos en la sección")
            if k in est.totales_seccion:
                ok &= prueba(f"V2 {p['etiqueta']} · total impreso", abs(est.totales_seccion[k]), abs(s),
                             "«Total …» impreso al final de la sección = suma de sus renglones")
            elif renglones:
                ok &= prueba(f"V2 {p['etiqueta']} · total impreso", "presente", "ausente",
                             "la sección tiene renglones y no se encontró su «Total …»")
        if est.resumen.get("total_movimientos") is not None:
            ok &= prueba("V2 número total", est.resumen["total_movimientos"], len(est.movimientos),
                         "INSTANCES de Ending Balance = total de renglones leídos")
        if est.saldos_diarios:
            saldo, malos = est.saldo_inicial, []
            por_dia: dict[date, Decimal] = {}
            for x in est.movimientos:
                por_dia[x.fecha] = por_dia.get(x.fecha, CERO) + x.monto
            for d in sorted(set(por_dia) | set(est.saldos_diarios)):
                saldo += por_dia.get(d, CERO)
                if d in est.saldos_diarios and est.saldos_diarios[d] != saldo:
                    malos.append({"fecha": str(d), "impreso": str(est.saldos_diarios[d]), "calculado": str(saldo)})
            ok &= prueba("V2 saldo diario", 0, len(malos),
                         f"saldo de cada día = saldo inicial + movimientos hasta ese día ({len(est.saldos_diarios)} días impresos)")
            if malos:
                det["saldos_diarios_que_no_cuadran"] = malos[:10]
    else:
        r = est.resumen
        partidas = ["payments_credits", "purchases", "cash_advances", "balance_transfers", "fees", "interest"]
        ok &= prueba("V1 resumen", r["new_balance"], r["previous_balance"] + sum((r[k] for k in partidas), CERO),
                     "Previous Balance + Payment/Credits + Purchases + Cash Advances + Balance Transfers + Fees + Interest = New Balance")
        ok &= prueba("V1 movimientos", est.saldo_final, est.saldo_inicial + suma_movs,
                     "Previous Balance + suma de todos los renglones del detalle (con su signo impreso) = New Balance")
        con_titulo = any(x.seccion not in ("cargos", "creditos") for x in est.movimientos)
        if con_titulo:
            for k in partidas:
                s = sum((x.monto for x in est.movimientos if x.seccion == k), CERO)
                ok &= prueba(f"V2 {k}", r[k], s, "partida del resumen = suma de los renglones bajo su título")
        else:
            cred = sum((x.monto for x in est.movimientos if x.monto < 0), CERO)
            carg = sum((x.monto for x in est.movimientos if x.monto > 0), CERO)
            ok &= prueba("V2 créditos", r["payments_credits"], cred,
                         "Payment/Credits del resumen = suma de los renglones con signo «-»")
            ok &= prueba("V2 cargos", sum((r[k] for k in partidas[1:]), CERO), carg,
                         "Purchases + Cash Advances + Balance Transfers + Fees + Interest = suma de los renglones positivos")
        if est.subtotales_tarjeta:
            modo = r.get("subtotales_modo")
            ok &= prueba("V2 subtotales por tarjeta", "cuadran", "cuadran" if modo else "no cuadran",
                         f"{len(est.subtotales_tarjeta)} subtotales «TRANSACTIONS THIS CYCLE (CARD …)» contra sus renglones"
                         + (f" (el subtotal va {modo} de su grupo)" if modo else ""))
            sub_total = sum((s["monto"] for s in est.subtotales_tarjeta), CERO)
            ok &= prueba("V2 suma de subtotales", suma_movs, sub_total, "suma de los subtotales por tarjeta = suma de todos los renglones")
    if not est.movimientos and est.saldo_inicial != est.saldo_final:
        ok = False
    det["ok"] = bool(ok)
    malas = [p for p in det["pruebas"] if not p["ok"]]
    det["texto"] = None if ok else "; ".join(
        f"{p['prueba']}: esperado {p['esperado']}, leído {p['calculado']}" + (f" (diferencia {p['diferencia']})" if p["diferencia"] else "")
        for p in malas)
    return bool(ok), det


def huella(est: EstadoChase) -> str:
    base = "|".join(f"{x.fecha}|{x.seccion}|{x.monto}|{x.tarjeta or ''}" for x in est.movimientos)
    return sha256_bytes(f"{est.producto}|{est.cuenta_mask}|{est.ciclo}|{est.saldo_inicial}|{est.saldo_final}|{base}".encode())


def etiqueta(est_o_producto) -> str:
    p = est_o_producto if isinstance(est_o_producto, str) else est_o_producto.producto
    return "Cheques-USD" if p == "cheques" else "Tarjeta-USD"


def nombre_pdf(est: EstadoChase) -> str:
    return f"Chase_{etiqueta(est)}_FTS-LLC_{est.cuenta_mask.strip('…')}_{est.ciclo}.pdf"


RAIZ_LLC = "01 Estados de cuenta originales - FTS Full Technology Systems LLC"


def carpeta(est: EstadoChase) -> str:
    nombre = "Chase Cheques USD" if est.producto == "cheques" else "Chase Tarjeta USD (estado general)"
    return f"{RAIZ_LLC}/{nombre} {est.cuenta_mask}/{est.ciclo[:4]}"


# ── diagnóstico sin escritura (GET /diag/chase) ──
def resumen_diag(est: EstadoChase, ok: bool, det: dict) -> dict:
    """Lo que hace falta para decidir sin ver datos: sumas y conteos por sección y la validación partida
    por partida. Sin descripciones, sin comercios y sin nombres; las tarjetas sólo por sus últimos 4."""
    por_seccion: dict[str, dict] = {}
    for x in est.movimientos:
        d = por_seccion.setdefault(x.seccion, {"n": 0, "suma": CERO})
        d["n"] += 1
        d["suma"] += x.monto
    out = {"ok": True, "parser_version": est.parser_version, "producto": est.producto, "cuenta": est.cuenta_mask,
           "empresa": EMPRESA if est.empresa_ok else "OTRA", "ciclo": est.ciclo,
           "periodo": [str(est.periodo_inicio), str(est.periodo_fin)], "paginas": est.paginas,
           "saldo_inicial": str(est.saldo_inicial), "saldo_final": str(est.saldo_final),
           "movimientos": len(est.movimientos), "por_seccion": {k: {"n": v["n"], "suma": str(v["suma"])} for k, v in por_seccion.items()},
           "bloques_vistos": est.secciones_vistas, "validado_si_se_reprocesa": ok, "pruebas": det["pruebas"],
           "texto": det.get("texto")}
    if est.producto == "cheques":
        out["resumen"] = {k: {"etiqueta": p["etiqueta"], "n": p["n"], "monto": str(p["monto"])} for k, p in est.resumen["partidas"].items()}
        out["total_movimientos_resumen"] = est.resumen.get("total_movimientos")
        out["dias_con_saldo_impreso"] = len(est.saldos_diarios)
    else:
        out["resumen"] = {k: str(v) for k, v in est.resumen.items() if isinstance(v, Decimal)}
        out["subtotales"] = [{"tarjeta": s["tarjeta"], "monto": str(s["monto"]),
                              "renglones": sum(1 for x in est.movimientos if x.tarjeta == s["tarjeta"])} for s in est.subtotales_tarjeta]
        out["subtotales_modo"] = est.resumen.get("subtotales_modo")
    return out


def cadena(estados: list[EstadoChase]) -> list[dict]:
    """V3: por cuenta, cada estado contra el anterior. El primero queda 'sin_anterior'."""
    out = []
    grupos: dict[tuple, list] = {}
    for e in estados:
        grupos.setdefault((e.producto, e.cuenta_mask), []).append(e)
    for (prod, mask), xs in sorted(grupos.items()):
        xs.sort(key=lambda e: e.ciclo)
        prev = None
        for e in xs:
            if prev is None:
                r, dif = "sin_anterior", None
            elif prev.ciclo == e.ciclo:
                r, dif = "duplicado", None
            elif _siguiente(prev.ciclo) != e.ciclo:
                r, dif = "hueco", None
            else:
                dif = e.saldo_inicial - prev.saldo_final
                r = "ok" if dif == 0 else "descuadre"
            out.append({"producto": prod, "cuenta": mask, "ciclo": e.ciclo, "saldo_inicial": str(e.saldo_inicial),
                        "saldo_final": str(e.saldo_final), "anterior": prev.ciclo if prev else None, "v3": r,
                        "diferencia": str(dif) if dif is not None else None})
            prev = e
    return out


def _siguiente(ciclo: str) -> str:
    a, m = int(ciclo[:4]), int(ciclo[5:])
    return f"{a + (m == 12):04d}-{(m % 12) + 1:02d}"


def cruce_pagos(estados: list[EstadoChase], dias: int = 5) -> dict:
    """Cada crédito de la tarjeta contra un retiro de cheques del MISMO monto en ±dias. Verificación: no
    bloquea nada. Un crédito sin par puede ser la devolución de un comercio; un par encontrado es el pago
    de la tarjeta, que es traspaso entre cuentas (ni gasto ni ingreso)."""
    retiros = [x for e in estados if e.producto == "cheques" for x in e.movimientos if x.monto < 0]
    libres = list(retiros)
    con_par, sin_par = [], []
    for e in sorted((e for e in estados if e.producto == "tarjeta"), key=lambda e: e.ciclo):
        for x in e.movimientos:
            if x.monto >= 0:
                continue
            cands = [r for r in libres if r.monto == x.monto and abs((r.fecha - x.fecha).days) <= dias]
            if cands:
                r = min(cands, key=lambda r: abs((r.fecha - x.fecha).days))
                libres.remove(r)
                con_par.append({"ciclo_tarjeta": e.ciclo, "fecha_tarjeta": str(x.fecha), "monto": str(-x.monto),
                                "fecha_cheques": str(r.fecha), "seccion_cheques": r.seccion})
            else:
                sin_par.append({"ciclo_tarjeta": e.ciclo, "fecha_tarjeta": str(x.fecha), "monto": str(-x.monto)})
    return {"creditos_con_retiro_en_cheques": len(con_par), "creditos_sin_par": len(sin_par),
            "monto_con_par": str(sum((Decimal(c["monto"]) for c in con_par), CERO)), "con_par": con_par, "sin_par": sin_par}
