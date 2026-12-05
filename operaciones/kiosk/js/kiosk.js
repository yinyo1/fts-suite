// ═══ FTS Kiosk — Lógica principal ═══
// Script clásico, estado global compartido

const KIOSK_BUILD = '20261205-kiosk-sesion-equipo';
console.log('[kiosk] build:', KIOSK_BUILD);
window.KIOSK_BUILD = KIOSK_BUILD;
// PR-7: auto version-check — si el navegador sirve un bundle viejo cacheado
// (payload sin cuenta_id, ver FASE15 Parte 12), detecta y fuerza refresh.
try { if (window.FTSVersionCheck) FTSVersionCheck.run({ versionUrl: 'version.json', localBuild: KIOSK_BUILD, tag: 'kiosk' }); } catch (e) {}

const K = {
  empleados: [],
  sos: [],
  seleccionado: null,
  soSeleccionada: null,
  tipo: null,
  pin: '',
  stream: null,
  config: {},
  returnTimer: null,
  faceReady: false,
  demoMode: false,
  // Estado de carga runtime (hotfix 20260520):
  //   'loading' = fetch en vuelo
  //   'ok'      = datos cargados de n8n/Odoo (o opt-in demo explícito)
  //   'error'   = fetch falló, K.empleados/K.sos quedan vacíos (NO fallback a demos)
  empleadosState: 'loading',
  empleadosError: null,
  empleadosLastTryAt: null,
  empleadosTryCount: 0,
  sosState: 'loading',
  sosError: null,
};

