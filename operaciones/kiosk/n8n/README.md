# Sesión de equipo del kiosko y Mi Perfil — piezas de n8n (fts-chats#28)

**Nada de esto está publicado.** Los cambios a workflows productivos están GUARDADOS como borrador
(`versionId ≠ activeVersionId`); producción sigue sirviendo la versión anterior hasta que Esteban
publique cada uno. La reversa de cada uno es su `activeVersionId` de abajo
(`restore_workflow_version`, o publicar esa versión desde el historial).

## Regla del servidor

No decide por `Origin`. **Con token** en el cuerpo → reglas nuevas. **Sin token** → comportamiento
de hoy, idéntico, hasta el corte único. Los webhooks nuevos nunca aceptan sin token. Los olvidos
piden PIN en los dos caminos.

## Piezas (`code/`) y cómo se arman

El código de cada nodo sale de `code/<pieza>.js` + la cabeza común (`_cabeza.js`, que incrusta
`retardos/lib/sesion.js` y `shared/kiosko-sesion/servidor.js`). No se edita en n8n: se edita aquí y
se vuelve a armar.

```bash
TERSER_DIR=<carpeta con terser> node operaciones/kiosk/n8n/armar.js <pieza> --min
```

El código armado no lleva una sola diagonal invertida (el MCP las colapsa, CLAUDE.md §17 2c);
`armar.js` falla si aparece una. Pruebas: `node tests/seguridad/kiosko-sesion-servidor.js`
(55 casos; con `MIN_JSON=<salida minificada>` corre los mismos contra el código minificado).

## Workflows (leídos el 2026-12-05)

| Workflow | id | Cambio | Borrador (`versionId`) | Reversa (`activeVersionId`) |
|---|---|---|---|---|
| kiosk/empleados | `2UGWLjNwYRGtXq5y` | Set secreto + `Code - Sesion empleados` (`empleados-sesion`): con token, lista sin `pin`; general ve a todos sólo con equipo; propio sólo a sí mismo. Respond con `_http`. | `954a77d1-9e6a-4da6-8f47-2e52b80aaab9` | `1ded4838-cf63-49c7-be5e-41c164d6f090` |
| kiosk/checkin | `a7mEjjdwIzzvomXs` | Set secreto + `checkin-sesion`: con token exige PIN y que el empleado corresponda (propio). | `2bb93424-83b2-40e8-8f5f-df39d5228a34` | `f9c51072-6b09-4545-bf9f-714040aa5b89` |
| incidencias/crear-olvido-checkout | `IRtG38Aknb5SW15h` | `olvido-sesion` → Odoo PIN → `olvido-pin`: PIN obligatorio en los dos caminos, bloqueo 5→15 min. | `9a44cad0-fe31-4b5c-8002-efbb520ac16f` | `7c3c4c9b-5ef0-480d-80f1-ff2df46adccb` |
| incidencias/crear-olvido-entrada | `JLiuczUd61xVNp36` | Igual que el de arriba. | `1b213e52-6d85-4d06-9b7b-87808e9e8e9a` | `ca978771-bb3a-48a5-9db7-fe2fa38ac362` |
| panel/derivar-roles | `f59LMsbjPmO8pzWu` | Acepta GET (viejo) y POST (con token); `perfil-sesion` toma el empleado del token. | `24d1a4bd-c0a3-43f3-8d5d-b8c08446bf81` | `1ad807d5-4e48-45a8-9556-95f950f40c4c` |
| incidencias/resolver | `Oc2ceMHX2O0L0y2X` | `perfil-sesion`: con token, el ejecutor sale del token. ⚠️ Su borrador ya traía cambios sin publicar de antes (B1 #269): publicarlo publica también esos. | `ce97b274-39db-4546-a7d3-09e78674812d` | `410443c4-596f-4291-b309-d04b4008f39f` |
| auth/suite-dispositivo (nuevo) | `60OUE1azCnIE5TBh` | registrar / renovar (JWT 1 h + refresh que rota) / listar / aprobar / revocar, sobre `chats.dispositivo_api` (migración `chats_0016`). No guarda ejecuciones. | `c0bd4588-a985-4ce0-bd42-0eb99a6f4eeb` | — (nunca publicado) |
| miperfil/incidencias (nuevo) | `rOJuSyCk9TEA0c4g` | Sólo con token `miperfil:propio`; devuelve las incidencias del empleado del token. No guarda ejecuciones. | `7ec426e9-055d-43cf-940d-6f180bdd45ff` | — (nunca publicado) |

Los dos nuevos tienen `allowedOrigins` = `https://yinyo1.github.io,https://suite.fulltechnologysystems.com,https://fts-suite.pages.dev`.

## Corte único (diff aparte, NO está en ningún borrador)

El día que se apague github.io, y sólo después de 5 días hábiles con 0 peticiones sin token
(`kiosk/empleados` con `metricas_sesion:true` y una cuenta con `kiosko:aprobar_equipo` devuelve el
conteo por día): en los nodos de sesión de **kiosk/empleados, kiosk/checkin, los dos olvidos,
derivar-roles y resolver**, la única diferencia es

```diff
- try{var CORTE_SIN_TOKEN=false;
+ try{var CORTE_SIN_TOKEN=true;
```

Se arma con `armar.js <pieza> --min --corte` (piezas `empleados-sesion`, `checkin-sesion`,
`olvido-sesion`, `perfil-sesion`). No se guardó como borrador a propósito: un borrador encima de
los de arriba haría que publicar el cambio de hoy publicara también el corte.

## Consumidores de `kiosk/empleados` (sin token reciben lo de hoy, hasta el corte)

`operaciones/kiosk/js/odoo.js` (kiosko, manda token en camino nuevo) · `shared/mi-perfil/index.html`
(manda token en camino nuevo) · `operaciones/planeacion/js/empleados.js` · `shared/admin/config-master.html`
(3 llamadas) · `shared/admin/editor-asistencias.html` · `shared/keepalive.js` · `diagnostico.html`.
Los últimos cinco no mandan token: **antes del corte hay que migrarlos** o dejarán de recibir la lista.
