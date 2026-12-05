// ═══ FTS Suite · ¿camino viejo o camino nuevo? (fts-chats#28) ═══
//
// La suite se publica en dos orígenes mientras dura la transición:
//   · yinyo1.github.io/fts-suite/        → camino VIEJO: el de hoy, sin sesión, sin cambios.
//   · suite.fulltechnologysystems.com    → camino NUEVO: el kiosko, Mi Perfil y el panel de
//     (y fts-suite.pages.dev, sus vistas    incidencias piden sesión de equipo y mandan el token
//      previas)                             en cada llamada; el servidor aplica las reglas nuevas.
//
// Esta es LA ÚNICA decisión por nombre de host de toda la suite. La raíz (SUITE_BASE) se
// calcula aparte en shared/auth-suite.js: aquélla dice DÓNDE están los archivos; ésta, QUÉ
// reglas se usan. El servidor NO decide por Origin: decide por si llega token o no.
//
// Prueba local del camino nuevo: localStorage.fts_camino = 'nuevo' (sólo en localhost/127.0.0.1;
// en un host de producción se ignora, para que nadie se cambie de camino desde la consola).
//
// PUENTE_FTSAUTH: con la sesión de equipo, FTSAuth (el login viejo del lanzador) podría tomarse
// de la sesión nueva. APAGADO: se prende cuando el lanzador migre, no en este cambio.

(function (G) {
  'use strict';
  var HOSTS_NUEVO = ['suite.fulltechnologysystems.com', 'fts-suite.pages.dev'];
  var HOSTS_PRUEBA = ['localhost', '127.0.0.1'];
  var PUENTE_FTSAUTH = false;

  function host() { try { return String(G.location.hostname || '').toLowerCase(); } catch (e) { return ''; } }

  function camino() {
    var h = host();
    for (var i = 0; i < HOSTS_NUEVO.length; i++) {
      var n = HOSTS_NUEVO[i];
      if (h === n || h.slice(-(n.length + 1)) === '.' + n) return 'nuevo';
    }
    if (HOSTS_PRUEBA.indexOf(h) >= 0) {
      try { if (G.localStorage.getItem('fts_camino') === 'nuevo') return 'nuevo'; } catch (e) {}
    }
    return 'viejo';
  }

  G.FTSCamino = {
    camino: camino,
    esNuevo: function () { return camino() === 'nuevo'; },
    PUENTE_FTSAUTH: PUENTE_FTSAUTH,
    HOSTS_NUEVO: HOSTS_NUEVO.slice()
  };
})(window);