// ═══ Modo demo (fts-suite#486, 11-nov-2026) ═══
// Antes: demo PRENDIDO por omisión (`ops_demo_mode !== '0'`) y también si faltaba la URL de
// n8n. En demo la checada solo se escribía en consola: la pantalla decía ✓ y no llegaba nada
// a Odoo. Ahora: solo con `ops_demo_mode === '1'` puesto a mano Y fuera del dominio de
// producción. En producción NUNCA, aunque alguien lo prenda en la configuración.
// Lista de PERMITIDOS, no de prohibidos: antes solo se bloqueaba 'yinyo1.github.io' y cualquier
// otro dominio (p.ej. el dominio propio de la suite) dejaba prender el demo. Ahora el demo solo
// existe en la máquina de quien desarrolla (localhost, 127.0.0.1, file://) o en un dominio de
// prueba (*.local, *.test). Todo lo demás es producción, se llame como se llame.
function kioskDemoPermitido(){
  var h = String((location && location.hostname) || '').toLowerCase();
  if(h === '' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
  return /\.(local|test)$/.test(h);
}
window.kioskDemoPermitido = kioskDemoPermitido;

// ═══ Carga de configuración (nuevo schema) ═══
function loadKioskConfig(){
  return {
    n8nUrl:        localStorage.getItem('ops_n8n_url') || (typeof N8N_DEFAULT !== 'undefined' ? N8N_DEFAULT : ''),
    apiKey:        localStorage.getItem('ops_api_key') || '',
    demoMode:      localStorage.getItem('ops_demo_mode') === '1' && kioskDemoPermitido(),
    // 21-may-2026: face recognition opt-in explícito (default OFF). Tras PR #44 (CDN gh
    // sirviendo modelos reales) la validación volvió a operar tras semanas de bypass
    // silencioso (CDN npm 404 → loadFaceModels throw → K.faceReady=false → flow saltaba
    // doFaceVerify). El reactivado real rechazó a 4+ empleados por threshold 0.5 estricto
    // sobre foto image_128 baja resolución. PIN sigue siendo barrera de seguridad. Para
    // reactivar por dispositivo: localStorage.setItem('ops_kiosk_face_enabled', '1').
    // Plan de reactivación global: docs/FEATURE_FLAGS.md.
    faceEnabled:   localStorage.getItem('ops_kiosk_face_enabled') === '1',
    faceThreshold: parseFloat(localStorage.getItem('ops_kiosk_face_threshold') || '0.5'),
    geolocations:  JSON.parse(localStorage.getItem('ops_kiosk_geolocations') || '[]'),
    // Zona región USA (default ON). La fuente es public-config.json → zonas_region.usa.activo;
    // aquí se guarda el último valor leído por si GitHub no responde.
    zonaUsa:       localStorage.getItem('ops_kiosk_zona_usa') !== '0',
    stages:        JSON.parse(localStorage.getItem('ops_kiosk_stages') || '["To Do","In Progress","Hold"]'),
    fields: {
      pin:             localStorage.getItem('ops_kiosk_field_pin')              || 'pin',
      photo:           localStorage.getItem('ops_kiosk_field_photo')            || 'image_128',
      manager:         localStorage.getItem('ops_kiosk_field_manager')          || 'parent_id',
      supervisorEmail: localStorage.getItem('ops_kiosk_field_supervisor_email') || 'work_email',
      supervisorWa:    localStorage.getItem('ops_kiosk_field_supervisor_wa')    || 'mobile_phone',
    }
  };
}

// Helper: fecha local en formato YYYY-MM-DD (NO usa UTC)
// Fix bug: new Date().toISOString().split('T')[0] retorna UTC,
// tras 18:00 CST queda 1 día adelantado
function fechaLocalISO(fecha){
  var d = fecha || new Date();
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

// ═══ Geo: radio fallback + distancia + validación ═══
function getRadioPermitido(){
  return 100; // fallback — cada sitio define su propio radio en ops_kiosk_geolocations
}

function calcularDistancia(lat1, lng1, lat2, lng2){
  const R = 6371000;
  const dLat = (lat2-lat1) * Math.PI/180;
  const dLng = (lng2-lng1) * Math.PI/180;
  const a = Math.sin(dLat/2)**2 +
    Math.cos(lat1*Math.PI/180) *
    Math.cos(lat2*Math.PI/180) *
    Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function validarGeolocacion(lat, lng){
  var geos = K.config.geolocations;
  if(!geos || !geos.length){
    return { autorizado: true, sitio: 'Sin restricción geo', sinRestriccion: true };
  }
  if(lat == null || lng == null) return {
    autorizado: false,
    sitioMasCercano: (geos[0] && geos[0].nombre) || 'Desconocido',
    distancia: 0
  };
  let minDist = Infinity;
  let sitioMasCercano = geos[0];
  for(const sitio of geos){
    if(sitio.lat == null || sitio.lng == null) continue;
    const dist = calcularDistancia(
      lat, lng,
      parseFloat(sitio.lat), parseFloat(sitio.lng)
    );
    if(dist <= parseFloat(sitio.radio || getRadioPermitido())){
      return { autorizado: true, sitio: sitio.nombre, dist, pais: sitio.pais || null };
    }
    if(dist < minDist){ minDist = dist; sitioMasCercano = sitio; }
  }
  return {
    autorizado: false,
    sitioMasCercano: sitioMasCercano.nombre,
    distancia: Math.round(minDist)
  };
}

// ═══ Zona región USA ═══
// Primero los sitios (síncrono, como siempre). Solo si NO cayó en un sitio y el
// interruptor está prendido se descarga el contorno de EE.UU. (~500 KB, una vez por
// página) y se pregunta si el punto está dentro. Si el contorno no carga, la checada
// sigue el camino de hoy (fuera de zona → motivo → aprobación): nunca se autoriza por
// no haber podido revisar.
async function validarGeoConRegion(lat, lng){
  var sitio = validarGeolocacion(lat, lng);
  var activo = !!(K.config && K.config.zonaUsa);
  var usa = null;
  if(!sitio.autorizado && activo && lat != null && lng != null && window.ZonaUSA){
    usa = await window.ZonaUSA.evaluar(lat, lng);
    if(usa.usa == null) console.warn('[ZONA-USA] no se pudo evaluar:', usa.error);
  }
  return window.ZonaUSA ? window.ZonaUSA.resolverZona(sitio, usa, activo)
                        : Object.assign({}, sitio, { zona: sitio.autorizado ? 'sitio' : 'fuera', pais: sitio.pais || null });
}

function guardarZonaEnEstado(geoResult){
  K.geoAutorizada = geoResult.autorizado;
  K.geoSitio      = geoResult.sitio || geoResult.sitioMasCercano;
  K.geoDistancia  = geoResult.distancia || 0;
  K.geoZona       = geoResult.zona || null;
  K.geoPais       = geoResult.pais || null;
  K.geoRegionError= geoResult.region_error || null;
}

// ═══ Candado hora mínima check-in por geocerca (F1.5 Issue 1) ═══
// Aplica solo a tipo 'entrada'. Si la geocerca declara aplica_hora_minima_checkin=true
// y la hora CST actual es menor a hora_minima_checkin, bloquea el check-in.
function validarHoraMinimaCheckin(sitioNombre, tipo){
  if(tipo !== 'entrada') return { ok: true };
  var geos = (K.config && K.config.geolocations) || [];
  var sitio = null;
  for(var i = 0; i < geos.length; i++){
    if(geos[i].nombre === sitioNombre){ sitio = geos[i]; break; }
  }
  if(!sitio || sitio.aplica_hora_minima_checkin !== true) return { ok: true };
  if(!sitio.hora_minima_checkin) return { ok: true };
  // Hora actual en CST (Monterrey UTC-6, sin DST)
  var now = new Date();
  var cst = new Date(now.getTime() - 6 * 3600 * 1000);
  var hh = String(cst.getUTCHours()).padStart(2, '0');
  var mm = String(cst.getUTCMinutes()).padStart(2, '0');
  var horaActual = hh + ':' + mm;
  if(horaActual < sitio.hora_minima_checkin){
    return {
      ok: false,
      sitio: sitio.nombre,
      hora_minima: sitio.hora_minima_checkin,
      hora_actual: horaActual,
      mensaje: 'Aún no es tu hora de entrada en ' + sitio.nombre +
               '. Puedes checar a partir de las ' + sitio.hora_minima_checkin + '.'
    };
  }
  return { ok: true };
}

function mostrarModalHoraMinima(result){
  var modal = document.createElement('div');
  modal.id = 'horaMinimaModal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:9999;padding:24px;box-sizing:border-box';
  modal.innerHTML =
    '<div style="background:#1a1a1a;border:2px solid #D83B01;border-radius:16px;padding:24px;max-width:440px;width:100%;text-align:center">'+
      '<div style="font-size:48px;margin-bottom:12px">⏰</div>'+
      '<h2 style="color:#D83B01;margin:0 0 8px">Aún no es tu hora</h2>'+
      '<p style="color:#ccc;font-size:15px;margin:0 0 20px;line-height:1.4">'+ result.mensaje +'</p>'+
      '<p style="color:#666;font-size:12px;margin:0 0 20px">Hora actual: '+ result.hora_actual +' CST · Mínima: '+ result.hora_minima +'</p>'+
      '<button onclick="cerrarHoraMinima()" style="width:100%;background:#0078D4;color:#fff;border:none;padding:14px;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer;font-family:inherit">Entendido</button>'+
    '</div>';
  document.body.appendChild(modal);
}

function cerrarHoraMinima(){
  var modal = document.getElementById('horaMinimaModal');
  if(modal) modal.remove();
  if(typeof goHome === 'function') goHome();
}

// ═══ Modal "fuera de zona" ═══
function mostrarModalGeo(geoResult){
  const modal = document.createElement('div');
  modal.id = 'geoModal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:9999;padding:24px;box-sizing:border-box';
  modal.innerHTML =
    '<div style="background:#1a1a1a;border:2px solid #D83B01;border-radius:16px;padding:24px;max-width:440px;width:100%;text-align:center">'+
      '<div style="font-size:48px;margin-bottom:12px">⚠️</div>'+
      '<h2 style="color:#D83B01;margin:0 0 8px">Fuera de zona autorizada</h2>'+
      '<p style="color:#999;font-size:14px;margin:0 0 16px">'+
        'Estás a '+geoResult.distancia+'m de "<strong>'+geoResult.sitioMasCercano+'</strong>".<br>'+
        'Tu check-in requerirá aprobación del supervisor.'+
      '</p>'+
      '<button onclick="reintentarGeo()" id="geoRetryBtn" style="width:100%;background:#0078D4;color:#fff;border:none;padding:12px;border-radius:8px;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px">🔄 Reintentar ubicación</button>'+
      '<div id="geoRetryStatus" style="font-size:12px;color:#999;margin-bottom:12px;min-height:16px"></div>'+
      '<textarea id="geoMotivo" placeholder="Motivo del check-in fuera de zona (obligatorio)..." style="width:100%;height:80px;background:#0a0a0a;color:#fff;border:1px solid #555;border-radius:8px;padding:10px;font-size:14px;box-sizing:border-box;resize:none;margin-bottom:16px;font-family:inherit"></textarea>'+
      '<div style="display:flex;gap:12px">'+
        '<button onclick="cancelarGeo()" style="flex:1;background:#333;color:#fff;border:none;padding:14px;border-radius:8px;font-size:16px;cursor:pointer;font-family:inherit">✕ Cancelar</button>'+
        '<button onclick="confirmarGeo()" style="flex:1;background:#D83B01;color:#fff;border:none;padding:14px;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer;font-family:inherit">Enviar para aprobación</button>'+
      '</div>'+
    '</div>';
  document.body.appendChild(modal);

  // Código de diagnóstico compartible
  try{
    var sitiosConfig = [];
    try{ sitiosConfig = JSON.parse(localStorage.getItem('ops_kiosk_geolocations') || '[]'); } catch(e){}
    var empNombre = (K.seleccionado && (K.seleccionado.name || K.seleccionado.nombre)) || (window._empleadoActual && (window._empleadoActual.name || window._empleadoActual.nombre)) || 'desconocido';
    var geoErrorCode = {
      ts:                new Date().toISOString(),
      device:            (navigator.userAgent || '').substring(0, 50),
      coords_empleado:   { lat: K.geo && K.geo.lat, lng: K.geo && K.geo.lng, accuracy: K.geo && K.geo.accuracy },
      sitio_mas_cercano: K.geoSitio || geoResult.sitioMasCercano,
      distancia_metros:  K.geoDistancia || geoResult.distancia,
      sitios_configurados: sitiosConfig.map(function(s){ return { nombre:s.nombre, lat:s.lat, lng:s.lng, radio:s.radio }; }),
      geo_sync_timestamp: localStorage.getItem('ops_geo_sync_timestamp') || 'nunca',
      empleado:          empNombre
    };
    var codigoB64 = btoa(unescape(encodeURIComponent(JSON.stringify(geoErrorCode))));
    var debugDiv = document.createElement('div');
    debugDiv.style.cssText = 'margin-top:16px;border-top:1px solid #444;padding-top:12px';
    debugDiv.innerHTML =
      '<p style="font-size:11px;color:#999;margin:0 0 6px;text-align:center">Código de diagnóstico para soporte:</p>'+
      '<div style="background:#111;border-radius:8px;padding:8px;font-size:10px;font-family:monospace;color:#666;word-break:break-all;max-height:60px;overflow:hidden;margin-bottom:8px">' + codigoB64.substring(0, 80) + '...</div>'+
      '<button id="btnCopiarGeoCode" style="width:100%;padding:8px;background:#333;border:1px solid #555;border-radius:8px;font-size:12px;cursor:pointer;color:#ccc;font-family:inherit">📋 Copiar código para soporte</button>';
    modal.querySelector('div').appendChild(debugDiv);
    document.getElementById('btnCopiarGeoCode').addEventListener('click', function(){
      var btn = this;
      navigator.clipboard.writeText(codigoB64).then(function(){
        btn.textContent = '✅ Copiado';
        setTimeout(function(){ btn.textContent = '📋 Copiar código para soporte'; }, 2000);
      }).catch(function(){
        var ta = document.createElement('textarea');
        ta.value = codigoB64;
        document.body.appendChild(ta);
        ta.select();
        try{ document.execCommand('copy'); btn.textContent = '✅ Copiado'; } catch(e){}
        document.body.removeChild(ta);
        setTimeout(function(){ btn.textContent = '📋 Copiar código para soporte'; }, 2000);
      });
    });
  } catch(e){}
}

async function reintentarGeo(){
  const btn = document.getElementById('geoRetryBtn');
  const status = document.getElementById('geoRetryStatus');
  if(btn){ btn.disabled = true; btn.textContent = '⏳ Obteniendo ubicación…'; }
  if(status){ status.textContent = 'Esperando GPS…'; status.style.color = '#0078D4'; }

  const geo = await window.getGeolocacion();
  K.geo = geo;

  const geoResult = await validarGeoConRegion(
    geo && geo.lat != null ? geo.lat : null,
    geo && geo.lng != null ? geo.lng : null
  );
  guardarZonaEnEstado(geoResult);

  if(geoResult.autorizado){
    // Cerrar modal y continuar el flujo normalmente
    const m = document.getElementById('geoModal');
    if(m) m.remove();
    // F1.5 Issue 1: re-aplicar candado hora mínima tras reintento geo exitoso
    var horaCheck = validarHoraMinimaCheckin(geoResult.sitio, K.tipo);
    if(!horaCheck.ok){
      mostrarModalHoraMinima(horaCheck);
      return;
    }
    rutearPostGeo();
    return;
  }

  // Sigue fuera — actualizar el modal con la nueva distancia
  if(btn){ btn.disabled = false; btn.textContent = '🔄 Reintentar ubicación'; }
  if(status){
    status.textContent = '❌ Sigues a ' + geoResult.distancia + 'm de "' + geoResult.sitioMasCercano + '"';
    status.style.color = '#D83B01';
  }
}
window.reintentarGeo = reintentarGeo;

function cancelarGeo(){
  clearOlvidoEntradaFlag('cancelarGeo');
  const m = document.getElementById('geoModal');
  if(m) m.remove();
  K.geoMotivo = null;
  goHome();
}

function confirmarGeo(){
  const ta = document.getElementById('geoMotivo');
  const motivo = ta ? ta.value.trim() : '';
  if(!motivo){
    if(ta) ta.style.borderColor = '#D83B01';
    return;
  }
  K.geoMotivo = motivo;
  K.geoAutorizada = false;
  const m = document.getElementById('geoModal');
  if(m) m.remove();
  rutearPostGeo();
}

// ═══ Reloj ═══
function tick(){
  const now = new Date();
  const hh = String(now.getHours()).padStart(2,'0');
  const mm = String(now.getMinutes()).padStart(2,'0');
  const ss = String(now.getSeconds()).padStart(2,'0');
  const clock = document.getElementById('ksClock');
  if(clock) clock.textContent = hh+':'+mm+':'+ss;
  const date = document.getElementById('ksDate');
  if(date){
    const opts = { weekday:'long', day:'numeric', month:'long', year:'numeric' };
    date.textContent = now.toLocaleDateString('es-MX', opts);
  }
}

// ═══ Navegación ═══
function showScreen(id){
  document.querySelectorAll('.kiosk-screen').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(id);
  if(el) el.classList.add('active');
  // Cleanup al salir de verify
  if(id !== 'ks-verify') stopCamera();
  if(id === 'ks-search'){
    const input = document.getElementById('ksSearch');
    if(input){ input.value=''; input.focus(); }
    renderEmpleados(K.empleados);
  }
  if(id === 'ks-project'){
    const input = document.getElementById('ksSoSearch');
    if(input){ input.value=''; }
    renderSOs(K.sos);
    renderProjectScreen();
  }
  if(id === 'ks-historial'){
    const input = document.getElementById('hist-search');
    if(input){ input.value=''; input.style.display=''; input.focus(); }
    const content = document.getElementById('hist-content');
    if(content) content.style.display = 'none';
    const list = document.getElementById('hist-empleados');
    if(list){ list.style.display=''; }
    searchHistorial('');
  }
}

// Helper centralizado: limpia el flag de olvido-entrada con log de debug.
// Razones válidas: 'goHome', 'cancelarGeo', 'cancelarOlvidoEntrada',
// 'tipo_change', 'registrarAsistencia_candado', 'registrarAsistencia_ok'.
// NO incluir 'terminarYHome' — esa función puede dispararse durante
// el flujo por autoReturn y limpiaría el flag prematuramente.
function clearOlvidoEntradaFlag(reason){
  if (K.olvidoEntradaData){
    console.log('[kiosk] cleaning olvidoEntradaData due to [' + (reason || 'unknown') + ']');
    K.olvidoEntradaData = null;
  }
}

function goHome(){
  clearOlvidoEntradaFlag('goHome');
  K.seleccionado = null;
  K.soSeleccionada = null;
  K.usaSalida = false; K.sosUsa = null; K.soObligatoria = false;
  K.tipo = null;
  K.pin = '';
  updatePinDots();
  if(K.returnTimer){ clearTimeout(K.returnTimer); K.returnTimer = null; }
  showScreen('ks-home');
}

// Habilita el botón "Terminado" tras completar el await del checkin
// (y la incidencia, si aplica). Hasta entonces queda disabled +
// spinner ⏳ "Procesando..." para evitar que el usuario lo pulse y se
// salga de ks-confirm sin ver el resultado.
function habilitarBotonTerminado(){
  var btnTerm = document.getElementById('btnTerminado');
  var btnSpin = document.getElementById('btnTerminadoSpinner');
  var btnText = document.getElementById('btnTerminadoText');
  if(btnTerm){
    btnTerm.disabled = false;
    btnTerm.style.opacity = '1';
    btnTerm.style.cursor = 'pointer';
  }
  if(btnSpin) btnSpin.textContent = '✓';
  if(btnText) btnText.textContent = 'Terminado';
}

function terminarYHome(){
  // NOTA: NO limpiar K.olvidoEntradaData aquí — esta función puede
  // dispararse DURANTE el flujo (por autoReturn o botón "Terminado"
  // antes de que termine el await del checkin). El flag se limpia
  // en rutas explícitas: registrarAsistencia_ok, _candado, goHome, etc.

  // Cancelar countdown de auto-return si está en curso
  if(K.autoReturnTimer){ clearTimeout(K.autoReturnTimer); K.autoReturnTimer = null; }
  if(K.autoReturnInterval){ clearInterval(K.autoReturnInterval); K.autoReturnInterval = null; }

  // Limpieza completa del estado del kiosk
  K.seleccionado = null;
  K.soSeleccionada = null;
  K.tipo = null;
  K.geo = null;
  K.geoAutorizada = null;
  K.geoMotivo = null;
  K.geoSitio = null;
  K.geoDistancia = 0;
  K.geoZona = null; K.geoPais = null; K.geoRegionError = null;
  K.usaSalida = false; K.sosUsa = null; K.soObligatoria = false;
  K.pin = '';
  updatePinDots();
  if(typeof updateOkButton === 'function') updateOkButton();

  // Cerrar stream de cámara
  if(K.stream){
    K.stream.getTracks().forEach(t => t.stop());
    K.stream = null;
  }

  showScreen('ks-home');
}
window.terminarYHome = terminarYHome;

// ═══ Carga de empleados/SOs ═══
// Hotfix 20260520: los arrays demo viven SOLO para el opt-in explícito de testing
// (localStorage.ops_demo_mode = '1'). El catch del fetch NO regresa a demos:
// cae en estado 'error' con K.empleados/K.sos = [] y la UI muestra banner.
// Ver docs/audit-kiosk-empleados-fallback.md
// fts-suite#486: sin PINs (el demo acepta cualquiera) y sin nombres del equipo.
const _LEGACY_DEMOS_OPTIN_ONLY_EMPLEADOS = [
  { id:1, nombre:'Técnico Demo Uno',  puesto:'Ingeniero',  foto:'' },
  { id:2, nombre:'Técnico Demo Dos',  puesto:'Supervisor', foto:'' },
  { id:3, nombre:'Técnico Demo Tres', puesto:'Soldador',   foto:'' },
];
const _LEGACY_DEMOS_OPTIN_ONLY_SOS = [
  { id:101, name:'🛠️ SO-2026-001 - Topo Chico Radium',        cliente:'Ecolab Nalco',        nombre:'Topo Chico — Radium',       num:'SO-2026-001' },
  { id:102, name:'🛠️ SO-2026-002 - Arca Mezzanine',           cliente:'Arca Continental',    nombre:'Arca Continental — Mezzanine', num:'SO-2026-002' },
  { id:103, name:'🛠️ SO-2026-003 - Sigma Polipasto 2T',       cliente:'Sigma Alimentos',     nombre:'Sigma — Polipasto 2T',      num:'SO-2026-003' },
  { id:104, name:'🛠️ SO-2026-004 - HEB Tanque 5000L',         cliente:'HEB México',          nombre:'HEB — Tanque 5000L',        num:'SO-2026-004' },
];

// ═══ State machine UI carga empleados (hotfix 20260520) ═══
// Estados: 'loading' (spinner) | 'ok' (search habilitado) | 'error' (banner + retry).
// Aplica solo a la pantalla #ks-search; los SOs viven en otro screen.
let _empEscalateTimer = null;
function setEmpState(state){
  const loadEl  = document.getElementById('ksLoadEmp');
  const errEl   = document.getElementById('ksErrorEmp');
  const listEl  = document.getElementById('ksEmpleadosList');
  const searchEl= document.getElementById('ksSearch');
  const textEl  = document.getElementById('ksLoadEmpText');
  const metaEl  = document.getElementById('ksErrorEmpMeta');
  if(_empEscalateTimer){ clearTimeout(_empEscalateTimer); _empEscalateTimer = null; }
  if(state === 'loading'){
    if(loadEl)   loadEl.hidden = false;
    if(errEl)    errEl.hidden  = true;
    if(listEl)   listEl.innerHTML = '';
    if(searchEl) searchEl.disabled = true;
    if(textEl)   textEl.textContent = 'Cargando empleados…';
    // Escalación: si >5s, cambiar mensaje a "Conectando con el servidor…"
    _empEscalateTimer = setTimeout(function(){
      if(K.empleadosState === 'loading' && textEl) textEl.textContent = 'Conectando con el servidor…';
    }, 5000);
  } else if(state === 'ok'){
    if(loadEl)   loadEl.hidden = true;
    if(errEl)    errEl.hidden  = true;
    if(searchEl) searchEl.disabled = false;
  } else if(state === 'error'){
    if(loadEl)   loadEl.hidden = true;
    if(errEl)    errEl.hidden  = false;
    if(listEl)   listEl.innerHTML = '';
    if(searchEl) searchEl.disabled = true;
    if(metaEl){
      const ts = K.empleadosLastTryAt
        ? K.empleadosLastTryAt.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit', second:'2-digit' })
        : '—';
      const tries = K.empleadosTryCount || 1;
      const errMsg = K.empleadosError ? ' · ' + K.empleadosError : '';
      metaEl.textContent = 'Último intento: ' + ts + ' · Intentos: ' + tries + errMsg;
    }
  }
}

async function retryLoadEmpleados(){
  await loadEmpleados();
  if(typeof updateConnStatus === 'function') updateConnStatus();
}
window.retryLoadEmpleados = retryLoadEmpleados;

async function loadEmpleados(){
  K.empleadosState = 'loading';
  K.empleadosError = null;
  K.empleadosLastTryAt = new Date();
  K.empleadosTryCount = (K.empleadosTryCount || 0) + 1;
  setEmpState('loading');
  // Opt-in explícito: ops_demo_mode='1' y fuera de producción (kioskDemoPermitido).
  if(K.config.demoMode || !K.config.n8nUrl){
    K.empleados = _LEGACY_DEMOS_OPTIN_ONLY_EMPLEADOS.slice();
    K.empleadosState = 'ok';
    setEmpState('ok');
    return;
  }
  try{
    const data = await window.OdooKiosk.getEmpleados();
    K.empleados = Array.isArray(data) ? data : (data.empleados || []);
    K.empleadosState = 'ok';
    setEmpState('ok');
  } catch(e){
    console.warn('Odoo no disponible (sin fallback a demos):', e);
    K.empleados = [];
    K.empleadosState = 'error';
    K.empleadosError = e && e.message ? e.message : String(e);
    setEmpState('error');
  }
}

async function loadSOs(){
  K.sosState = 'loading';
  K.sosError = null;
  if(K.config.demoMode || !K.config.n8nUrl){
    K.sos = _LEGACY_DEMOS_OPTIN_ONLY_SOS.slice();
    K.sosState = 'ok';
    return;
  }
  try{
    const data = await window.OdooKiosk.getSOs();
    K.sos = Array.isArray(data) ? data : (data.sos || []);
    K.sosState = 'ok';
  } catch(e){
    console.warn('SOs no disponibles (sin fallback a demos):', e);
    K.sos = [];
    K.sosState = 'error';
    K.sosError = e && e.message ? e.message : String(e);
  }
}

// ═══ Búsqueda y render de empleados ═══
function normalize(s){ return (s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); }

function searchEmpleados(q){
  const nq = normalize(q);
  const filtered = !nq ? K.empleados : K.empleados.filter(function(e){
    return normalize(e.name || e.nombre || '').includes(nq);
  });
  renderEmpleados(filtered);
}

function renderEmpleados(list){
  const el = document.getElementById('ksEmpleadosList');
  if(!el) return;
  if(!list.length){
    el.innerHTML = '<div style="text-align:center;color:#666;padding:24px">Sin resultados</div>';
    return;
  }
  el.innerHTML = list.map(function(e){
    const nombre = e.name || e.nombre || '';
    const cargo  = e.cargo || e.job_title || e.puesto || 'Técnico';
    const foto = e.foto
      || (e.image_128
          ? (e.image_128.startsWith('data:') ? e.image_128 : 'data:image/png;base64,' + e.image_128)
          : '');
    const photoHtml = foto
      ? '<img src="' + foto + '" style="width:100%;height:100%;object-fit:cover;border-radius:50%">'
      : (nombre || '?').charAt(0);
    return '<div class="kiosk-employee-card" onclick="selectEmpleado('+e.id+')">'+
      '<div class="kiosk-employee-photo">' + photoHtml + '</div>'+
      '<div><div class="kiosk-employee-name">' + (nombre || '—') + '</div>'+
      '<div class="kiosk-employee-sub">' + cargo + '</div></div>'+
    '</div>';
  }).join('');
}

var _lastTap = 0;
function selectEmpleado(id){
  var now = Date.now();
  if(now - _lastTap < 300) return;
  _lastTap = now;
  const emp = K.empleados.find(e => e.id === id);
  if(!emp) return;
  K.seleccionado = emp;
  K.pin = '';
  updatePinDots();

  const displayName = emp.name || emp.nombre || '';
  const fotoSrc = emp.foto
    || (emp.image_128
        ? (emp.image_128.startsWith('data:') ? emp.image_128 : 'data:image/png;base64,' + emp.image_128)
        : '');

  // Preparar ks-verify (se usará después del selectTipo)
  const photoEl = document.getElementById('ksEmpPhoto');
  const nameEl  = document.getElementById('ksEmpName');
  if(photoEl) photoEl.src = fotoSrc || 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" fill="%23f5f5f5"/><text x="50%" y="55%" text-anchor="middle" font-size="80" font-family="Inter,sans-serif" font-weight="700" fill="%23999">'+(displayName||'?').charAt(0)+'</text></svg>';
  if(nameEl) nameEl.textContent = displayName;

  // Nombre visible en pantalla PIN
  var pinNombreEl = document.getElementById('ksPinNombre');
  if(pinNombreEl) pinNombreEl.textContent = '👷 ' + displayName;

  // Llenar pantalla ks-tipo
  const tipoNombre = document.getElementById('ks-tipo-nombre');
  if(tipoNombre) tipoNombre.textContent = displayName;

  // Sugerencia de tipo según hora (prepara ks-tipo por si se usa después)
  const sug = document.getElementById('ks-tipo-sugerencia');
  if(sug) sug.textContent = getSugerenciaTipo();

  // Mostrar pantalla de estado del empleado (consulta n8n)
  mostrarEstadoEmpleado(emp);
}

function getSugerenciaTipo(){
  const h = new Date().getHours();
  if(h >= 6  && h < 11) return '💡 Sugerido: Entrada — Inicio del día';
  if(h >= 11 && h < 13) return '💡 Sugerido: Salida a comer';
  if(h >= 13 && h < 15) return '💡 Sugerido: Regreso de comida';
  if(h >= 15)           return '💡 Sugerido: Salida — Fin del día';
  return '';
}

function selectTipo(tipo){
  // El flag de olvido-entrada solo aplica a tipo 'entrada'. Si el usuario
  // cambia a otro tipo mientras hay flag vivo (caso raro pero defensivo),
  // se limpia aquí para no contaminar un checkin de otro tipo.
  if (tipo !== 'entrada') clearOlvidoEntradaFlag('tipo_change');
  K.tipo = tipo;

  const labels = {
    entrada:         '🟢 Entrada',
    salida_comida:   '🍽️ Salida a comer',
    regreso_comida:  '🔄 Regreso de comida',
    salida:          '🔴 Salida'
  };

  const tipoLabel = document.getElementById('ks-verify-tipo');
  if(tipoLabel) tipoLabel.textContent = labels[tipo] || tipo;

  showScreen('ks-verify');
  startCamera();
}

// ═══ PIN pad ═══
function addPin(n){
  if(K.pin.length >= 4) return;
  K.pin += n;
  updatePinDots();
  updateOkButton();
}
function clearPin(){ K.pin = ''; updatePinDots(); updateOkButton(); }
function backPin(){ K.pin = K.pin.slice(0,-1); updatePinDots(); updateOkButton(); }

function updateOkButton(){
  const btn = document.getElementById('ksPinOkBtn');
  if(!btn) return;
  if(K.pin.length === 4){
    btn.classList.add('enabled');
    btn.disabled = false;
  } else {
    btn.classList.remove('enabled');
    btn.disabled = true;
  }
}

function updatePinDots(){
  const dots = document.querySelectorAll('#ksPinDots .kiosk-pin-dot');
  dots.forEach((d,i) => {
    if(i < K.pin.length) d.classList.add('filled');
    else d.classList.remove('filled');
  });
}

// ═══ PIN verificado en el SERVIDOR (fts-suite#486, 11-nov-2026) ═══
// Antes el kiosko recibía el PIN de todo el roster en kiosk/empleados y comparaba aquí.
// Ahora manda el PIN a kiosk/checkin con tipo 'verificar_pin': el servidor compara contra
// Odoo, cuenta intentos y bloquea; esa llamada NUNCA escribe (un servidor viejo la rechaza).
// La checada real vuelve a mandar el PIN (registrarAsistencia).
// Respaldo: si el servidor todavía no verifica (respuesta sin `pin_verificado`) o no hay red,
// se compara contra el PIN del roster SOLO mientras kiosk/empleados lo siga mandando.
function kioskDispositivoId(){
  try{
    var k = 'ops_kiosk_dispositivo_id';
    var v = localStorage.getItem(k);
    if(!v){
      v = 'k-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(k, v);
    }
    return v;
  } catch(e){ return null; }
}
window.kioskDispositivoId = kioskDispositivoId;

function setPinBusy(busy){
  var el = document.getElementById('ks-verify');
  if(el) el.classList.toggle('ks-verify-busy', !!busy);
  var btn = document.getElementById('ksPinOkBtn');
  if(btn) btn.disabled = !!busy || K.pin.length !== 4;
}

var _pinVerificando = false;
async function verifyPin(){
  if(!K.seleccionado || _pinVerificando) return;
  if(K.pin.length !== 4) return;
  const pinStatus = document.getElementById('pin-status');

  function failPin(msg, ms){
    setFaceStatus('❌ ' + msg);
    if(pinStatus) pinStatus.textContent = msg;
    shakeVerify();
    flashPinDotsError();
    clearPin();
    setTimeout(() => {
      const ps = document.getElementById('pin-status');
      if(ps) ps.textContent = '';
    }, ms || 2000);
  }
  function okPin(){
    if(pinStatus) pinStatus.textContent = '';
    setFaceStatus('✅ PIN correcto — verificando rostro…');
    if(K.config.faceEnabled){
      doFaceVerify();
    } else {
      afterVerifyContinue();
    }
  }

  // Modo demo (solo fuera de producción, ver kioskDemoPermitido): no hay PINs en el bundle.
  if(K.config.demoMode || !K.config.n8nUrl){ okPin(); return; }

  _pinVerificando = true;
  setPinBusy(true);
  setFaceStatus('🔐 Verificando PIN…', true);
  var r = null, sinRed = false;
  try{
    r = await window.OdooKiosk.verificarPin(K.seleccionado.id, K.pin);
    r = Array.isArray(r) ? r[0] : r;
  } catch(e){
    sinRed = true;
    console.warn('[kiosk] verificar PIN: sin respuesta del servidor', e && e.message);
  }
  _pinVerificando = false;
  setPinBusy(false);

  // Servidor que ya verifica: siempre trae la llave `pin_verificado`.
  if(r && Object.prototype.hasOwnProperty.call(r, 'pin_verificado')){
    if(r.pin_verificado === true && r.codigo_error === 'PIN_VERIFICADO'){ okPin(); return; }
    var bloqueado = r.codigo_error === 'PIN_BLOQUEADO';
    failPin(r.error_msg || r.mensaje || 'PIN incorrecto — intenta de nuevo', bloqueado ? 6000 : 2500);
    return;
  }
  // Servidor sin verificación (reversa) o sin red: respaldo con el PIN del roster, si todavía viene.
  var local = K.seleccionado.pin;
  if(local){
    if(K.pin === String(local)) okPin();
    else failPin('PIN incorrecto — intenta de nuevo');
    return;
  }
  failPin(sinRed ? 'Sin conexión con el servidor. Intenta de nuevo.' : 'No se pudo verificar tu PIN. Intenta de nuevo.', 3500);
}

function flashPinDotsError(){
  const dots = document.querySelectorAll('#ksPinDots .kiosk-pin-dot');
  dots.forEach(d => d.classList.add('error'));
  setTimeout(() => {
    dots.forEach(d => d.classList.remove('error'));
  }, 1000);
}

function shakeVerify(){
  const el = document.getElementById('ks-verify');
  if(!el) return;
  el.classList.add('kiosk-shake');
  setTimeout(() => el.classList.remove('kiosk-shake'), 400);
}

function setFaceStatus(text, spinner){
  const el = document.getElementById('ksFaceStatus');
  if(!el) return;
  if(spinner){
    el.innerHTML = '<span class="mini-spinner"></span>' + text;
  } else {
    el.textContent = text;
  }
}

// ═══ Cámara ═══
async function startCamera(){
  try{
    if(K.stream) return;
    K.stream = await navigator.mediaDevices.getUserMedia({ video:{ width:320, height:320, facingMode:'user' }, audio:false });
    const video = document.getElementById('ksCamera');
    if(video) video.srcObject = K.stream;
  } catch(e){
    console.warn('Cámara no disponible:', e);
    setFaceStatus('⚠️ Cámara no disponible');
  }
}

function stopCamera(){
  if(K.stream){
    K.stream.getTracks().forEach(t => t.stop());
    K.stream = null;
  }
}

// ═══ Verificación facial ═══
async function doFaceVerify(){
  const video = document.getElementById('ksCamera');
  if(!video || !K.faceReady){
    setFaceStatus('⚠️ Verificación facial no lista — continuando');
    setTimeout(afterVerifyContinue, 800);
    return;
  }
  try{
    setFaceStatus('🔍 Analizando rostro…', true);
    const result = await window.FaceVerify.compareFaces(K.seleccionado.foto, video);
    if(result.match){
      setFaceStatus('✅ Rostro verificado ('+result.similarity+'%)');
      setTimeout(afterVerifyContinue, 600);
    } else {
      setFaceStatus('❌ Rostro no coincide ('+result.similarity+'%) — '+(result.reason||''));
      shakeVerify();
      clearPin();
    }
  } catch(e){
    console.warn('Face verify error:', e);
    setFaceStatus('⚠️ Error en verificación — continuando');
    setTimeout(afterVerifyContinue, 1000);
  }
}

// ═══ Continuación tras PIN+facial OK: captura geo y valida zona ═══
async function afterVerifyContinue(){
  // Bloquear keypad visual/funcionalmente durante la validación geo
  var verifyEl = document.getElementById('ks-verify');
  if(verifyEl) verifyEl.classList.add('ks-verify-busy');

  setFaceStatus('📍 Obteniendo ubicación…', true);
  K.geoMotivo = null;
  const geo = await window.getGeolocacion();
  K.geo = geo;
  const geoResult = await validarGeoConRegion(
    geo && geo.lat != null ? geo.lat : null,
    geo && geo.lng != null ? geo.lng : null
  );
  guardarZonaEnEstado(geoResult);

  // Liberar bloqueo antes de avanzar a siguiente pantalla
  if(verifyEl) verifyEl.classList.remove('ks-verify-busy');

  // Nómina USA (#448): solo para personas con bandera, interruptor prendido y checada
  // desde USA (o sin ubicación). Para todos los demás KioskoUSA.aplica() es false y el
  // flujo sigue EXACTAMENTE como hoy, sin red ni pantalla de más.
  if(window.KioskoUSA && window.KioskoUSA.aplica(K.seleccionado)){
    try{ if((await window.KioskoUSA.decidir(geoResult)) === 'tomado') return; }
    catch(e){ console.warn('[nomina-usa] falló el flujo USA, sigue el de hoy:', e && e.message); }
  }

  if(!geoResult.autorizado){
    mostrarModalGeo(geoResult);
    return;
  }

  // F1.5 Issue 1: candado hora mínima por geocerca (solo entrada)
  var horaCheck = validarHoraMinimaCheckin(geoResult.sitio, K.tipo);
  if(!horaCheck.ok){
    mostrarModalHoraMinima(horaCheck);
    return;
  }

  rutearPostGeo();
}

// ═══ SOs ═══
// En salida desde zona USA la lista es México + USA (K.sosUsa); fuera de USA, la de siempre.
function listaSOsActiva(){
  return (K.usaSalida && Array.isArray(K.sosUsa)) ? K.sosUsa : K.sos;
}

function searchSOs(q){
  const nq = normalize(q);
  const base = listaSOsActiva();
  const filtered = !nq ? base : base.filter(s =>
    normalize(s.name || s.nombre || '').includes(nq) ||
    normalize(s.cliente || '').includes(nq) ||
    normalize(s.num || '').includes(nq) ||
    normalize(s._empresa || '').includes(nq)
  );
  renderSOs(filtered);
}

function renderSOs(list){
  const el = document.getElementById('ksSOsList');
  if(!el) return;
  if(!list.length){
    el.innerHTML = '<div style="text-align:center;color:#666;padding:24px">Sin resultados</div>';
    return;
  }
  el.innerHTML = list.map(s => {
    var nombre  = s.name || s.nombre || '—';
    var cliente = s.cliente || '';
    var empresa = (K.usaSalida && s._empresa)
      ? '<span class="kiosk-so-empresa emp-'+ (s._company_id === 6 ? 'us' : 'mx') +'">'+ s._empresa +'</span>'
      : '';
    return '<div class="kiosk-so-card" onclick="selectSO('+s.id+')">'+
      '<div class="kiosk-so-name">'+empresa+nombre+'</div>'+
      (cliente ? '<div class="kiosk-so-cliente">'+cliente+'</div>' : '')+
    '</div>';
  }).join('');
}

function selectSO(id){
  var now = Date.now();
  if(now - _lastTap < 300) return;
  _lastTap = now;
  const so = listaSOsActiva().find(s => s.id === id);
  if(!so) return;
  K.soSeleccionada = so;
  K.bolsaSeleccionada = null;   // PR-2: elegir proyecto gana sobre la bolsa
  registrarAsistencia();
}

// ═══ B3 + Fase 1.5 P6: ruteo de salida (EL PLAN GANA) + perfil por departamento ═══
// TODOS los hooks son PRE-POST (Hallazgo #15): NO tocan registrarAsistencia (L~1000-1090).
function rutearPostGeo(){
  if(K.tipo === 'salida'){ iniciarSalida(); }
  else { K.soSeleccionada = null; registrarAsistencia(); }
}

function perfilEmpleado(emp){
  // Ruteo por DEPARTAMENTO (poblado en 34/34 empleados reales). La categoría de
  // nómina NO es un proxy fiable del comportamiento de checkout: está vacía en la
  // mayoría (27/34) y 'confianza' NO significa "no carga a proyectos" — Mateo (75)
  // y Felipe (112) son 'confianza' de CAMPO y sí cargan a proyecto. Ver Fase 1.5,
  // Parte 6. Parse defensivo del many2one.
  var d = emp && emp.department_id, dept = 0;
  if(Array.isArray(d)) dept = parseInt(d[0], 10) || 0;
  else if(d && typeof d === 'object' && d.id != null) dept = parseInt(d.id, 10) || 0;
  else if(typeof d === 'number' || typeof d === 'string') dept = parseInt(d, 10) || 0;
  if(dept === 3) return 'operativo';  // Operaciones (incl. supervisores de campo)
  if(dept === 6) return 'comercial';  // Comercial
  if(dept === 5 || dept === 9 || dept === 16 || dept === 18) return 'admin'; // Dir/Legal/RH/Admin
  return 'operativo'; // default y sin depto: fail-open al flujo de SO
}

// PR-2: bolsa (cuenta indirecta) DEFAULT del empleado, leída de
// x_studio_cuenta_indirecta_default (m2o account.analytic.account) que
// /kiosk/empleados agrega. Parse defensivo del many2one. Vacío = técnico de
// campo (siempre a proyecto). Ver Fase 1.5 Parte 10.
function parseBolsaDefault(emp){
  var v = emp && emp.x_studio_cuenta_indirecta_default;
  if(!v) return null;
  if(Array.isArray(v)) return { id: v[0], nombre: v[1] || ('Cuenta ' + v[0]) };
  if(typeof v === 'object' && v.id != null) return { id: v.id, nombre: v.name || v.nombre || ('Cuenta ' + v.id) };
  if(typeof v === 'number' || typeof v === 'string'){ var n = parseInt(v, 10); return n ? { id: n, nombre: 'Cuenta ' + n } : null; }
  return null;
}

// Zona USA: lista México + USA. La de México ya está en K.sos; la de USA se pide aquí
// con tope de 12 s. Si no llega, la SO deja de ser obligatoria y se avisa: obligar a
// elegir de una lista incompleta es obligar a mentir.
async function cargarCatalogoUsa(){
  K.sosUsa = null; K.soObligatoria = false; K.sosUsaMotivo = null;
  var companyMx = parseInt(localStorage.getItem('ops_kiosk_company_id') || '1', 10);
  var listaUs = null, error = null;
  try{
    listaUs = await Promise.race([
      window.OdooKiosk.getSOsCompania(6),
      new Promise(function(_, rej){ setTimeout(function(){ rej(new Error('TIMEOUT_12S')); }, 12000); })
    ]);
  } catch(e){ error = (e && e.message) || String(e); }
  // OJO: no inyectar company_id en la lista MX — combinarCatalogos necesita saber si el
  // SERVIDOR trae la empresa para detectar que ignora el company_id.
  var mx = K.sos || [];
  if(error){
    var soloMx = window.ZonaUSA.combinarCatalogos(mx, [], companyMx);
    K.sosUsa = soloMx.lista; K.soObligatoria = false; K.sosUsaMotivo = 'CATALOGO_USA_ERROR: ' + error;
  } else {
    var r = window.ZonaUSA.combinarCatalogos(mx, listaUs, companyMx);
    K.sosUsa = r.lista; K.soObligatoria = r.obligatoria; K.sosUsaMotivo = r.motivo;
  }
  if(K.sosUsaMotivo) console.warn('[ZONA-USA] SO no obligatoria:', K.sosUsaMotivo);
}

async function iniciarSalida(){
  var emp = K.seleccionado || {};
  K.usaSalida = !!(window.ZonaUSA && window.ZonaUSA.esZonaUsa({ zona: K.geoZona, pais: K.geoPais }));
  K.sosUsa = null; K.soObligatoria = false; K.sosUsaMotivo = null;
  K.perfilSalida = perfilEmpleado(emp);
  K.bolsaDefault = parseBolsaDefault(emp);   // PR-2: bolsa default del empleado (o null = técnico)
  K.bolsaSeleccionada = null;
  K.bolsaExpandido = false;
  K.planSO = null;
  K.planExpandido = false;

  // ═══ EL PLAN GANA SOBRE EL PERFIL (Fase 1.5, Parte 6) ═══
  // Consultamos el plan del día SIEMPRE, para TODOS los perfiles (incl. admin),
  // ANTES de decidir el flujo. Si el plan trae proyecto → banner CON PLAN sin
  // importar el perfil (arregla el caso Mateo: supervisor de campo con plan cuyo
  // checkout se ruteaba como admin y saltaba el modal). El costo es 1 llamada extra
  // getPlanDia en checkouts de admin (~5/día). Estado 1 CARGANDO mientras responde;
  // timeout defensivo 6s. Hooks PRE-POST (Hallazgo #15): NO tocan registrarAsistencia.
  K.planLoading = true;
  showScreen('ks-project');
  var settled = false;
  var timer = setTimeout(function(){
    if(settled) return;
    settled = true;
    console.warn('[kiosk] getPlanDia timeout 6s → sin plan');
    K.planSO = null;
    Promise.resolve(catalogoUsa).catch(function(){}).then(function(){
      K.planLoading = false;
      resolverSalidaSinPlan();
    });
  }, 6000);
  var catalogoUsa = K.usaSalida ? cargarCatalogoUsa() : null;
  try{
    var r = await window.OdooKiosk.getPlanDia(emp.id);
    if(settled) return;   // el timeout ya resolvió; ignorar respuesta tardía
    settled = true;
    clearTimeout(timer);
    var rr = Array.isArray(r) ? r[0] : r;
    if(rr && rr.plan && rr.so_id){
      K.planSO = { id: rr.so_id, nombre: rr.so_nombre || ('SO ' + rr.so_id) };
    }
  } catch(e){
    if(settled) return;
    settled = true;
    clearTimeout(timer);
    /* sin plan / error → resolver por perfil, no bloquea */
  }
  if(catalogoUsa){ try{ await catalogoUsa; } catch(e){} }
  K.planLoading = false;
  if(K.planSO){
    renderProjectScreen();    // Estado 2 CON PLAN — banner confirmar/cambiar (todos los perfiles)
  } else {
    resolverSalidaSinPlan();  // sin plan → ramifica por perfil
  }
}

// SIN PLAN (PR-2): el DEFAULT DEL EMPLEADO (bolsa) manda sobre la inferencia por
// perfil. Prioridad de fuentes = plan del día > selección manual > default del
// empleado. Aquí ya no hay plan, así que:
//  - con bolsa default → banner "Tu bolsa: X" (confirmar / elegir proyecto).
//  - sin bolsa default (técnicos de campo) → lista de proyectos + candado blando → W1.
// Fallback de rollout: si el empleado aún NO trae el campo default (bolsaDefault
// null y no es técnico), se usa el perfil de PR-1 (admin registra "—").
function resolverSalidaSinPlan(){
  // Zona USA con catálogo completo: la SO es obligatoria → directo a la lista,
  // sin bolsa ni "sin proyecto", para cualquier perfil (incluido admin).
  if(K.usaSalida && K.soObligatoria){
    K.bolsaExpandido = true;
    renderProjectScreen();
    var inputUsa = document.getElementById('ksSoSearch');
    if(inputUsa){ inputUsa.value = ''; searchSOs(''); }
    return;
  }
  if(K.usaSalida){
    // Catálogo USA no disponible: se conserva el flujo de hoy, con la lista que sí hay.
    var inputUsa2 = document.getElementById('ksSoSearch');
    if(inputUsa2){ inputUsa2.value = ''; }
  }
  if(K.bolsaDefault){
    renderProjectScreen();    // Estado CON BOLSA (banner) — no infiere por depto
    return;
  }
  // Sin bolsa: técnicos → lista de proyectos. Fallback de rollout: admin sin campo → "—".
  if(K.perfilSalida === 'admin'){
    K.soSeleccionada = null;
    registrarAsistencia();
    return;
  }
  renderProjectScreen();      // Estado SIN PLAN — buscador + lista + "sin proyecto"
}

// ks-project: 3 estados mutuamente excluyentes (CARGANDO / CON PLAN / SIN PLAN).
// Solo un contenedor visible a la vez → nunca hay dos caminos activos ni se puede
// teclear/elegir durante la carga (le ganaba al pre-llenado).
function renderProjectScreen(){
  var loadingEl = document.getElementById('ksProjectLoading');
  var planEl    = document.getElementById('ksProjectPlan');
  var listEl    = document.getElementById('ksProjectListWrap');
  if(!loadingEl || !planEl || !listEl) return;

  // Estado 1: CARGANDO — solo el mensaje; buscador/lista/sin-proyecto ocultos
  if(K.planLoading){
    loadingEl.style.display = '';
    planEl.style.display    = 'none';
    listEl.style.display    = 'none';
    planEl.innerHTML = '';
    return;
  }
  loadingEl.style.display = 'none';

  // Estado 2: CON PLAN (colapsado) — banner + "Confirmar" como única acción visible
  if(K.planSO && !K.planExpandido){
    planEl.style.display = '';
    listEl.style.display = 'none';
    planEl.innerHTML =
      '<div class="ksp-plan-banner">'+
        '<div class="ksp-plan-label">📋 Tu plan de hoy</div>'+
        '<div class="ksp-plan-name">'+ (K.planSO.nombre || '') +'</div>'+
        '<button onclick="confirmarPlanSO()" class="ksp-plan-confirm">✔ Confirmar este proyecto</button>'+
      '</div>'+
      '<button onclick="expandirListaSO()" class="ksp-plan-cambiar">¿Trabajaste en otro proyecto? Cámbialo aquí</button>';
    return;
  }

  // Estado 2b: CON BOLSA (sin plan, empleado con bolsa default) — banner bolsa +
  // opción de elegir proyecto si ese día trabajó en uno.
  if(K.bolsaDefault && !K.bolsaExpandido && !(K.usaSalida && K.soObligatoria)){
    planEl.style.display = '';
    listEl.style.display = 'none';
    planEl.innerHTML =
      '<div class="ksp-plan-banner">'+
        '<div class="ksp-plan-label">🗂️ Tu bolsa</div>'+
        '<div class="ksp-plan-name">'+ (K.bolsaDefault.nombre || '') +'</div>'+
        '<button onclick="confirmarBolsa()" class="ksp-plan-confirm">✔ Confirmar</button>'+
      '</div>'+
      '<button onclick="expandirListaBolsa()" class="ksp-plan-cambiar">¿Trabajaste en un proyecto? Elígelo aquí</button>';
    return;
  }

  // Estado 3: SIN PLAN / lista expandida — buscador + lista + escape (bolsa o "sin proyecto")
  planEl.style.display = 'none';
  listEl.style.display = '';
  searchSOs((document.getElementById('ksSoSearch') || {}).value || '');
  renderNoSOButton();
}

// Escape dentro de la lista (candado BLANDO). Un empleado CON bolsa siempre puede
// volver a su bolsa; un técnico (sin bolsa) puede registrar sin proyecto (→ W1).
function renderNoSOButton(){
  var el = document.getElementById('ksProjectNoSO');
  if(!el) return;
  var html = '';
  if(K.usaSalida){
    html += K.soObligatoria
      ? '<div class="ksp-usa-aviso">🇺🇸 Estás checando en USA: elige la SO (de México o de USA) en la que trabajaste.</div>'
      : '<div class="ksp-usa-aviso warn">🇺🇸 Estás en USA, pero la lista de SO de USA no cargó. Elige una SO si la ves; si no, regístralo como siempre y avisa a tu supervisor.</div>';
    if(K.soObligatoria){ el.innerHTML = html; return; }
  }
  if(K.bolsaDefault){
    html += '<button onclick="confirmarBolsa()" class="ksp-sinso-btn">← Registrar en mi bolsa: '+ (K.bolsaDefault.nombre || '') +'</button>';
  } else if(K.perfilSalida === 'operativo' || K.perfilSalida === 'comercial'){
    html += '<button onclick="registrarSinSO()" class="ksp-sinso-btn">Registrar salida sin proyecto</button>';
    if(K.perfilSalida === 'operativo'){
      html += '<div class="ksp-sinso-warn">⚠️ Sin proyecto tu salida no queda ligada a nada.</div>';
    }
  }
  el.innerHTML = html;
}

// Estado 2 → expandir a lista para elegir otro proyecto (oculta el banner: un solo camino).
function expandirListaSO(){
  K.planExpandido = true;
  renderProjectScreen();
  var input = document.getElementById('ksSoSearch');
  if(input){ input.value = ''; searchSOs(''); input.focus(); }
}

function confirmarPlanSO(){
  if(!K.planSO) return;
  K.soSeleccionada = { id: K.planSO.id, name: K.planSO.nombre };
  K.bolsaSeleccionada = null;   // proyecto gana → sin bolsa
  registrarAsistencia();
}

// PR-2: expandir de la bolsa a la lista de proyectos (por si ese día trabajó en uno).
function expandirListaBolsa(){
  K.bolsaExpandido = true;
  renderProjectScreen();
  var input = document.getElementById('ksSoSearch');
  if(input){ input.value = ''; searchSOs(''); input.focus(); }
}

// PR-2: confirmar la bolsa (default del empleado). Escribe cuenta indirecta, no proyecto.
function confirmarBolsa(){
  if(!K.bolsaDefault) return;
  if(K.usaSalida && K.soObligatoria) return;   // en zona USA la SO es obligatoria
  K.bolsaSeleccionada = { id: K.bolsaDefault.id, nombre: K.bolsaDefault.nombre };
  K.soSeleccionada = null;
  registrarAsistencia();
}

function registrarSinSO(){
  if(K.usaSalida && K.soObligatoria) return;   // en zona USA la SO es obligatoria
  // Candado BLANDO: se permite salir sin SO (con aviso para operativos)
  K.soSeleccionada = null;
  K.bolsaSeleccionada = null;
  registrarAsistencia();
}

// ═══ Captura de frame del webcam ═══
function captureFrame(videoEl){
  if(!videoEl || !videoEl.srcObject) return null;
  try{
    const canvas = document.createElement('canvas');
    canvas.width  = videoEl.videoWidth  || 320;
    canvas.height = videoEl.videoHeight || 240;
    canvas.getContext('2d').drawImage(videoEl, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.7).split(',')[1];
  } catch(e){
    console.warn('captureFrame error:', e);
    return null;
  }
}

// ═══ Registro de asistencia ═══
async function registrarAsistencia(){
  const videoEl = document.getElementById('ksCamera');
  const fotoB64 = captureFrame(videoEl);

  // Determinar tipo — viene de ks-tipo (K.tipo)
  const now = new Date();
  // FIX #1: Si hay flag de olvido-entrada activo, forzamos tipo a 'entrada'
  // porque el botón solo aplica a entradas (por diseño del flujo).
  var tipo = K.tipo || 'entrada';
  if(K.olvidoEntradaData){
    if(tipo !== 'entrada'){
      console.warn('[kiosk] olvido flag activo pero K.tipo=' + tipo + ', forzando a entrada');
    }
    tipo = 'entrada';
    K.tipo = 'entrada';   // también actualizar estado global
  }

  console.log('[kiosk:registrar] start', {
    tipo: tipo,
    k_tipo: K.tipo,
    hasOlvidoFlag: !!K.olvidoEntradaData,
    olvidoFlag: K.olvidoEntradaData
  });

  const tzEvento = window.ZonaUSA ? window.ZonaUSA.zonaHorariaLocal(now) : { tz: null, utc_offset_min: -now.getTimezoneOffset() };

  // Construir payload completo
  const payload = {
    empleado_id:        (K.seleccionado && K.seleccionado.id) || null,
    empleado_nombre:    (K.seleccionado && (K.seleccionado.name || K.seleccionado.nombre)) || '',
    so_id:              (K.soSeleccionada && K.soSeleccionada.id) || null,
    so_nombre:          (K.soSeleccionada && (K.soSeleccionada.name || K.soSeleccionada.nombre)) || '',
    cuenta_id:          (K.bolsaSeleccionada && K.bolsaSeleccionada.id) || null,   // PR-2: bolsa (cuenta indirecta) → checkin la escribe en x_studio_analytic_2
    cuenta_nombre:      (K.bolsaSeleccionada && K.bolsaSeleccionada.nombre) || '',
    tipo:               tipo,
    timestamp:          now.toISOString(),
    foto_b64:           fotoB64,
    lat:                (K.geo && K.geo.lat != null) ? K.geo.lat : null,
    lng:                (K.geo && K.geo.lng != null) ? K.geo.lng : null,
    geo_autorizada:     K.geoAutorizada !== false,
    geo_sitio:          K.geoSitio || null,
    geo_distancia:      K.geoDistancia || 0,
    geo_motivo:         K.geoMotivo || null,
    geo_status:         K.geoAutorizada !== false ? 'autorizado' : 'pendiente_aprobacion',
    // Zona región USA (2026-10-08). El servidor hoy los ignora (mitad tolerante del
    // contrato); ver issue del kiosko USA para el cambio del workflow que los guarda.
    geo_zona:           K.geoZona || null,          // 'sitio' | 'usa' | 'fuera' | 'sin_restriccion'
    geo_pais:           K.geoPais || null,          // 'US' | 'NO_US' | pais del sitio | null
    geo_region_error:   K.geoRegionError || null,
    tz_evento:          tzEvento.tz,                // zona IANA del dispositivo
    utc_offset_min:     tzEvento.utc_offset_min,    // desfase del dispositivo en el evento
    so_company_id:      (K.soSeleccionada && (K.soSeleccionada._company_id || null)) || null,
    so_empresa:         (K.soSeleccionada && (K.soSeleccionada._empresa || null)) || null,
    supervisor_id:      (K.seleccionado && K.seleccionado.manager_id)   || null,
    supervisor_nombre:  (K.seleccionado && K.seleccionado.manager_name) || null,
    // fts-suite#486: el servidor vuelve a verificar el PIN en la checada real.
    pin:                K.pin || undefined,
    dispositivo_id:     kioskDispositivoId(),
  };

  // Mostrar pantalla de confirmación inmediatamente
  showScreen('ks-confirm');

  // Botón "Terminado" deshabilitado mientras procesamos (evita que el
  // usuario salga de ks-confirm durante el await del checkin y se pierda
  // el mensaje de "Check-in + Incidencia creadas").
  var btnTerm = document.getElementById('btnTerminado');
  var btnSpin = document.getElementById('btnTerminadoSpinner');
  var btnText = document.getElementById('btnTerminadoText');
  if(btnTerm){
    btnTerm.disabled = true;
    btnTerm.style.opacity = '0.6';
    btnTerm.style.cursor = 'not-allowed';
  }
  if(btnSpin) btnSpin.textContent = '⏳';
  if(btnText) btnText.textContent = 'Procesando...';

  const confirmTipo   = document.getElementById('confirm-tipo');
  const confirmNombre = document.getElementById('confirm-nombre');
  const confirmSO     = document.getElementById('confirm-so');
  const confirmHora   = document.getElementById('confirm-hora');
  const confirmGeo    = document.getElementById('confirm-geo');
  const confirmIcon   = document.getElementById('confirm-icon');

  if(confirmTipo){
    const confirmLabels = {
      entrada:        '🟢 ENTRADA',
      salida_comida:  '🍽️ SALIDA A COMER',
      regreso_comida: '🔄 REGRESO DE COMIDA',
      salida:         '🔴 SALIDA',
    };
    const entradaLike = (tipo === 'entrada' || tipo === 'regreso_comida');
    confirmTipo.textContent = confirmLabels[tipo] || tipo.toUpperCase();
    confirmTipo.className = 'kiosk-big-type ' + (entradaLike ? 'in' : 'out');
  }
  if(confirmNombre) confirmNombre.textContent = payload.empleado_nombre || '—';
  // PR-2 fix: si el checkout fue por BOLSA (cuenta indirecta) y no por proyecto,
  // mostrar la bolsa en vez de "—" (payload.so_nombre viene vacío en ese caso).
  if(confirmSO)     confirmSO.textContent     = payload.so_nombre
    ? (payload.so_empresa ? payload.so_empresa + ' · ' : '') + payload.so_nombre
    : (payload.cuenta_nombre ? '🗂️ Bolsa: ' + payload.cuenta_nombre : '—');
  if(confirmHora)   confirmHora.textContent   = now.toLocaleTimeString('es-MX');
  // fts-suite#486 + Hallazgo #15: la pantalla NO muestra éxito antes de que el servidor
  // conteste. Mientras tanto, ⏳ «Registrando…». La ✓ se pinta en pintarConfirmOk().
  function pintarConfirmOk(){
    if(confirmGeo){
      confirmGeo.innerHTML = payload.geo_autorizada
        ? '<span class="kiosk-geo-dot ok"></span>📍 ' + (payload.geo_sitio || 'Ubicación autorizada')
        : '<span class="kiosk-geo-dot warn"></span>⚠️ Pendiente aprobación supervisor';
    }
    if(confirmIcon){
      confirmIcon.textContent = payload.geo_autorizada ? '✓' : '⚠';
      confirmIcon.className   = payload.geo_autorizada ? 'kiosk-status-ok' : 'kiosk-status-err';
    }
  }
  if(confirmIcon){
    confirmIcon.textContent = '⏳';
    confirmIcon.className   = 'kiosk-status-wait';
  }
  if(confirmGeo) confirmGeo.innerHTML = '<span class="kiosk-geo-dot warn"></span>Registrando…';
  var counterEl = document.getElementById('ksReturnCounter');
  if(counterEl) counterEl.textContent = '';

  // Enviar a n8n (o solo log en demo)
  var checkinResp = null;
  var checkinOk   = true;
  if(!K.config.demoMode && K.config.n8nUrl){
    try{
      checkinResp = await window.OdooKiosk.registrarCheckin(payload);
      // Verificar candados del backend
      var r = Array.isArray(checkinResp) ? checkinResp[0] : checkinResp;
      console.log('[kiosk:registrar] checkin response', {
        success: r && r.success,
        accion_valida: r && r.accion_valida,
        attendance_id: r && r.attendance_id,
        checkinOk: checkinOk,
        hasOlvidoFlagAfterCheckin: !!K.olvidoEntradaData
      });
      if(r && r.accion_valida === false){
        var errMsg = r.error_msg || 'Error desconocido';
        mostrarErrorCandado(errMsg);
        // Si venía en flujo de olvido, no crear incidencia (spec: si checkin falla, no incidencia)
        clearOlvidoEntradaFlag('registrarAsistencia_candado');
        habilitarBotonTerminado();
        return;
      }
    } catch(e){
      console.warn('Error enviando a n8n:', e);
      checkinOk = false;
      // fts-suite#486 + Hallazgo #15: la checada NO llegó. Se dice en pantalla, sin ✓.
      if(confirmIcon){ confirmIcon.textContent = '✕'; confirmIcon.className = 'kiosk-status-err'; }
      if(confirmTipo){ confirmTipo.textContent = 'SIN CONFIRMAR'; confirmTipo.className = 'kiosk-big-type out'; }
      if(confirmGeo) confirmGeo.innerHTML = '<span class="kiosk-geo-dot warn"></span>El servidor no confirmó tu checada. Vuelve a checar: si ya había quedado, el kiosko te lo dice.';
      habilitarBotonTerminado();
      var _sp = document.getElementById('btnTerminadoSpinner'), _tx = document.getElementById('btnTerminadoText');
      if(_sp) _sp.textContent = '';
      if(_tx) _tx.textContent = 'Entendido';
      clearOlvidoEntradaFlag('registrarAsistencia_sin_red');
      return;
    }
  } else {
    console.log('[DEMO] Payload kiosk:', Object.assign({}, payload, { pin: payload.pin ? '****' : undefined, foto_b64: undefined }));
    checkinResp = { demo: true };
  }
  pintarConfirmOk();

  // ── Flujo olvido entrada: crear incidencia paralela ──
  console.log('[kiosk:registrar] pre-incidencia check', {
    checkinOk: checkinOk,
    hasOlvidoFlag: !!K.olvidoEntradaData,
    willCreateIncidencia: !!(checkinOk && K.olvidoEntradaData)
  });
  // FIX #2: guard mismatch eliminado — el FIX #1 garantiza que tipo sea
  // siempre 'entrada' cuando hay flag activo.
  // Diagnóstico: el flag DEBE sobrevivir hasta aquí si empezó activo
  console.log('[kiosk:registrar] flag check at incidencia point', {
    k_olvido: K.olvidoEntradaData,
    checkinOk: checkinOk,
    willFire: !!(checkinOk && K.olvidoEntradaData)
  });
  if(checkinOk && K.olvidoEntradaData){
    var incRes = await crearIncidenciaOlvidoEntrada(payload, checkinResp);
    mostrarConfirmacionOlvidoEntrada(payload, K.olvidoEntradaData, incRes);
    clearOlvidoEntradaFlag('registrarAsistencia_ok');
    habilitarBotonTerminado();
    return;   // evita autoReturn() estándar — el modal tiene su propio botón
  }

  // Habilitar botón "Terminado" antes del autoReturn (flujo normal sin olvido)
  habilitarBotonTerminado();

  // Contador visible + reset al terminar (o al click en "Terminado")
  autoReturn();
}

// UI de confirmación específica para flujo olvido-entrada
function mostrarConfirmacionOlvidoEntrada(payload, olvidoData, incRes){
  var horaActualCst = new Date().toLocaleTimeString('es-MX', { timeZone:'America/Monterrey', hour:'2-digit', minute:'2-digit' });
  var horaDeclarada = (olvidoData.hora_declarada_cst || '').slice(11, 16);

  var warn = '';
  if(incRes && !incRes.ok){
    warn = '<div style="background:#fff4d9;border:1px solid #e6d38a;border-radius:8px;padding:10px;margin:10px 0;font-size:12px;color:#7a5800">'+
      '⚠️ Tu check-in se registró pero no pudimos crear la incidencia. Avisa a sistemas.'+
    '</div>';
  }

  var modal = document.createElement('div');
  modal.id = 'modalConfirmOlvEnt';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px';
  modal.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:22px;max-width:400px;width:100%">'+
      '<h3 style="margin:0 0 10px;font-size:18px;color:#107C10">✅ Check-in registrado + Incidencia creada</h3>'+
      '<p style="font-size:14px;color:#333;margin:0 0 10px;line-height:1.6">'+
        'Tu check-in se registró a las <strong>' + horaActualCst + ' CST</strong> (hora actual).<br>'+
        'Declaraste haber llegado a las <strong>' + horaDeclarada + ' CST</strong>.'+
      '</p>'+
      '<p style="font-size:13px;color:#666;margin:0 0 12px;line-height:1.5">'+
        'Tu supervisor revisará la incidencia y te notificará cuando sea resuelta. '+
        'Puedes consultar el estado de tus incidencias en "Mi Perfil" (próximamente disponible).'+
      '</p>'+
      warn +
      '<button onclick="document.getElementById(\'modalConfirmOlvEnt\').remove();goHome()" style="width:100%;padding:14px;background:#107C10;color:#fff;border:none;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit">Entendido</button>'+
    '</div>';
  document.body.appendChild(modal);
}
window.mostrarConfirmacionOlvidoEntrada = mostrarConfirmacionOlvidoEntrada;

// ═══════ HISTORIAL ═══════
function searchHistorial(q){
  const lista = document.getElementById('hist-empleados');
  if(!lista) return;
  const nq = normalize(q||'');
  const filtrados = !nq ? K.empleados : K.empleados.filter(e => normalize(e.name||e.nombre||'').includes(nq));
  lista.innerHTML = filtrados.slice(0, 5).map(e => {
    const nombre = e.name || e.nombre || '';
    const cargo  = e.cargo || e.job_title || e.puesto || 'Técnico';
    const foto = e.foto || 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="%23f5f5f5"/><text x="50%" y="58%" text-anchor="middle" font-size="28" font-family="Inter,sans-serif" font-weight="700" fill="%23999">'+(nombre||'?').charAt(0)+'</text></svg>';
    return '<div class="kiosk-employee-card" onclick="mostrarHistorial('+e.id+')">'+
      '<img class="kiosk-employee-photo" src="'+foto+'" alt="">'+
      '<div><div class="kiosk-employee-name">'+nombre+'</div>'+
      '<div class="kiosk-employee-sub">'+cargo+'</div></div>'+
    '</div>';
  }).join('');
}

function abrirHistorialDirecto(){
  var emp = window._empleadoActual;
  if(!emp || !emp.id){
    // Sin empleado activo → ir a historial normal
    showScreen('ks-historial');
    return;
  }
  // Ir a historial y cargar directamente el empleado activo
  showScreen('ks-historial');
  // Ocultar búsqueda, mostrar historial directo
  var searchEl = document.getElementById('hist-search');
  var listaEl  = document.getElementById('hist-empleados');
  if(searchEl) searchEl.style.display = 'none';
  if(listaEl)  listaEl.style.display  = 'none';
  mostrarHistorial(emp.id);
}
window.abrirHistorialDirecto = abrirHistorialDirecto;

async function mostrarHistorial(empId){
  const emp = K.empleados.find(e => e.id === empId);
  if(!emp) return;

  K.histEmpleadoId = empId;

  // Reset rango UI a "hoy"
  const rangoDiv = document.getElementById('hist-rango');
  if(rangoDiv) rangoDiv.style.display = 'none';
  const btnHoy = document.getElementById('btn-hoy');
  const btnCustom = document.getElementById('btn-custom');
  if(btnHoy){ btnHoy.style.background='#0078D4'; btnHoy.style.color='#fff'; btnHoy.style.borderColor='#0078D4'; }
  if(btnCustom){ btnCustom.style.background='#fff'; btnCustom.style.color='#666'; btnCustom.style.borderColor='#e0e0e0'; }

  document.getElementById('hist-empleados').style.display = 'none';
  document.getElementById('hist-search').style.display = 'none';
  document.getElementById('hist-content').style.display = 'block';
  document.getElementById('hist-foto').src = emp.foto || '';
  document.getElementById('hist-nombre').textContent = emp.name || emp.nombre || '';
  document.getElementById('hist-fecha').textContent = new Date().toLocaleDateString('es-MX', {
    weekday:'long', day:'numeric', month:'long', year:'numeric'
  });
  document.getElementById('hist-horas').textContent = 'Cargando…';
  document.getElementById('hist-eventos').innerHTML = '';

  let eventos = [];
  let esDemo = false;

  if(!K.config.demoMode && K.config.n8nUrl){
    try{
      const res = await window.OdooKiosk.getAsistenciaHoy(empId);
      eventos = (res && res.eventos) || [];
    } catch(e){
      console.warn('Odoo no disponible, usando demo:', e);
      esDemo = true;
      eventos = generarEventosDemo(new Date());
    }
  } else {
    esDemo = true;
    eventos = generarEventosDemo(new Date());
  }

  const avisoDemo = document.getElementById('hist-demo-aviso');
  if(avisoDemo) avisoDemo.style.display = esDemo ? 'block' : 'none';

  document.getElementById('hist-horas').innerHTML = calcularResumen(eventos, new Date());
  document.getElementById('hist-eventos').innerHTML = eventos.map(renderEventoHistorial).join('') ||
    '<div style="text-align:center;color:#999;font-size:13px;padding:12px">Sin registros hoy</div>';
}

function generarEventosDemo(ahora){
  const h = ahora.getHours();
  const eventos = [];
  if(h >= 7)  eventos.push({ tipo:'entrada',         hora:'07:05', geo:'FTS Monterrey', status:'ok' });
  if(h >= 12) eventos.push({ tipo:'salida_comida',   hora:'12:02', geo:'FTS Monterrey', status:'ok' });
  if(h >= 12) eventos.push({ tipo:'regreso_comida',  hora:'12:38', geo:'FTS Monterrey', status:'ok' });
  if(h >= 17) eventos.push({ tipo:'salida',          hora:'17:10', geo:'FTS Monterrey', proyecto:'SO-11547 Nalco', status:'ok' });
  return eventos;
}

function calcularResumen(eventos, ahora){
  const entrada   = eventos.find(e => e.tipo === 'entrada');
  const salComida = eventos.find(e => e.tipo === 'salida_comida');
  const regComida = eventos.find(e => e.tipo === 'regreso_comida');
  const salida    = eventos.find(e => e.tipo === 'salida');

  if(!entrada) return '⏳ Sin registros hoy';

  const toMin = h => {
    const parts = h.split(':').map(Number);
    return parts[0] * 60 + parts[1];
  };
  const fmt = min => {
    const h = Math.floor(Math.abs(min) / 60);
    const m = Math.abs(min) % 60;
    return h + 'h ' + m + 'min';
  };

  const ahoraMin = ahora.getHours() * 60 + ahora.getMinutes();
  const entMin = toMin(entrada.hora);
  const scMin  = salComida ? toMin(salComida.hora) : null;
  const rcMin  = regComida ? toMin(regComida.hora) : null;
  const saMin  = salida    ? toMin(salida.hora)    : ahoraMin;

  let efectivas = 0;
  if(scMin && rcMin){
    efectivas = (scMin - entMin) + (saMin - rcMin);
  } else if(scMin){
    efectivas = scMin - entMin;
  } else {
    efectivas = saMin - entMin;
  }

  const comida = (scMin && rcMin) ? (rcMin - scMin) : 0;
  const LIMITE = 576; // 9.6 hrs en minutos
  const extra = Math.max(0, efectivas - LIMITE);
  const faltan = Math.max(0, LIMITE - efectivas);

  return '⏱ <b>Efectivas:</b> ' + fmt(efectivas) + '<br>' +
    '🍽️ <b>Comida:</b> ' + fmt(comida) + '<br>' +
    '⚡ <b>Extra:</b> ' + (extra > 0
      ? '<span style="color:#107C10">' + fmt(extra) + '</span>'
      : '0h 0min <span style="color:#999;font-size:11px">(faltan ' + fmt(faltan) + ')</span>') +
    (!salida ? '<br>🔄 <span style="color:#0078D4">Turno en curso</span>' : '');
}

function renderEventoHistorial(ev){
  const colores = {
    entrada:        '#107C10',
    salida_comida:  '#f39c12',
    regreso_comida: '#0078D4',
    salida:         '#D83B01'
  };
  const labels = {
    entrada:        '🟢 Entrada',
    salida_comida:  '🍽️ Salida a comer',
    regreso_comida: '🔄 Regreso de comida',
    salida:         '🔴 Salida'
  };
  const color = colores[ev.tipo] || '#666';

  // Badge geo
  let geoBadge = '';
  if(ev.geo_autorizada === false){
    geoBadge = '<span style="background:#FFF2CC;color:#BF8F00;border-radius:4px;padding:2px 6px;font-size:11px">⚠️ Geo fuera de zona</span>';
  } else if(ev.geo_autorizada === true){
    geoBadge = '<span style="background:#E2EFDA;color:#107C10;border-radius:4px;padding:2px 6px;font-size:11px">✅ Geo OK</span>';
  }

  // Badge aprobación supervisor
  let aprobBadge = '';
  if(ev.requiere_aprobacion){
    if(ev.aprobado){
      aprobBadge = '<span style="background:#E2EFDA;color:#107C10;border-radius:4px;padding:2px 6px;font-size:11px">✅ Aprobado</span>';
    } else {
      aprobBadge = '<span style="background:#FFE8E8;color:#D83B01;border-radius:4px;padding:2px 6px;font-size:11px">⏳ Pendiente supervisor</span>';
    }
  }

  // Fecha si es rango (no solo hoy)
  const hoyStr = new Date().toLocaleDateString('es-MX');
  const fechaStr = (ev.fecha && ev.fecha !== hoyStr)
    ? '<span style="color:#999;font-size:11px;margin-right:6px">'+ev.fecha+'</span>'
    : '';

  const badgesRow = (geoBadge || aprobBadge)
    ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">'+geoBadge+aprobBadge+'</div>'
    : '';

  return '<div style="background:#fff;border:1px solid #e0e0e0;border-left:4px solid '+color+';border-radius:10px;padding:12px 14px;margin-bottom:4px">'+
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">'+
      '<span style="font-weight:600;font-size:14px">'+(labels[ev.tipo]||ev.tipo)+'</span>'+
      '<span style="font-weight:700;font-size:16px;color:'+color+'">'+fechaStr+(ev.hora||'--:--')+'</span>'+
    '</div>'+
    '<div style="font-size:12px;color:#666;line-height:1.8">'+
      '📍 '+(ev.geo||ev.sitio||'—')+
      (ev.proyecto ? '<br>📋 '+ev.proyecto : '')+
      (ev.motivo   ? '<br>📝 Motivo: '+ev.motivo : '')+
    '</div>'+
    badgesRow+
  '</div>';
}

// ═══ Rango de fechas en historial ═══
function setRangoHoy(){
  const rangoDiv = document.getElementById('hist-rango');
  if(rangoDiv) rangoDiv.style.display = 'none';
  const btnHoy = document.getElementById('btn-hoy');
  const btnCustom = document.getElementById('btn-custom');
  if(btnHoy){ btnHoy.style.background='#0078D4'; btnHoy.style.color='#fff'; btnHoy.style.borderColor='#0078D4'; }
  if(btnCustom){ btnCustom.style.background='#fff'; btnCustom.style.color='#666'; btnCustom.style.borderColor='#e0e0e0'; }
  if(K.histEmpleadoId){
    mostrarHistorial(K.histEmpleadoId);
  }
}

function setRangoCustom(){
  const rango = document.getElementById('hist-rango');
  rango.style.display = 'block';

  const hoy = new Date();
  const hace7 = new Date();
  hace7.setDate(hoy.getDate() - 7);

  document.getElementById('hist-hasta').value = hoy.toISOString().split('T')[0];
  document.getElementById('hist-desde').value = hace7.toISOString().split('T')[0];

  const btnCustom = document.getElementById('btn-custom');
  const btnHoy = document.getElementById('btn-hoy');
  if(btnCustom){ btnCustom.style.background='#0078D4'; btnCustom.style.color='#fff'; btnCustom.style.borderColor='#0078D4'; }
  if(btnHoy){ btnHoy.style.background='#fff'; btnHoy.style.color='#666'; btnHoy.style.borderColor='#e0e0e0'; }
}

async function buscarRango(){
  const desde = document.getElementById('hist-desde').value;
  const hasta = document.getElementById('hist-hasta').value;
  if(!desde || !hasta) return;

  document.getElementById('hist-horas').textContent = 'Cargando…';
  document.getElementById('hist-eventos').innerHTML = '';

  let eventos = [];
  let esDemo = false;

  if(!K.config.demoMode && K.config.n8nUrl){
    try{
      const res = await window.OdooKiosk.getAsistenciaRango(K.histEmpleadoId, desde, hasta);
      eventos = (res && res.eventos) || [];
    } catch(e){
      console.warn('Odoo no disponible (rango), usando demo:', e);
      esDemo = true;
      eventos = generarEventosDemoRango(desde, hasta);
    }
  } else {
    esDemo = true;
    eventos = generarEventosDemoRango(desde, hasta);
  }

  const avisoDemo = document.getElementById('hist-demo-aviso');
  if(avisoDemo) avisoDemo.style.display = esDemo ? 'block' : 'none';

  document.getElementById('hist-horas').innerHTML =
    '<b>'+eventos.length+'</b> registros del '+desde+' al '+hasta;

  document.getElementById('hist-eventos').innerHTML = eventos.length
    ? eventos.map(renderEventoHistorial).join('')
    : '<p style="color:#999;text-align:center;padding:12px">Sin registros en este período</p>';
}

function generarEventosDemoRango(desde, hasta){
  const eventos = [];
  const d = new Date(desde);
  const h = new Date(hasta);
  while(d <= h){
    const fecha = d.toLocaleDateString('es-MX', { day:'2-digit', month:'2-digit', year:'numeric' });
    eventos.push(
      { tipo:'entrada',        hora:'07:05', fecha, geo:'FTS Monterrey', geo_autorizada:true },
      { tipo:'salida_comida',  hora:'12:00', fecha, geo:'FTS Monterrey', geo_autorizada:true },
      { tipo:'regreso_comida', hora:'12:32', fecha, geo:'FTS Monterrey', geo_autorizada:true },
      { tipo:'salida',         hora:'17:10', fecha, geo:'FTS Monterrey', geo_autorizada:true, proyecto:'SO-11547 Nalco' }
    );
    d.setDate(d.getDate() + 1);
  }
  return eventos;
}

function autoReturn(){
  let remaining = 4;
  const el = document.getElementById('ksReturnCounter');
  if(el) el.textContent = 'Regresando en '+remaining+'…';
  K.autoReturnInterval = setInterval(() => {
    remaining--;
    if(el) el.textContent = 'Regresando en '+remaining+'…';
    if(remaining <= 0){
      clearInterval(K.autoReturnInterval);
      K.autoReturnInterval = null;
      terminarYHome();
    }
  }, 1000);
}

// ═══ Heartbeat conexión ═══
function updateConnStatus(){
  const el = document.getElementById('ksConnStatus');
  if(!el) return;
  if(K.config.demoMode || !K.config.n8nUrl){
    el.textContent = 'MODO DEMO';
    return;
  }
  // Hotfix 20260520: reflejar también estado runtime, no solo K.config.demoMode
  if(K.empleadosState === 'error' || K.sosState === 'error'){
    el.textContent = '⚠️ sin conexión';
  } else if(K.empleadosState === 'loading' || K.sosState === 'loading'){
    el.textContent = 'conectando…';
  } else {
    el.textContent = 'conectado';
  }
}

// ═══ Init ═══
async function initKiosk(){
  // Cargar config pública (siempre — las geolocations pueden cambiar)
  try{
    var res = await fetch(
      'https://api.github.com/repos/yinyo1/fts-suite/contents/shared/public-config.json?ref=main&t=' + Date.now(),
      { cache:'no-store', headers: { 'Accept': 'application/vnd.github.v3.raw' } }
    );
    if(!res.ok) throw new Error('HTTP ' + res.status);
    var pub = await res.json();
    if(pub.n8n_url && !localStorage.getItem('ops_n8n_url'))
      localStorage.setItem('ops_n8n_url', pub.n8n_url);
    if(pub.odoo_url && !localStorage.getItem('ops_odoo_url'))
      localStorage.setItem('ops_odoo_url', pub.odoo_url);
    if(pub.demo_mode !== undefined && !localStorage.getItem('ops_demo_mode'))
      localStorage.setItem('ops_demo_mode', pub.demo_mode ? '1' : '0');
    if(pub.geolocations && pub.geolocations.length > 0){
      localStorage.setItem('ops_kiosk_geolocations', JSON.stringify(pub.geolocations));
      localStorage.setItem('ops_geo_sync_timestamp', new Date().toISOString());
      console.log('[GEO] Sincronizado:', pub.geolocations.length, 'sitios');
    }
    // Zona región USA: public-config manda. Ausente = encendido (default ON).
    var zu = pub.zonas_region && pub.zonas_region.usa;
    localStorage.setItem('ops_kiosk_zona_usa', (zu && zu.activo === false) ? '0' : '1');
  } catch(e){
    console.error('[GEO] Error sync:', e.message);
  }

  K.config = loadKioskConfig();
  tick(); setInterval(tick, 1000);
  updateConnStatus();

  // fts-chats#28 · Camino nuevo: sin sesión de equipo no hay kiosko (la lista de empleados ya no
  // sale sin token). Camino viejo (github.io): esto no hace nada y el kiosko sigue como hoy.
  if(!(K.config.demoMode || !K.config.n8nUrl) && window.SesionEquipo){
    await window.SesionEquipo.asegurar({ titulo: 'Kiosko FTS' });
  }

  await loadEmpleados();
  await loadSOs();

  // Cargar modelos de face-api en background — feature opcional, NO bloqueante.
  // Si el CDN responde 404 / red caída / face-api.js no cargó, desactivamos la
  // feature en runtime (K.faceReady=false + K.config.faceEnabled=false) para
  // que los call sites downstream salten verificación facial sin crashear el
  // flow de checkin. Loading de empleados/SOs ya corrió arriba.
  // (Fix 21-may-2026: previene regresión si vuelve a fallar cualquier CDN.)
  if(K.config.faceEnabled && window.FaceVerify && typeof window.FaceVerify.loadFaceModels === 'function'){
    try{
      await window.FaceVerify.loadFaceModels();
      K.faceReady = true;
      console.log('✅ Modelos faciales listos');
    } catch(e){
      console.warn('[face] modelos NO disponibles, feature desactivada en runtime:', e && e.message || e);
      K.faceReady = false;
      K.config.faceEnabled = false;
    }
  } else {
    K.faceReady = false;
  }
}

// ═══════ ESTADO EMPLEADO ═══════
async function fetchEstadoEmpleado(empleadoId){
  var n8nUrl = localStorage.getItem('ops_n8n_url') || 'https://primary-production-5c3c.up.railway.app';
  try{
    var res = await n8nFetch('/webhook/kiosk/estado-empleado', { empleado_id: empleadoId });
    return res;
  } catch(e){
    console.warn('[Kiosk] fetchEstadoEmpleado falló:', e.message);
    return null;
  }
}

function horasADisplay(horas){
  if(horas == null || horas < 0) return '0:00';
  var h = Math.floor(horas);
  var m = Math.round((horas - h) * 60);
  return h + ':' + String(m).padStart(2, '0');
}

async function mostrarEstadoEmpleado(empleado){
  showScreen('ks-estado');

  // Mostrar spinner animado mientras se consulta estado
  var _spinEl  = document.getElementById('ksSpinner');
  var _emojiEl = document.getElementById('ksIconEmoji');
  if(_spinEl)  _spinEl.style.display  = 'block';
  if(_emojiEl) _emojiEl.style.display = 'none';

  // Limpiar botón de acción rápida (mitad derecha del card) durante spinner
  var _accionEl = document.getElementById('ksAccionRapida');
  if(_accionEl) _accionEl.innerHTML = '';

  var foto = empleado.foto
    || (empleado.image_128
        ? (empleado.image_128.startsWith('data:') ? empleado.image_128 : 'data:image/png;base64,' + empleado.image_128)
        : '');
  var nombre = empleado.name || empleado.nombre || '';

  document.getElementById('ksEstadoFoto').src = foto || '';
  document.getElementById('ksEstadoNombre').textContent = nombre;

  var ahora = new Date();
  document.getElementById('ksEstadoFecha').textContent = ahora.toLocaleDateString('es-MX', {
    weekday:'long', day:'numeric', month:'long', year:'numeric'
  });

  // Consultar estado en n8n
  var estado = await fetchEstadoEmpleado(empleado.id);

  // Ocultar spinner, volver al emoji
  if(_spinEl)  _spinEl.style.display  = 'none';
  if(_emojiEl) _emojiEl.style.display = 'inline';

  if(!estado){
    document.getElementById('ksEstadoCard').style.background = '#fff3cd';
    document.getElementById('ksIconEmoji').textContent = '⚠️';
    document.getElementById('ksEstadoTexto').textContent = 'Error al consultar estado. Intenta de nuevo.';
    document.getElementById('ksEstadoBotones').innerHTML =
      '<button onclick="showScreen(\'ks-search\')" style="background:#0078D4;color:#fff;border:none;padding:14px;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit">← Volver a buscar</button>';
    return;
  }

  window._estadoActual = estado;
  window._empleadoActual = empleado;

  // Horas
  var horasHoy = Math.max(0, estado.horas_hoy || 0);
  var horasRestantes = estado.horas_restantes != null ? Math.min(9.6, Math.max(0, estado.horas_restantes)) : 9.6;
  document.getElementById('ksHorasHoy').textContent = horasADisplay(horasHoy);
  document.getElementById('ksHorasRestantes').textContent = horasADisplay(horasRestantes);

  // Card de estado
  var card  = document.getElementById('ksEstadoCard');
  var icon  = document.getElementById('ksIconEmoji');
  var texto = document.getElementById('ksEstadoTexto');

  switch(estado.estado_actual){
    case 'sin_registro':
      card.style.background = '#f0f4ff';
      icon.textContent = '🔵';
      texto.textContent = 'Sin entrada registrada hoy';
      break;
    case 'activo':
      card.style.background = '#f0f9f0';
      icon.textContent = '🟢';
      texto.textContent = 'En jornada — llevas ' + horasADisplay(estado.horas_transcurridas) + ' hrs';
      break;
    case 'zona_gris':
      card.style.background = '#fff3cd';
      icon.textContent = '🟡';
      texto.textContent = 'Entrada sin salida registrada';
      break;
    case 'error_critico':
      card.style.background = '#ffe8e8';
      icon.textContent = '🔴';
      texto.textContent = 'Checkeo sin salida (+24 hrs)';
      break;
    default:
      card.style.background = '#f5f5f5';
      icon.textContent = '❓';
      texto.textContent = estado.estado_actual || 'Estado desconocido';
  }

  // Grid de horas solo visible durante jornada activa
  var horasGrid = document.getElementById('ksHorasGrid');
  if(horasGrid){
    horasGrid.style.display = (estado.estado_actual === 'activo') ? 'flex' : 'none';
  }

  // Aviso (subtexto pequeño debajo del card de estado — estilo sutil)
  var alertaDiv = document.getElementById('ksEstadoAlerta');
  if(estado.alerta_nivel === 'advertencia'){
    alertaDiv.style.display = 'block';
    alertaDiv.style.background = 'transparent';
    alertaDiv.style.border = 'none';
    alertaDiv.style.fontSize = '13px';
    alertaDiv.style.color = '#666';
    alertaDiv.style.padding = '4px 8px 8px';
    alertaDiv.innerHTML = '⚠️ Llevas ' + horasADisplay(estado.horas_transcurridas) + ' hrs desde tu última entrada. ¿Olvidaste checar salida?';
  } else if(estado.alerta_nivel === 'critico'){
    alertaDiv.style.display = 'block';
    alertaDiv.style.background = 'transparent';
    alertaDiv.style.border = 'none';
    alertaDiv.style.fontSize = '13px';
    alertaDiv.style.color = '#666';
    alertaDiv.style.padding = '4px 8px 8px';
    alertaDiv.innerHTML = '⛔ Debes resolver tu registro anterior antes de poder checar hoy.';
  } else {
    alertaDiv.style.display = 'none';
  }

  // Historial rápido (todos los registros con scroll)
  var histDiv = document.getElementById('ksHistorialRapido');
  if(estado.historial && estado.historial.length > 0){
    var html = '<p style="font-size:12px;color:#666;margin:0 0 8px">Últimas checadas:</p>';
    var useScroll = estado.historial.length > 0;
    html += '<div style="border:1px solid #e0e0e0;border-radius:8px;padding:4px;' +
      (useScroll ? 'max-height:220px;overflow-y:auto;-webkit-overflow-scrolling:touch;' : '') + '">';
    estado.historial.forEach(function(r){
      var ciStr = (r.check_in || '').replace(' ', 'T');
      if(ciStr && ciStr.indexOf('Z') === -1 && ciStr.indexOf('+') === -1) ciStr += 'Z';
      var ci = new Date(ciStr);
      var coStr = r.check_out ? (r.check_out.replace(' ', 'T')) : '';
      if(coStr && coStr.indexOf('Z') === -1 && coStr.indexOf('+') === -1) coStr += 'Z';
      var co = coStr ? new Date(coStr) : null;
      html += '<div style="display:grid;grid-template-columns:auto 1fr 1fr auto;gap:6px;padding:8px 10px;background:#f8f9fa;border-radius:8px;margin-bottom:4px;font-size:12px;align-items:center">' +
        '<span>' + (r.es_nocturno ? '🌙' : '☀️') + (r.es_sospechoso ? '⚠️' : '') + '</span>' +
        '<span style="color:#333">' + ci.toLocaleDateString('es-MX', { weekday:'short', day:'numeric', month:'short' }) + '</span>' +
        '<span style="color:#0078D4">' + ci.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' }) + ' → ' + (co ? co.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' }) : '⏳') + '</span>' +
        '<span style="color:#666;font-size:11px">' + (r.horas ? r.horas.toFixed(1) + 'h' : '—') + '</span>' +
      '</div>';
    });
    html += '</div>';
    histDiv.innerHTML = html;
  } else {
    histDiv.innerHTML = '';
  }

  // Botones dinámicos
  renderEstadoBotones(estado);
}

