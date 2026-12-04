#!/usr/bin/env python3
"""Une las listas de Coupa, Ariba y plantas, aplica el cruce de Odoo (leido 4-dic-2026)
y escribe el CSV final + el prototipo HTML. Uso: build.py <scratch> <out_csv> <out_html>"""
import csv, json, sys, html
S, OUT_CSV, OUT_HTML = sys.argv[1], sys.argv[2], sys.argv[3]

def rd(p):
    return list(csv.DictReader(open(f'{S}/{p}', encoding='utf-8')))

coupa = {r['subdominio']: r for r in rd('coupa_candidates.csv')}
ariba = {r['empresa']: r for r in rd('ariba_candidates.csv')}
plantas = {r['empresa']: r for r in rd('plantas.csv')}

# empresa canonica -> (ariba_key, coupa_sub, coupa_confirmado_override)
M = [
 ('Xignux', None, 'xignux'), ('Grupo Herdez', 'Grupo Herdez', 'grupoherdez'),
 ('GCC Cementos', None, 'gcc'), ('Xylem', None, 'xylem'), ('Cooper Standard', None, 'cooperstandard'),
 ('Commercial Metals (CMC)', None, 'cmc'), ('Owens Corning', 'Owens Corning', 'owenscorning'),
 ('Sherwin-Williams', None, 'sherwin'), ('Kimberly-Clark', 'Kimberly-Clark (corporativo)', 'kimberlyclark'),
 ('Jabil', None, 'jabil'), ('Molex', None, 'molex'), ('Magna', None, 'magna'), ('Lear', None, 'lear'),
 ('Benteler', None, 'benteler'), ('Grupo Bafar', None, 'grupobafar'), ('AkzoNobel', None, 'akzonobel'),
 ('Yazaki', None, 'yazaki'), ('CRH', None, 'crh'), ('Procter & Gamble', 'Procter & Gamble', 'pg'),
 ('Toyota', 'Toyota (TCNA / Indirect Procurement NA)', None),
 ('Southern Copper', 'Southern Copper (Grupo México)', None), ('Barry Callebaut', 'Barry Callebaut', None),
 ('Arca Continental', 'Arca Continental', None), ('Coca-Cola FEMSA', 'Coca-Cola FEMSA', None),
 ('Tetra Pak México', 'Tetra Pak México', None), ('Constellation Brands', 'Constellation Brands', 'constellation'),
 ('Suntory Global Spirits', 'Suntory Global Spirits (México)', None), ('Nemak', 'Nemak (ALFA)', None),
 ('Mabe', 'Mabe', None), ('PepsiCo', 'PepsiCo', None), ('Grupo Lala', 'Grupo Lala', 'lala'),
 ('GRUMA / Mission Foods', 'GRUMA', None), ('Dow', 'Dow', None), ('LyondellBasell', 'LyondellBasell', None),
 ('ABB', 'ABB', None), ('Carrier', 'Carrier', None), ("Campbell's", "Campbell's", None),
 ('3M', '3M', 'mmm'), ('Essity', 'Essity', None), ('Cargill', 'Cargill', 'cargill'),
 ('MAHLE', 'MAHLE', 'mahle'), ('Webasto', 'Webasto', None), ('Nouryon', 'Nouryon', None),
 ('SI Group', 'SI Group', None), ('W. R. Grace', 'W. R. Grace', None), ('FMC', 'FMC', None),
 ('SABIC', 'SABIC', None), ('Iberdrola México', 'Iberdrola México', None),
 ('Honeywell', 'Honeywell', None), ('Heidelberg Materials', 'Heidelberg Materials', None),
 ('Alcoa', 'Alcoa', 'alcoa'),
 ('CEMEX', None, 'cemex'), ('Metalsa', None, 'metalsa'), ('GIS (Grupo Industrial Saltillo)', None, 'gis'),
 ('Grupo IUSA', None, 'iusa'), ('Rotoplas', None, 'rotoplas'), ('Bachoco', None, 'bachoco'),
 ('AB InBev / Grupo Modelo', None, 'abinbev'), ('Heineken México', None, 'heineken'),
 ('Braskem Idesa', None, 'braskem'), ('Daikin', None, 'daikin'), ('Bridgestone', None, 'bridgestone'),
 ('John Deere', None, 'johndeere'), ('Schaeffler', None, 'schaeffler'), ('BorgWarner', None, 'borgwarner'),
 ('Emerson', None, 'emerson'), ('Ball Corporation', None, 'ball'), ('Holcim', None, 'holcim'),
 ('Novelis', None, 'novelis'), ('Envases Universales', None, 'envases'), ('Alpura', None, 'alpura'),
 ('Grupo Bimbo', None, 'grupobimbo'),
]
# nombre en plantas.csv cuando difiere
PL = {'Kimberly-Clark': 'Kimberly-Clark', 'Toyota': 'Toyota', 'Suntory Global Spirits': 'Suntory Global Spirits',
      'Commercial Metals (CMC)': 'Commercial Metals (CMC)', 'GRUMA / Mission Foods': 'GRUMA / Mission Foods'}

