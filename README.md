# fts-suite
FTS Industrial Suite

FTS Suite: frontend de la plataforma interna de Servicios FTS (HTML + JS sin framework).
Reglas de trabajo en `CLAUDE.md`.

## Dónde se publica

La suite se publica **sola desde `main`** en dos sitios que deben quedar siempre iguales:

| Sitio | Dirección | Raíz de la suite |
|---|---|---|
| GitHub Pages | `https://yinyo1.github.io/fts-suite/` | `/fts-suite/` |
| Cloudflare Pages | `https://suite.fulltechnologysystems.com/` (y `*.pages.dev`) | `/` |

Por eso el código **no escribe a mano** ni el prefijo `/fts-suite/` ni el dominio:

- Ligas, `fetch`, `<script>` y `<link>` dentro de la suite van con **rutas relativas** (`../shared/...`).
- Si hace falta la raíz completa, se calcula **en un solo lugar**: `SUITE_BASE` en `shared/auth-suite.js` (sale de la URL del propio script).
- Para verificar: `node tests/dos-origenes.js` corre las pruebas de navegador con la suite en la raíz y bajo `/fts-suite/`; una ruta absoluta `/shared/...` truena en el segundo escenario. `node tests/seguridad/raiz-suite.js` revisa la salida por inactividad y `diagnostico.html` en los dos.

Los archivos de **datos** que escribe n8n (`shared/config/empleados-master.json`, `shared/incidencias-asistencia.json`, `shared/operaciones/semaforo_snapshots/`, `shared/audit-log.json`) **no** disparan publicación en Cloudflare (watch paths en modo exclusión). Quien los lea desde el navegador debe leerlos de la fuente (`raw.githubusercontent.com` o la API de GitHub) y usar la copia del sitio solo como respaldo.

## Mover una carpeta sin romper ligas guardadas

Kioskos, favoritos y QR impresos guardan la ruta exacta. Al mover una carpeta (ejemplo: `operaciones/kiosk/` → `kiosk/`):

1. **Mover la carpeta** y corregir las rutas relativas que apuntaban a ella (`grep -rn "operaciones/kiosk" --include=*.html --include=*.js .`).
2. **Cloudflare Pages:** agregar la regla en `_redirects` (raíz del repo):
   ```
   /operaciones/kiosk/*   /kiosk/:splat   301
   ```
3. **GitHub Pages** (no lee `_redirects` ni permite 301): dejar en la ruta vieja un `index.html` mínimo que redirija conservando la consulta y el ancla:
   ```html
   <!doctype html><meta charset="utf-8">
   <meta name="robots" content="noindex">
   <title>Se movió</title>
   <script>location.replace('../../kiosk/' + location.search + location.hash);</script>
   <p>Esta página se movió. <a href="../../kiosk/">Abrir la nueva</a>.</p>
   ```
   La ruta del `replace` es **relativa**, para que funcione en los dos sitios.
4. Si la carpeta guarda datos en el navegador (`localStorage`, IndexedDB), **no cambia**: el origen es el mismo, solo cambia la ruta.
5. Si la carpeta tiene service worker, revisar su `scope`: el de la ruta vieja sigue registrado en cada navegador hasta que se desregistre.
6. Dejar la página de redirección y la regla al menos 90 días.