function renderEstadoBotones(estado){
  var botonesDiv = document.getElementById('ksEstadoBotones');

  // Cleanup: remover botón legacy inyectado (ya no se usa — Resolver está en #ksAccionRapida)
  var oldResolverBtn = document.getElementById('ksResolverBtn');
  if(oldResolverBtn) oldResolverBtn.remove();

  // Botón de acción PRINCIPAL en la mitad derecha del card de estado
  var accionDiv = document.getElementById('ksAccionRapida');
  if(accionDiv){
    switch(estado.estado_actual){
      case 'sin_registro':
        accionDiv.innerHTML = '<button onclick="iniciarCheckin(\'entrada\')" style="background:#107C10;color:#fff;border:none;padding:14px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;width:100%">✅ Registrar<br>Entrada</button>';
        break;
      case 'activo':
        accionDiv.innerHTML = '<button onclick="iniciarCheckin(\'salida\')" style="background:#D83B01;color:#fff;border:none;padding:14px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;width:100%">🚪 Checar<br>Salida</button>';
        break;
      case 'zona_gris':
        accionDiv.innerHTML = '<button onclick="resolverZonaGris(\'turno\')" style="background:#0078D4;color:#fff;border:none;padding:14px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;width:100%">🌙 Seguí<br>en turno</button>';
        break;
      case 'error_critico':
        accionDiv.innerHTML = '<button onclick="resolverErrorCritico()" style="background:#D83B01;color:#fff;border:none;padding:14px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;width:100%">🔴 Resolver<br>ahora</button>';
        break;
      default:
        accionDiv.innerHTML = '';
    }
  }

  // Botones SECUNDARIOS (alternativos) en ksEstadoBotones — sin duplicar la acción principal
  var html = '';

  switch(estado.estado_actual){
    case 'sin_registro':
      // Principal (Registrar Entrada) ya en #ksAccionRapida → sólo el alternativo
      html = '<button onclick="olvideChecarEntrada()" style="background:#f0f4ff;color:#0078D4;border:1px solid #0078D4;padding:14px;border-radius:12px;font-size:14px;font-weight:500;cursor:pointer;font-family:inherit;line-height:1.35">⏰ Llegué pero olvidé checar entrada<br><span style="font-size:11px;color:#7a5800;font-weight:600">[requiere aprobación]</span></button>';
      break;
    case 'activo':
      // F1 v3: botón directo "Olvidé checar salida" durante jornada activa.
      // Reutiliza resolverZonaGris('olvide') → mostrarModalOlvideCheckout (validado en Parte 6a).
      html = '<button onclick="resolverZonaGris(\'olvide\')" ' +
             'style="background:#fff5f0;color:#D83B01;border:1px solid #D83B01;' +
                    'padding:14px;border-radius:12px;font-size:14px;font-weight:500;' +
                    'cursor:pointer;font-family:inherit;line-height:1.35">' +
             '❌ Salí pero olvidé checar salida<br>' +
             '<span style="font-size:11px;color:#7a5800;font-weight:600">[crea solicitud de aprobación]</span>' +
             '</button>';
      // FASE 3 (Salida a Comer) sigue desactivada hasta que se implemente.
      break;
    case 'zona_gris':
      // Principal (Seguí en turno) ya en #ksAccionRapida → sólo el alternativo
      html = '<button onclick="resolverZonaGris(\'olvide\')" style="background:#f0f0f0;color:#333;border:1px solid #ccc;padding:14px;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit">❌ Olvidé checar salida</button>';
      break;
    case 'error_critico':
      // Principal (Resolver) ya en #ksAccionRapida → no hay alternativo
      break;
  }

  // Siempre historial completo al final
  html += '<button onclick="abrirHistorialDirecto()" style="background:transparent;color:#0078D4;border:1px solid #0078D4;padding:12px;border-radius:12px;font-size:14px;cursor:pointer;margin-top:4px;font-family:inherit">📋 Ver historial completo</button>';

  botonesDiv.innerHTML = html;
}