# Cruce Odoo (solo lectura, 4-dic-2026). estatus, detalle
ODOO = {
 'Xignux': ('cliente_actual', 'Magnekon (res.partner 895) facturado 2025-2026; Qualtia (2393) y Viakon (1478) con cotización enviada; lead Viakable'),
 'GRUMA / Mission Foods': ('cliente_actual', 'GRUMA Corp dba Mission Foods (2049) y Mission Foods (1630) facturados 2026'),
 'PepsiCo': ('cotizado_2026', 'PepsiCo de México (2381) con 6 cotizaciones 2026 en borrador; leads Gamesa y Sabritas'),
 'Bridgestone': ('cotizado_2026', 'Bridgestone México (880): cotizaciones 2026 y órdenes confirmadas históricas'),
 'ABB': ('cotizado_2026', 'ABB Mexico (1406): cotizaciones enviadas, 1 creada en 2026'),
 'Arca Continental': ('prospecto_existente', 'Arca Continental (784): 1 orden confirmada histórica y borradores; sin factura en Odoo'),
 'Carrier': ('prospecto_existente', 'Carrier Enterprise Mexico (343) es el distribuidor HVAC, no la manufacturera; 1 orden confirmada histórica'),
 'Heineken México': ('prospecto_existente', 'HEINEKEN Mexico (495): 14 cotizaciones en borrador; lead abierto'),
 'Constellation Brands': ('prospecto_existente', 'Lead Constellation Brands México (partner 2465)'),
 'Grupo Lala': ('prospecto_existente', 'Lead Grupo Lala (partner 2469)'),
 'AB InBev / Grupo Modelo': ('prospecto_existente', 'Lead Grupo Modelo (partner 2466)'),
 'Metalsa': ('prospecto_existente', 'Lead Metalsa (partner 2399)'),
 'John Deere': ('prospecto_existente', 'John Deere (787): 1 cotización en borrador'),
 'Grupo Bimbo': ('prospecto_existente', 'Partners Bimbo (726) y Grupo Bimbo (1206), sin órdenes'),
 'Ball Corporation': ('prospecto_existente', 'Partner "RTOS BALL SAN LUIS" (770) con customer_rank 2: revisar si es Ball'),
 'CEMEX': ('nuevo', 'Solo existe "CEMEX PRUEBA" (2416), registro de prueba'),
 'Emerson': ('nuevo', 'Emerson Process Management (2121) es PROVEEDOR de FTS, no cliente'),
 'Owens Corning': ('nuevo', 'Ojo: "Owens Ilinois" (535) es otra empresa (vidrio)'),
 'Toyota': ('nuevo', '"Toyota Lindavista" (1255) es agencia, proveedor de FTS'),
}

PUESTOS_MX = 'Gerente de Compras Indirectas / CAPEX; Project Manager CAPEX; Gerente de Ingeniería de Proyectos; Gerente de Mantenimiento de planta'
PUESTOS_US = 'Indirect/CAPEX Procurement Manager; CAPEX Project Manager; Plant/Project Engineering Manager; Plant Maintenance Manager'

def nivel(acc, conf):
    if acc == 'eventos_publicos': return 'A'
    if acc == 'registro_abierto': return 'B'
    return 'C'

