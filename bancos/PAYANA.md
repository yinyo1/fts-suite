# Payana · estructura de la exportación (para escribir el lector)

Medido el 30-nov-2026 (fts-chats#15) sobre las hojas que ya están en la base de fts-bancos, **con la
información enmascarada**: aquí solo van encabezados, conteos y categorías. Nada de nombres, RFC,
montos ni claves. El lector **no está construido**: esto es lo que hace falta para escribirlo.

## Archivos que ya llegaron

| archivo | nombre | detectado hoy | filas | mes de «Fecha de Procesamiento» | forma |
|---|---|---|---|---|---|
| 237 | `transacciones_2026-09-29.xlsx` | `tabla_desconocida` | 17 | 2026-09 | exportación del portal |
| 317 | `transacciones_2026-10-05.xlsx` | `payana` | 35 | 2026-08 | exportación del portal |
| 322 | `PAYANA OCT 26.xlsx` | `payana` | 25 | 2026-10 | exportación del portal |
| 319 | `transacciones_2026-11-03.xlsx` | `tabla_desconocida` | 25 | (columna recortada) | **copia editada a mano**: encabezados recortados y dos columnas agregadas, `PO` y `BILL` |

La 237 y la 319 no se reconocen como Payana porque el detector busca la palabra «Payana» en el texto de
la hoja y la exportación no la trae. **La detección tiene que ser por encabezados**, igual que el CSV de
Jeeves.

## Encabezados de la exportación (11 columnas, en este orden)

| columna | tipo leído | llena en | nota |
|---|---|---|---|
| `Fecha de Procesamiento` | texto `AAAA-MM-DD HH:MM:SS` | siempre | zona horaria no declarada en el archivo |
| `Tipo de Transacción` | texto | siempre | valores vistos: `Anticipo`, `Depósito`, `Reembolso` |
| `Monto` | número | siempre | **siempre positivo** en las 4 hojas; el signo sale del tipo |
| `Estado` | texto | siempre | valores vistos: `Procesado`, `Cancelado` |
| `Nombre Contraparte` | texto | siempre | proveedor o acreedor |
| `RFC Contraparte` | texto | siempre | 12 o 13 caracteres |
| `Fecha de Emisión de Factura` | texto `AAAA-MM-DD` | no siempre (vacía en los depósitos) | |
| `Folio` | texto | no siempre | folio de la factura |
| `Concepto de Pago` | texto | casi siempre | |
| `Hash ID` | texto (UUID) | siempre | **llave natural del renglón**, como el `Unique ID` del CSV de Jeeves |
| `Clave de Rastreo` | texto numérico de 19 a 21 dígitos | siempre | clave SPEI: es la que cruza contra BBVA |

Conteos por categoría:
```
237 (sep): Anticipo 13 · Depósito 3 · Reembolso 1     | Procesado 16 · Cancelado 1
317 (ago): Anticipo 29 · Depósito 6                   | Procesado 35
322 (oct): Anticipo 20 · Depósito 5                   | Procesado 25
319 (copia editada de 322): Anticipo 20 · Depósito 5  | Procesado 25
```

## Lo que NO trae, y cambia el diseño de la validación

- **No trae saldos.** No hay saldo inicial ni final, así que **no existe una V1 tipo «saldo inicial +
  movimientos = saldo final»**. La propuesta de #352 suponía saldos; con este formato no aplica.
- **No trae razón social de FTS** ni número de cuenta: igual que el CSV de Jeeves, la empresa se confirma
  por otro lado (V4 contra BBVA).
- **No es un estado de cuenta, es una lista de operaciones.** El periodo sale de las fechas, no de un
  encabezado.

## Lo que necesito para escribir el lector

1. **Confirmar qué es cada tipo**, una línea cada uno (Gerardo):
   - `Depósito`: ¿es el fondeo de FTS a Payana (dinero que sale de BBVA y entra a Payana)?
   - `Anticipo`: ¿es el pago a un proveedor hecho desde Payana?
   - `Reembolso`: ¿es dinero que regresa a FTS, o que regresa a Payana?
2. **¿Los `Cancelado` cuentan?** Lo seguro es guardarlos y no sumarlos; hay que confirmarlo.
3. **Zona horaria de `Fecha de Procesamiento`** (¿Monterrey o UTC?). Con una operación de las 23:00 o
   la 01:00 en el archivo se ve.
4. **La copia editada (319) no debe entrar como exportación.** O se manda siempre la descarga original,
   o se decide que la de PO/BILL es otro formato con otro uso (conciliación manual). Si alguien ya está
   cruzando Payana contra PO y BILL a mano, vale la pena saberlo antes de construir.
5. Si existe, **un estado de cuenta de Payana con saldos** (aunque sea PDF): con eso sí hay V1.

## Validación propuesta con este formato (sin construir)

- **V1-P (cuadre interno):** sin saldos, solo se puede exigir que cada renglón tenga `Hash ID` único,
  monto > 0, tipo y estado conocidos, y que no haya dos descargas con el mismo `Hash ID` y distinto monto
  (igual que la regla de versiones del CSV de Jeeves). **Un tipo o estado que no esté en la lista de
  arriba deja el archivo `no_cuadra`, nunca validado.**
- **V4-P (contra BBVA):** cada `Depósito` procesado contra un cargo en BBVA del mismo monto ±3 días, con
  la `Clave de Rastreo` si BBVA la imprime, y el patrón `PAYAN|PAYABA` de `reglas_edo_resultados`. Y cada
  cargo de BBVA a Payana contra su depósito.
- **Detección:** los 11 encabezados exactos (con alias para los recortados de la copia editada, si se
  decide aceptarla).