// Stubs — implementar lógica completa después
function iniciarCheckin(tipo){
  // Idem selectTipo: el flag de olvido-entrada solo aplica a 'entrada'.
  if (tipo !== 'entrada') clearOlvidoEntradaFlag('tipo_change');
  K.tipo = tipo;
  var labels = { entrada:'🟢 Entrada', salida_comida:'🍽️ Salida a comer', regreso_comida:'🔄 Regreso de comida', salida:'🔴 Salida' };
  var tipoLabel = document.getElementById('ks-verify-tipo');
  if(tipoLabel) tipoLabel.textContent = labels[tipo] || tipo;
  // Poblar nombre en PIN screen
  var emp = window._empleadoActual || K.seleccionado;
  if(emp){
    var pinNombreEl = document.getElementById('ksPinNombre');
    if(pinNombreEl) pinNombreEl.textContent = '👷 ' + (emp.name || emp.nombre || '');
  }
  showScreen('ks-verify');
  startCamera();
}

function resolverZonaGris(opcion){
  var estado = window._estadoActual;
  var empleado = window._empleadoActual;

  if(opcion === 'turno'){
    // Seguí en turno → checar salida ahora (checkout normal)
    iniciarCheckin('salida');
  } else if(opcion === 'olvide'){
    // Olvidé checar salida → modal para declarar hora estimada
    mostrarModalOlvideCheckout(estado, empleado);
  }
}

