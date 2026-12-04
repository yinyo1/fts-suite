# Radar · prospectos vía portales de compras (Coupa / SAP Ariba)

Investigación del 4-dic-2026. Solo información pública y Odoo de solo lectura: sin cuentas, sin login, sin formularios.
El reporte completo y las decisiones van en el issue «Radar: prospectos vía portales Coupa y Ariba (MX/US)».

## Archivos

| Archivo | Qué es |
|---|---|
| `prospectos-coupa-ariba.csv` | Lista final: 72 empresas, una fila por empresa, con fuente de cada dato |
| `unspsc-fts.csv` | Códigos UNSPSC propuestos para el perfil de FTS en Ariba, con título oficial y fuente |
| `fuentes/coupahost-subdominios.txt` | 725 nombres `*.coupahost.com` reunidos de CT y DNS pasivo (crudo) |
| `fuentes/coupa-candidatos.csv` | 85 portales Coupa de manufactureras, con sondeo de acceso público |
| `fuentes/ariba-candidatos.csv` | 37 empresas que publican que usan Ariba (o Coupa), con evidencia |
| `fuentes/plantas.csv` | Plantas en regiones objetivo por empresa, con fuente |
| `generador/` | Script que une las fuentes, aplica el cruce de Odoo y genera el CSV y el prototipo |
| `../../../marketing/prototipos/portales-compras/index.html` | Prototipo autocontenido con filtros |

Para regenerar: copiar `fuentes/*.csv` a una carpeta con los nombres `coupa_candidates.csv`, `ariba_candidates.csv`, `plantas.csv`, poner `generador/` como `build/` y correr `python3 build/build.py <carpeta> salida.csv salida.html`.

## Columnas del CSV final

`empresa, plataforma, plataforma_confirmada, url_portal_o_publicacion, tipo_acceso, detalle_acceso, plantas_mx, plantas_us, pais, region_prioritaria, industria, estatus_odoo, detalle_odoo, nivel_intencion, prioridad, siguiente_accion_rissia, puestos_a_buscar, fuente_plataforma, fuente_plantas, fuente_odoo`

- `nivel_intencion`: A = evento público vigente en nuestra categoría · B = registro abierto de proveedores · C = solo por invitación.
- `plataforma_confirmada = sin confirmar`: el portal `<empresa>.coupahost.com` existe en DNS, pero ninguna fuente pública lo liga a la empresa.
- `estatus_odoo`: `cliente_actual` · `cotizado_2026` · `prospecto_existente` · `nuevo`.
- `prioridad`: región prioritaria +3, nivel A +3 / B +2, plataforma confirmada +1, y Odoo (cliente o cotizado +2, prospecto o nuevo +1). Sirve para ordenar, no es un puntaje del radar.

## Propuesta de integración al radar (no construida)

1. **Fuente nueva `portal_compras`.**
   - Agregar una clave en `FUERZA_DE_FUENTE` y en `TIPO_POR_OMISION_DE_FUENTE` (`prospector/flujo/radar.py`) y una fila en `prospector/datos/fuentes.json`.
   - **Sin tabla nueva.** La plataforma ya vive en `acceso.compras.plataforma` y la guardia `marketing.acceso_error` ya exige la liga.
2. **Señales.** Cada fila se escribe por `marketing/senal-registrar` → `marketing.api_senal`:
   - `origen='radar'` y `evidencia.tipo='portal'`, con liga y fecha.
   - **Solo el nivel A** (evento público vigente) se escribe como señal N1.
   - B y C **no son señal de compra**: son atributo de acceso de la cuenta. Van a `acceso.compras` para que el toque los use y no inflen la bandeja.
3. **Dedupe.**
   - Llave de la bandeja: la `huella` existente (corrida + empresa_norm + ciudad + título).
   - Llave de la conversación: `(clave, ciudad_clave)`.
   - Contra Odoo, el mismo `marketing/odoo-buscar`, con una tabla de alias de grupo: Xignux = Magnekon/Qualtia/Viakon/Viakable, Clarios = Johnson Controls Enterprises Mexico, GRUMA = Mission Foods, PepsiCo = Sabritas/Gamesa.
4. **Frecuencia de refresco.**
   - DNS `*.coupahost.com` contra la lista de alias: cada mes. Es barato: una consulta DNS por nombre.
   - Páginas de «supplier registration»: cada trimestre.
   - Eventos públicos: **solo desde la cuenta de proveedor de FTS**. Coupa Supplier Portal tiene «Public Sourcing Events» y Ariba tiene «Matched leads»; los dos piden login. Se revisan a mano cada semana, o con las alertas por correo de cada plataforma, que ya entran al buzón que lee po-radar.
5. **Ventana de cómputo.** Todo barrido corre fuera de 07:00–18:00 CST (CLAUDE.md §20 #14).