rows = []
for emp, ak, cs in M:
    a = ariba.get(ak) if ak else None
    c = coupa.get(cs) if cs else None
    if ak and not a: raise SystemExit(f'falta ariba {ak}')
    if cs and not c: raise SystemExit(f'falta coupa {cs}')
    plats, urls, acc, det, evid, ind = [], [], [], [], [], ''
    confirmado = 'si'
    if a:
        plats.append(a['plataforma']); urls.append(a['url_registro_o_publicacion']); acc.append(a['tipo_acceso'])
        det.append(a['detalle_acceso']); evid.append(a['evidencia_url']); ind = a['industria']
    if c:
        cconf = c['confirmado']
        if a and a['plataforma'] == 'Coupa': cconf = 'si'
        lab = 'Coupa' if cconf == 'si' else 'Coupa (portal existe, sin confirmar)'
        if 'Coupa' not in plats: plats.append(lab)
        urls.append(c['url_portal']); acc.append(c['acceso_publico'])
        det.append(c['detalle_acceso']);
        if c['evidencia_url']: evid.append(c['evidencia_url'])
        ind = ind or c['industria']
        if not a and cconf != 'si': confirmado = 'sin confirmar'
    acceso = 'registro_abierto' if 'registro_abierto' in acc else ('eventos_publicos' if 'eventos_publicos' in acc else ('solo_invitacion' if 'solo_invitacion' in acc else 'desconocido'))
    p = plantas.get(PL.get(emp, emp)) or plantas.get(emp)
    pmx = p['plantas_mx'] if p else ''
    pus = p['plantas_us'] if p else ''
    reg = p['region_prioritaria'] if p else 'no'
    fpl = p['fuente_plantas_url'] if p else ''
    est, odet = ODOO.get(emp, ('nuevo', 'Sin partner ni lead encontrado por nombre'))
    nv = nivel(acceso, confirmado)
    pais = ', '.join(x for x, v in (('MX', pmx), ('US', pus)) if v) or 'sin dato'
    if est == 'cliente_actual':
        acc_txt = 'Pedir al contacto actual que nos presente con Compras de las otras plantas y que extiendan el alta en el portal'
    elif nv == 'B':
        acc_txt = 'Hacer el autorregistro con la liga pública y luego pedir a Compras CAPEX que active nuestras categorías'
    elif confirmado == 'sin confirmar':
        acc_txt = 'Confirmar con Compras que el portal es suyo y pedir invitación como proveedor de servicios industriales'
    elif est in ('cotizado_2026', 'prospecto_existente'):
        acc_txt = 'Retomar la relación existente y pedir la invitación al portal o a sus eventos'
    else:
        acc_txt = 'Contactar a Compras CAPEX de la planta prioritaria y pedir invitación al portal o a sus eventos'
    prio = (3 if reg == 'si' else 0) + {'A': 3, 'B': 2, 'C': 0}[nv] + (1 if confirmado == 'si' else 0) + \
           {'cliente_actual': 2, 'cotizado_2026': 2, 'prospecto_existente': 1, 'nuevo': 1}[est]
    rows.append({
        'empresa': emp, 'plataforma': ' + '.join(plats), 'plataforma_confirmada': confirmado,
        'url_portal_o_publicacion': ' | '.join(dict.fromkeys(u for u in urls if u)),
        'tipo_acceso': acceso, 'detalle_acceso': ' / '.join(d for d in det if d),
        'plantas_mx': pmx, 'plantas_us': pus, 'pais': pais, 'region_prioritaria': reg,
        'industria': ind, 'estatus_odoo': est, 'detalle_odoo': odet, 'nivel_intencion': nv,
        'prioridad': prio, 'siguiente_accion_rissia': acc_txt,
        'puestos_a_buscar': PUESTOS_US if (pus and not pmx) else PUESTOS_MX,
        'fuente_plataforma': ' | '.join(dict.fromkeys(evid)), 'fuente_plantas': fpl,
        'fuente_odoo': 'Odoo FTS solo lectura 2026-12-04: res.partner, sale.order, account.move, crm.lead',
    })
rows.sort(key=lambda r: (-r['prioridad'], r['empresa']))
cols = list(rows[0].keys())
with open(OUT_CSV, 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=cols); w.writeheader(); w.writerows(rows)
tpl = open(f'{S}/build/plantilla.html', encoding='utf-8').read()
data = json.dumps(rows, ensure_ascii=False).replace('</', '<\\/')
open(OUT_HTML, 'w', encoding='utf-8').write(tpl.replace('/*DATOS*/[]', data))
print(len(rows), 'filas')
from collections import Counter
print(Counter(r['nivel_intencion'] for r in rows), Counter(r['estatus_odoo'] for r in rows), Counter(r['region_prioritaria'] for r in rows), Counter(r['plataforma_confirmada'] for r in rows))