function resolverErrorCritico(){
  var estado = window._estadoActual;
  var empleado = window._empleadoActual;
  var horas = (estado && estado.horas_transcurridas) || 0;
  // F1.5 Issue 2 fix: si la huérfana es >=16h, dispara el flujo de checkin entrada
  // normal — el workflow a7mEjjdwIzzvomXs detecta la huérfana en Code - Analizar
  // candados y ejecuta auto-rescate (cierra a 9.6h, marca TAG, crea incidencia
  // auto_cierre_pendiente). Como UMBRAL_ERROR_CRITICO en backend es 24h, en la
  // práctica todos los casos error_critico califican; el if es salvaguarda si
  // algún día se relaja ese umbral.
  if (horas >= 16) {
    iniciarCheckin('entrada');
    return;
  }
  // Fallback: modal manual F1.1 (caso teórico 14-16h, raro)
  mostrarModalOlvideCheckout(estado, empleado);
}

// ═══════ MODAL OLVIDÉ CHECKOUT ═══════
function mostrarModalOlvideCheckout(estado, empleado){
  var regAbierto = estado && estado.registro_abierto;
  var checkInStr = (regAbierto && regAbierto.check_in) || '';
  var checkInFecha = '??', checkInHora = '??:??';
  if (checkInStr) {
    // Odoo envía check_in en UTC sin Z. Forzar interpretación UTC y convertir a CST (UTC-6) para display.
    var checkInUTC = new Date(checkInStr.replace(' ', 'T') + 'Z');
    if (!isNaN(checkInUTC.getTime())) {
      var pad = function(n) { return String(n).padStart(2, '0'); };
      var cstMs = checkInUTC.getTime() - 6 * 3600 * 1000;
      var cstDate = new Date(cstMs);
      checkInFecha = cstDate.getUTCFullYear() + '-' + pad(cstDate.getUTCMonth() + 1) + '-' + pad(cstDate.getUTCDate());
      checkInHora = pad(cstDate.getUTCHours()) + ':' + pad(cstDate.getUTCMinutes());
    }
  }

  var modal = document.createElement('div');
  modal.id = 'modalOlvideCheckout';
  modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:9999;padding:24px';

  modal.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:24px;max-width:340px;width:100%">'+
      '<h3 style="margin:0 0 8px;font-size:18px">❌ Olvidé checar salida</h3>'+
      '<p style="font-size:13px;color:#666;margin:0 0 16px;line-height:1.5">'+
        'Tu entrada registrada fue el <strong>' + checkInFecha + '</strong> a las <strong>' + checkInHora + '</strong>.<br>¿A qué hora fue tu salida real?'+
      '</p>'+
      '<div style="margin-bottom:16px">'+
        '<label style="font-size:13px;color:#333;font-weight:600;display:block;margin-bottom:6px">Hora estimada de salida:</label>'+
        '<input type="time" id="horaEstimadaSalida" style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:16px;box-sizing:border-box;font-family:inherit">'+
      '</div>'+
      '<div style="margin-bottom:14px">'+
        '<label style="font-size:13px;color:#333;font-weight:600;display:block;margin-bottom:6px">Tu PIN:</label>'+
        '<input type="password" id="pinOlvideCheckout" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:18px;letter-spacing:6px;box-sizing:border-box;font-family:inherit">'+
      '</div>'+
      '<div style="margin-bottom:14px">'+
        '<label style="font-size:13px;color:#333;font-weight:600;display:block;margin-bottom:6px">Motivo (obligatorio):</label>'+
        '<textarea id="motivoOlvideCheckout" placeholder="Ej: Se me olvidó checar al salir..." style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:14px;box-sizing:border-box;height:80px;resize:none;font-family:inherit"></textarea>'+
        '<div style="font-size:11px;color:#888;margin-top:4px">Mínimo 10 caracteres.</div>'+
      '</div>'+
      '<div id="errOlvideCheckout" style="color:#D83B01;font-size:12px;min-height:16px;margin-bottom:8px"></div>'+
      '<div style="display:flex;gap:10px">'+
        '<button onclick="document.getElementById(\'modalOlvideCheckout\').remove();if(window._empleadoActual)mostrarEstadoEmpleado(window._empleadoActual)" style="flex:1;padding:12px;background:#f0f0f0;color:#333;border:1px solid #ccc;border-radius:10px;font-size:14px;cursor:pointer;font-family:inherit">Cancelar</button>'+
        '<button id="btnGuardarOlvideCheckout" onclick="confirmarOlvideCheckout()" style="flex:2;padding:12px;background:#D83B01;color:#fff;border:none;border-radius:10px;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">💾 Guardar y resolver</button>'+
      '</div>'+
    '</div>';

  document.body.appendChild(modal);
}
window.mostrarModalOlvideCheckout = mostrarModalOlvideCheckout;

// F1 fix (#urgente-F1): validaciones simétricas a continuarOlvidoEntrada
// + bug medianoche en construcción del checkoutEstimado + captura geo defensiva.
async function confirmarOlvideCheckout(){
  var horaInput   = document.getElementById('horaEstimadaSalida');
  var motivoInput = document.getElementById('motivoOlvideCheckout');
  var errDiv      = document.getElementById('errOlvideCheckout');
  var btnGuardar  = document.getElementById('btnGuardarOlvideCheckout');
  if(!horaInput || !motivoInput || !errDiv) {
    alert('Modal corrupto. Recarga la página.');
    return;
  }

  errDiv.textContent = '';

  // ── VALIDACIÓN 1: campos no vacíos ──
  if(!horaInput.value){
    errDiv.textContent = '⚠️ Indica la hora estimada de salida.';
    return;
  }
  var motivo = (motivoInput.value || '').trim();
  if(!motivo){
    errDiv.textContent = '⚠️ Indica el motivo del olvido.';
    return;
  }

  // ── VALIDACIÓN 2: motivo ≥10 chars (paridad con continuarOlvidoEntrada) ──
  if(motivo.length < 10){
    errDiv.textContent = '⚠️ El motivo debe tener al menos 10 caracteres. Sé específico.';
    return;
  }

  // ── VALIDACIÓN 2b: PIN (fts-chats#28 · el servidor lo exige para crear la incidencia) ──
  var pinInput = document.getElementById('pinOlvideCheckout');
  var pinOlvido = pinInput ? String(pinInput.value || '').trim() : '';
  if(!/^[0-9]{4}$/.test(pinOlvido)){
    errDiv.textContent = '⚠️ Escribe tu PIN de 4 dígitos.';
    return;
  }

  // ── VALIDACIÓN 3: hay registro abierto con check_in ──
  var estado   = window._estadoActual;
  var empleado = window._empleadoActual;
  var regAbierto = estado && estado.registro_abierto;
  if(!regAbierto || !regAbierto.check_in){
    errDiv.textContent = '⚠️ No se detecta entrada abierta. Refresca la pantalla.';
    return;
  }

  // ── VALIDACIÓN 4: parsear hora declarada y construir candidato ──
  var hhmm = horaInput.value.split(':').map(Number);
  var hh = hhmm[0], mm = hhmm[1];
  if(isNaN(hh) || isNaN(mm)){
    errDiv.textContent = '⚠️ Hora inválida.';
    return;
  }

  // check_in viene de Odoo en UTC sin Z. Forzar interpretación UTC.
  var checkInDate = new Date(String(regAbierto.check_in).replace(' ', 'T') + 'Z');
  if (isNaN(checkInDate.getTime())) {
    errDiv.textContent = '⚠️ Fecha de check-in no parseable.';
    return;
  }

  // Construir candidato: hora HH:MM en CST (UTC-6, Monterrey sin DST).
  var checkInCST = new Date(checkInDate.getTime() - 6 * 3600 * 1000);
  var candidatoCST = new Date(checkInCST);
  candidatoCST.setUTCHours(hh, mm, 0, 0);

  // ── VALIDACIÓN 5: bug medianoche — si candidato CST < check_in CST,
  //    asumir día siguiente (turno nocturno cruza medianoche). ──
  if (candidatoCST.getTime() < checkInCST.getTime()) {
    candidatoCST.setUTCDate(candidatoCST.getUTCDate() + 1);
  }

  // Convertir candidato CST → UTC para comparar contra NOW (todas en UTC vía getTime()).
  var candidatoUTC = new Date(candidatoCST.getTime() + 6 * 3600 * 1000);
  var ahoraUTC = new Date();

  // ── VALIDACIÓN 6: no puede ser futura (60s tolerancia) ──
  if (candidatoUTC.getTime() > ahoraUTC.getTime() + 60000) {
    errDiv.textContent = '⚠️ La hora de salida no puede ser en el futuro.';
    return;
  }

  // ── VALIDACIÓN 7: no más de 12 h atrás respecto a NOW ──
  if (ahoraUTC.getTime() - candidatoUTC.getTime() > 12 * 3600 * 1000) {
    errDiv.textContent = '⚠️ La salida fue hace más de 12 horas. Contacta a tu supervisor para registrarla manualmente.';
    return;
  }

  // ── VALIDACIÓN 8: turno duración razonable (≤24h) ──
  if (candidatoUTC.getTime() - checkInDate.getTime() > 24 * 3600 * 1000) {
    errDiv.textContent = '⚠️ La duración del turno parece incorrecta (>24h). Verifica la hora.';
    return;
  }

  // ── CAPTURA GEO defensiva (no bloquea si falla) ──
  var geoData = null;
  try {
    var pos = await new Promise(function(resolve, reject){
      if(!navigator.geolocation) return reject(new Error('no_geo_support'));
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        timeout: 5000, maximumAge: 60000, enableHighAccuracy: false
      });
    });
    geoData = {
      lat:          pos.coords.latitude,
      lng:          pos.coords.longitude,
      accuracy:     pos.coords.accuracy,
      captured_at:  new Date().toISOString()
    };
  } catch(geoErr){
    geoData = {
      error:       (geoErr && geoErr.message) || 'no_disponible',
      captured_at: new Date().toISOString()
    };
  }

  // ── Disable botón mientras envía ──
  if(btnGuardar){
    btnGuardar.disabled = true;
    btnGuardar.textContent = '⏳ Guardando…';
  }

  // ── Cerrar modal y mostrar spinner en card de estado ──
  var m = document.getElementById('modalOlvideCheckout');
  if(m) m.remove();
  showScreen('ks-estado');
  document.getElementById('ksEstadoBotones').innerHTML = '';
  var spinEl  = document.getElementById('ksSpinner');
  var emojiEl = document.getElementById('ksIconEmoji');
  if(spinEl)  spinEl.style.display  = 'block';
  if(emojiEl) emojiEl.style.display = 'none';
  var textoEl = document.getElementById('ksEstadoTexto');
  if(textoEl) textoEl.textContent = 'Actualizando…';

  try{
    var attendanceId = (regAbierto && regAbierto.id) || null;
    // F1 v3: endpoint moderno con TAG de disputa Odoo. Schema HH:MM.
    var resCheckout = await n8nFetch('/webhook/incidencias/crear-olvido-checkout', {
      empleado_id:        empleado.id,
      attendance_id:      attendanceId,
      hora_propuesta_cst: horaInput.value,
      motivo:             motivo,
      pin:                pinOlvido,
      geolocation:        geoData,
      cliente_build:      KIOSK_BUILD || 'unknown'
    });
    var r = Array.isArray(resCheckout) ? resCheckout[0] : resCheckout;

    if(!r){
      mostrarErrorCandado('Sin respuesta del servidor');
      return;
    }
    if(r.success !== true || !r.id_interno){
      mostrarErrorCandado(r.mensaje || r.codigo || 'Error al registrar la salida');
      return;
    }

    mostrarEstadoEmpleado(empleado);

  } catch(e){
    console.error('ERROR confirmarOlvideCheckout:', e);
    alert('Error al procesar: ' + e.message);
    mostrarEstadoEmpleado(empleado);
  }
}
window.confirmarOlvideCheckout = confirmarOlvideCheckout;

// ═══════ MODAL ERROR CANDADO ═══════
function mostrarErrorCandado(errorMsg){
  var icono = '⚠️';
  var mensaje = errorMsg;

  if(errorMsg.indexOf('ZONA_GRIS:') === 0){
    icono = '🟡';
    var hrsZG = errorMsg.split(':')[1] || '';
    mensaje = 'Llevas ' + hrsZG.trim() + ' hrs desde tu última entrada.\n¿Olvidaste checar salida?';
  } else if(errorMsg.indexOf('ERROR_CRITICO:') === 0){
    icono = '🔴';
    var hrsEC = errorMsg.split(':')[1] || '';
    mensaje = 'Tienes una entrada sin salida de hace ' + hrsEC.trim() + ' horas.\nDebes resolver esto primero.';
  } else if(errorMsg.indexOf('zona autorizada') !== -1 || errorMsg.indexOf('zona') !== -1 && errorMsg.indexOf('fuera') !== -1){
    icono = '📍';
  } else if(errorMsg.indexOf('Ya tienes') !== -1){
    icono = 'ℹ️';
  }

  var modal = document.createElement('div');
  modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:9999;padding:24px';
  modal.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:24px;max-width:320px;width:100%;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,0.2)">' +
      '<div style="font-size:48px;margin-bottom:12px">' + icono + '</div>' +
      '<p style="font-size:15px;color:#333;line-height:1.5;margin:0 0 20px;white-space:pre-line">' + mensaje + '</p>' +
      '<button onclick="this.closest(\'[style*=fixed]\').remove();if(window._empleadoActual)mostrarEstadoEmpleado(window._empleadoActual);else showScreen(\'ks-search\')" style="background:#0078D4;color:#fff;border:none;padding:12px 32px;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;width:100%;font-family:inherit">Entendido</button>' +
    '</div>';
  document.body.appendChild(modal);
}
window.mostrarErrorCandado = mostrarErrorCandado;

window.fetchEstadoEmpleado   = fetchEstadoEmpleado;
window.mostrarEstadoEmpleado = mostrarEstadoEmpleado;
window.iniciarCheckin        = iniciarCheckin;
window.resolverZonaGris      = resolverZonaGris;
window.resolverErrorCritico  = resolverErrorCritico;

// ═══════ OLVIDÉ CHECAR ENTRADA — rediseño anti-abuso (#U1 Fase 1) ═══════
// Comportamiento nuevo:
// 1) Muestra advertencia + captura hora declarada + motivo ANTES del flujo.
// 2) Empleado hace check-in NORMAL (PIN + face + geo + SO) con hora ACTUAL.
// 3) Al terminar el checkin OK, se crea una incidencia paralela para que
//    el supervisor ajuste la hora si es procedente.
// Los campos hora/motivo viajan guardados en K.olvidoEntradaData y los
// consume registrarAsistencia() tras el POST del checkin.
function olvideChecarEntrada(){
  var empleado = window._empleadoActual;
  if(!empleado) return;

  // Default hora declarada: hace 1 hora (asume que llegó hace poco)
  var nowM1 = new Date(Date.now() - 60 * 60 * 1000);
  var pad = function(n){ return String(n).padStart(2,'0'); };
  var defaultDT =
    nowM1.getFullYear() + '-' + pad(nowM1.getMonth()+1) + '-' + pad(nowM1.getDate()) +
    'T' + pad(nowM1.getHours()) + ':' + pad(nowM1.getMinutes());

  var modal = document.createElement('div');
  modal.id = 'modalOlvideEntrada';
  modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px';
  modal.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:22px;max-width:400px;width:100%;max-height:92vh;overflow-y:auto">'+
      '<h3 style="margin:0 0 4px;font-size:18px">⚠️ Olvido de check-in de entrada</h3>'+
      '<div style="background:#fff4d9;border:1px solid #e6d38a;border-radius:10px;padding:12px;margin:10px 0 16px;font-size:13px;color:#7a5800;line-height:1.5">'+
        'Se realizará el check-in <strong>AHORA</strong> con la hora actual del sistema. '+
        'También se creará una incidencia que tu supervisor revisará para ajustar tu hora de entrada si es procedente.'+
        '<br><br>Deberás hacer las verificaciones normales (PIN, foto, geo, SO).'+
      '</div>'+
      '<div style="margin-bottom:14px">'+
        '<label style="font-size:12px;color:#333;font-weight:700;display:block;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.3px">¿A qué hora llegaste realmente?</label>'+
        '<input type="datetime-local" id="olvEntHoraDeclarada" value="'+defaultDT+'" style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:15px;box-sizing:border-box;font-family:inherit">'+
        '<div style="font-size:11px;color:#888;margin-top:4px">No puede ser futura ni más de 12 h atrás.</div>'+
      '</div>'+
      '<div style="margin-bottom:14px">'+
        '<label style="font-size:12px;color:#333;font-weight:700;display:block;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.3px">Explica por qué olvidaste checar (obligatorio)</label>'+
        '<textarea id="olvEntMotivo" placeholder="Ej: Celular sin batería, distracción, urgencia en sitio..." style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:14px;box-sizing:border-box;height:90px;resize:none;font-family:inherit"></textarea>'+
        '<div style="font-size:11px;color:#888;margin-top:4px">Mínimo 10 caracteres.</div>'+
      '</div>'+
      '<div id="olvEntErr" style="color:#D83B01;font-size:12px;min-height:16px;margin-bottom:8px"></div>'+
      '<div style="display:flex;gap:10px">'+
        '<button onclick="cancelarOlvidoEntrada()" style="flex:1;padding:12px;background:#f0f0f0;color:#333;border:1px solid #ccc;border-radius:10px;font-size:14px;cursor:pointer;font-family:inherit">Cancelar</button>'+
        '<button onclick="continuarOlvidoEntrada()" style="flex:2;padding:12px;background:#D83B01;color:#fff;border:none;border-radius:10px;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Continuar</button>'+
      '</div>'+
    '</div>';
  document.body.appendChild(modal);
}
window.olvideChecarEntrada = olvideChecarEntrada;

function cancelarOlvidoEntrada(){
  clearOlvidoEntradaFlag('cancelarOlvidoEntrada');
  var m = document.getElementById('modalOlvideEntrada');
  if(m) m.remove();
  if(window._empleadoActual) mostrarEstadoEmpleado(window._empleadoActual);
}
window.cancelarOlvidoEntrada = cancelarOlvidoEntrada;

function continuarOlvidoEntrada(){
  var horaInput   = document.getElementById('olvEntHoraDeclarada');
  var motivoInput = document.getElementById('olvEntMotivo');
  var errDiv      = document.getElementById('olvEntErr');
  if(!horaInput || !motivoInput || !errDiv) return;

  var hora   = horaInput.value;
  var motivo = (motivoInput.value || '').trim();
  errDiv.textContent = '';

  if(!hora){ errDiv.textContent = '⚠️ Indica la hora a la que llegaste.'; return; }
  if(motivo.length < 10){
    errDiv.textContent = '⚠️ El motivo debe tener al menos 10 caracteres.'; return;
  }

  // Validar rango: no futura, no más de 12 h atrás
  var horaMs = new Date(hora + ':00').getTime();
  if(isNaN(horaMs)){ errDiv.textContent = '⚠️ Hora inválida.'; return; }
  var nowMs  = Date.now();
  if(horaMs > nowMs + 60000){
    errDiv.textContent = '⚠️ La hora no puede ser futura.'; return;
  }
  if((nowMs - horaMs) > 12 * 3600 * 1000){
    errDiv.textContent = '⚠️ La hora no puede ser de hace más de 12 horas.'; return;
  }

  // Guardar para registrarAsistencia
  K.olvidoEntradaData = {
    hora_declarada_cst: hora.replace('T', ' ') + ':00',   // "YYYY-MM-DD HH:MM:SS"
    motivo: motivo
  };
  // FIX #3: forzar tipo ANTES de iniciar el checkin (cinturón + tirantes)
  K.tipo = 'entrada';

  // Cerrar modal y arrancar flujo normal de entrada
  var m = document.getElementById('modalOlvideEntrada');
  if(m) m.remove();
  iniciarCheckin('entrada');
}
window.continuarOlvidoEntrada = continuarOlvidoEntrada;

// Crea la incidencia paralela. Se llama desde registrarAsistencia() cuando
// el checkin regresa OK y K.olvidoEntradaData está presente.
async function crearIncidenciaOlvidoEntrada(payloadCheckin, respuestaCheckin){
  var data = K.olvidoEntradaData || {};
  // Extraer attendance_id si el backend lo devolvió
  var attId = null;
  try {
    var r = Array.isArray(respuestaCheckin) ? respuestaCheckin[0] : respuestaCheckin;
    attId = (r && (r.attendance_id || r.id || (r.data && r.data.attendance_id))) || null;
  } catch(e){}

  var body = {
    empleado_id:            payloadCheckin.empleado_id,
    empleado_nombre:        payloadCheckin.empleado_nombre,
    attendance_id_creado:   attId,
    hora_real_checkin_utc:  payloadCheckin.timestamp,
    hora_declarada_cst:     data.hora_declarada_cst,
    motivo:                 data.motivo,
    pin:                    payloadCheckin.pin,
    foto_base64:            payloadCheckin.foto_b64,
    geolocation: {
      lat:            payloadCheckin.lat,
      lng:            payloadCheckin.lng,
      sitio_detectado: payloadCheckin.geo_sitio
    }
  };

  console.log('[kiosk:incidencia] POST', {
    url: '/webhook/incidencias/crear-olvido-entrada',
    empleado_id: body.empleado_id,
    motivo_len: (body.motivo || '').length
  });

  // FIX #5: retry automático (2 intentos, 1s entre ellos)
  var intentos = 0;
  var maxIntentos = 2;
  var ultimoError = null;

  while(intentos < maxIntentos){
    intentos++;
    try {
      console.log('[kiosk:incidencia] intento', intentos, 'de', maxIntentos);
      var res = await n8nFetch('/webhook/incidencias/crear-olvido-entrada', body);
      console.log('[kiosk:incidencia] OK en intento', intentos, { response: res });
      return { ok: true, data: res, intentos: intentos };
    } catch(e) {
      console.error('[kiosk:incidencia] FAIL intento', intentos, {
        message: e && e.message,
        stack:   e && e.stack
      });
      ultimoError = e;
      if(intentos < maxIntentos){
        await new Promise(function(r){ setTimeout(r, 1000); });
      }
    }
  }
  return { ok: false, error: ultimoError && ultimoError.message, intentos: intentos };
}
window.crearIncidenciaOlvidoEntrada = crearIncidenciaOlvidoEntrada;

// Expose
window.showScreen = showScreen;
window.goHome = goHome;
window.searchEmpleados = searchEmpleados;
window.selectEmpleado = selectEmpleado;
window.addPin = addPin;
window.clearPin = clearPin;
window.backPin = backPin;
window.searchSOs = searchSOs;
window.selectSO = selectSO;
window.confirmarPlanSO = confirmarPlanSO;
window.registrarSinSO = registrarSinSO;
window.expandirListaSO = expandirListaSO;
window.confirmarBolsa = confirmarBolsa;
window.expandirListaBolsa = expandirListaBolsa;
window.selectTipo = selectTipo;
window.cancelarGeo = cancelarGeo;
window.confirmarGeo = confirmarGeo;
window.searchHistorial = searchHistorial;
window.mostrarHistorial = mostrarHistorial;
window.setRangoHoy = setRangoHoy;
window.setRangoCustom = setRangoCustom;
window.buscarRango = buscarRango;

document.addEventListener('DOMContentLoaded', initKiosk);
