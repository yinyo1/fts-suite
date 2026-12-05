// ═══ FTS Suite — Sistema de autenticación central ═══
// Uso: window.FTSAuth.login(user, pass), .getSession(), .canAccess(mod, submod)

(function(){
  'use strict';

  const AUTH_FILE  = 'shared/users-suite.json';
  const AUTH_RAW   = 'https://raw.githubusercontent.com/yinyo1/fts-suite/main/' + AUTH_FILE;
  const SESSION_KEY = 'fts_session';
  const INACTIVITY_TIMEOUT = 30 * 60 * 1000; // 30 min

  // ─── Raíz de la suite, calculada en UN solo lugar ───
  // La suite se sirve en dos orígenes a la vez: yinyo1.github.io/fts-suite/ (GitHub Pages)
  // y la raíz de un dominio propio (Cloudflare Pages). La raíz sale de la URL de ESTE
  // archivo (<raíz>/shared/auth-suite.js), así no depende de cómo se llame la carpeta.
  // Respaldo, si el navegador no da currentScript: el prefijo /fts-suite/ o '/'.
  const SUITE_BASE = (function(){
    try {
      const src = document.currentScript && document.currentScript.src;
      const i = src ? src.lastIndexOf('/shared/auth-suite.js') : -1;
      if (i >= 0) return src.substring(0, i + 1);
    } catch(e){}
    const p = window.location.pathname, j = p.indexOf('/fts-suite/');
    return j >= 0 ? p.substring(0, j + '/fts-suite/'.length) : '/';
  })();

  // ─── Camino viejo / camino nuevo (fts-chats#28) ───
  // La raíz de arriba dice DÓNDE están los archivos. QUÉ reglas se usan (sesión de equipo y
  // token en cada llamada, o el comportamiento de hoy) se decide en UN solo lugar, por nombre
  // de host: shared/camino.js (window.FTSCamino). No duplicar esa decisión en ningún módulo.

  // ─── Hash SHA-256 con Web Crypto ───
  async function hashPassword(password){
    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(password));
    return Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2,'0'))
      .join('');
  }

  // ─── Cargar usuarios desde GitHub ───
  // Prefiere GitHub API autenticada (sin cache de Fastly) cuando hay token.
  // Cae a raw.githubusercontent.com con cache bust agresivo si no.
  async function loadUsers(){
    const token = localStorage.getItem('ops_github_token');
    try{
      // Intento 1: GitHub API autenticada — bypassa el CDN de Fastly
      if(token){
        const apiRes = await fetch(
          'https://api.github.com/repos/yinyo1/fts-suite/contents/' + AUTH_FILE + '?ref=main&t=' + Date.now(),
          { headers: {
              'Authorization': 'token ' + token,
              'Accept':        'application/vnd.github.v3+json'
          }}
        );
        if(apiRes.ok){
          const file = await apiRes.json();
          const cleanB64 = (file.content || '').replace(/\n/g, '');
          // decodeURIComponent(escape(...)) maneja UTF-8 desde base64
          const decoded = decodeURIComponent(escape(atob(cleanB64)));
          return JSON.parse(decoded);
        }
      }
      // Intento 2: raw.githubusercontent.com con cache bust por query string
      const raw = await fetch(
        AUTH_RAW + '?nocache=' + Math.random() + '&t=' + Date.now(),
        { cache: 'no-store' }
      );
      if(!raw.ok) return getDefaultUsers();
      return await raw.json();
    } catch(e){
      return getDefaultUsers();
    }
  }

  // Estructura de usuario:
  //   { id, username, password_hash, nombre, activo, vigencia,
  //     role: 'master' | 'admin' | 'user',
  //     modulos: 'all' | { [mod]: { acceso, submodulos:{...} } } }
  function getDefaultUsers(){
    return {
      users: [{
        id:            1,
        username:      'ftsmaster',
        password_hash: null,
        nombre:        'FTS Master',
        activo:        true,
        vigencia:      null,
        role:          'master',
        modulos:       'all'
      }]
    };
  }

  // ─── Login ───
  async function login(username, password){
    const data = await loadUsers();
    const user = (data.users || []).find(u => u.username === username);

    if(!user || !user.activo) return null;

    // Verificar vigencia
    if(user.vigencia){
      const hoy = new Date().toISOString().split('T')[0];
      if(hoy > user.vigencia) return null;
    }

    const hash = await hashPassword(password);

    // ftsmaster sin password_hash todavía: primer login
    if(user.role === 'master' && !user.password_hash){
      // Permitir que use un hash local si ya se configuró una vez
      const localHash = localStorage.getItem('fts_master_hash');
      if(localHash){
        if(hash === localHash){
          user.password_hash = localHash;
          return { user, firstLogin: false };
        }
        return null;
      }
      return { user, firstLogin: true, tempHash: hash };
    }

    if(hash !== user.password_hash) return null;
    return { user, firstLogin: false };
  }

  // ─── Sesión ───
  function setSession(user){
    const session = {
      userId:       user.id,
      username:     user.username,
      nombre:       user.nombre,
      role:         user.role,
      modulos:      user.modulos,
      loginTime:    Date.now(),
      lastActivity: Date.now()
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    resetInactivityTimer();
  }

  // ─── Puente: la cuenta personal (SuiteAuth) abre los módulos de la entrada anterior ───
  // fts-chats#28 (5-dic-2026). Quien entró con su cuenta personal (shared/login.html, JWT de
  // 8 h en localStorage.fts_suite_session) abre Operaciones, Seguridad, Ingeniería y PMO SIN
  // volver a entrar. Los permisos salen de los scopes del token, en espejo del árbol de módulos:
  //   <modulo>:acceso         → abre el módulo
  //   <modulo>:<submodulo>    → abre ese submódulo
  // suite:direccion abre los cuatro completos. La sesión de la entrada anterior, si existe,
  // MANDA (no se mezcla). El puente nunca da role 'master' ni modulos 'all': Config master y
  // Hatch (master, PAT y secretos) y Finanzas (login propio en el servidor) siguen pidiendo
  // su entrada. Solo actúa en páginas bajo esos cuatro módulos (moduloDeRuta); el lanzador
  // además lo apaga con window.FTS_SIN_PUENTE = true (decide por scopes, SUITE_TARJETAS).
  const SUITE_SESSION_KEY = 'fts_suite_session';
  const PUENTE_MODULOS = {
    operaciones: ['kiosk', 'dashboard', 'planeacion', 'incidencias', 'supervisor'],
    seguridad:   ['instructor', 'empleado', 'iperc'],
    ingenieria:  ['analisis_estructural'],
    pmo:         []
  };

  /** modulos (formato FTSAuth) a partir de los scopes del token; null si no abre ninguno. */
  function puenteModulos(scopes){
    scopes = Array.isArray(scopes) ? scopes : [];
    const dir = scopes.indexOf('suite:direccion') >= 0;
    const out = {};
    let alguno = false;
    Object.keys(PUENTE_MODULOS).forEach(function(mod){
      if(!dir && scopes.indexOf(mod + ':acceso') < 0) return;
      const subs = {};
      PUENTE_MODULOS[mod].forEach(function(sub){ subs[sub] = dir || scopes.indexOf(mod + ':' + sub) >= 0; });
      out[mod] = { acceso: true, submodulos: subs };
      alguno = true;
    });
    return alguno ? out : null;
  }

  // Solo dentro de los cuatro módulos. Fuera de ellos (lanzador, RH, Comercial, Mi Perfil…)
  // cada pantalla ya decide con SuiteAuth y su propia lógica: el puente no se mete ahí.
  function moduloDeRuta(){
    try{
      const base = new URL(SUITE_BASE, window.location.href).pathname;
      const p = window.location.pathname;
      if(p.indexOf(base) !== 0) return null;
      const m = p.substring(base.length).split('/')[0];
      return Object.prototype.hasOwnProperty.call(PUENTE_MODULOS, m) ? m : null;
    } catch(e){ return null; }
  }

  function sesionPuente(){
    if(window.FTS_SIN_PUENTE === true) return null;
    if(!moduloDeRuta()) return null;
    let s;
    try{ s = JSON.parse(localStorage.getItem(SUITE_SESSION_KEY) || 'null'); } catch(e){ return null; }
    if(!s || typeof s.token !== 'string' || !s.token || !s.exp) return null;
    if(Math.floor(Date.now() / 1000) >= Number(s.exp)) return null;
    const modulos = puenteModulos(s.scopes);
    if(!modulos) return null;
    const actor = String(s.actor || '').toLowerCase();
    return {
      userId:       null,
      username:     actor,
      nombre:       s.nombre || actor,
      role:         'user',
      modulos:      modulos,
      origen:       'cuenta_personal',
      empleado_id:  (typeof s.empleado_id === 'number') ? s.empleado_id : null,
      loginTime:    Date.now(),
      lastActivity: Date.now()
    };
  }

  function getSession(){
    const raw = localStorage.getItem(SESSION_KEY);
    if(!raw) return sesionPuente();
    let session;
    try{ session = JSON.parse(raw); } catch(e){ return null; }
    if(Date.now() - session.lastActivity > INACTIVITY_TIMEOUT){
      logout();
      return null;
    }
    return session;
  }

  function updateActivity(){
    const raw = localStorage.getItem(SESSION_KEY);
    if(!raw) return;
    let session;
    try{ session = JSON.parse(raw); } catch(e){ return; }
    session.lastActivity = Date.now();
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function logout(){
    // Cerrar sesión desde un módulo abierto por el puente cierra también la cuenta personal
    // (la persona pidió salir). Con sesión de la entrada anterior, solo se cierra ésa.
    const habiaVieja = !!localStorage.getItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    if(!habiaVieja && sesionPuente()){
      try{ localStorage.removeItem(SUITE_SESSION_KEY); } catch(e){}
    }
    if(window._inactivityTimer){
      clearTimeout(window._inactivityTimer);
      window._inactivityTimer = null;
    }
  }

  function resetInactivityTimer(){
    if(window._inactivityTimer) clearTimeout(window._inactivityTimer);
    // El puente no tiene los 30 min de inactividad: la cuenta personal vence a las 8 h por su token.
    if(!localStorage.getItem(SESSION_KEY)) return;
    window._inactivityTimer = setTimeout(function(){
      logout();
      // Redirigir al launcher raíz de la suite (vale en github.io/fts-suite/ y en la raíz de un dominio)
      window.location.href = SUITE_BASE + 'index.html';
    }, INACTIVITY_TIMEOUT);
  }

  function initActivityTracking(){
    ['click','keydown','touchstart','scroll'].forEach(function(ev){
      document.addEventListener(ev, function(){
        updateActivity();
        resetInactivityTimer();
      }, { passive:true });
    });
  }

  // ─── Control de acceso ───
  function canAccess(modulo, submodulo){
    const session = getSession();
    if(!session) return false;
    if(session.role === 'master') return true;
    if(session.modulos === 'all') return true;

    const mod = session.modulos && session.modulos[modulo];
    if(!mod || !mod.acceso) return false;
    if(!submodulo) return true;
    return mod.submodulos && mod.submodulos[submodulo] !== false;
  }

  function isMaster(){
    const session = getSession();
    return !!(session && session.role === 'master');
  }

  function isLoggedIn(){
    return !!getSession();
  }

  // ─── Auto-cargar config: pública + secrets cifrados ───
  // Paso 1: descarga URLs no-sensibles de public-config.json (sin password).
  // Paso 2: si hay password guardada, descifra ops-config.json con los secrets.
  async function autoLoadConfig(){
    // ── PASO 1 — Config pública (sin password) ──
    try{
      const PUBLIC_URL = 'https://raw.githubusercontent.com/yinyo1/fts-suite/main/shared/public-config.json?nocache=' + Math.random() + '&t=' + Date.now();

      const res = await fetch(PUBLIC_URL, { cache:'no-store' });
      if(res.ok){
        const pub = await res.json();
        if(pub.n8n_url) localStorage.setItem('ops_n8n_url', pub.n8n_url);
        if(pub.n8n_url) localStorage.setItem('n8n_url', pub.n8n_url);
        if(pub.odoo_url) localStorage.setItem('ops_odoo_url', pub.odoo_url);
        if(pub.odoo_url) localStorage.setItem('odoo_url', pub.odoo_url);
        if(pub.demo_mode !== undefined) localStorage.setItem('ops_demo_mode', pub.demo_mode ? '1' : '0');
        if(pub.demo_mode !== undefined) localStorage.setItem('demo_mode', String(pub.demo_mode));
        if(pub.geolocations && pub.geolocations.length > 0){
          localStorage.setItem('ops_kiosk_geolocations', JSON.stringify(pub.geolocations));
          localStorage.setItem('ops_geo_sync_timestamp', new Date().toISOString());
        }
        console.log('[FTSAuth] Config pública cargada');
      }
    } catch(e){
      console.warn('[FTSAuth] Config pública falló:', e.message);
    }

    // ── PASO 2 — Secrets cifrados (solo si hay password guardada) ──
    try{
      const password = localStorage.getItem('ops_sync_password');
      if(!password) return true; // OK, config pública ya se aplicó

      if(typeof ConfigSync === 'undefined') return true;

      const CONFIG_RAW = 'https://raw.githubusercontent.com/yinyo1/fts-suite/main/shared/ops-config.json?nocache=' + Math.random() + '&t=' + Date.now();

      const res2 = await fetch(CONFIG_RAW, { cache:'no-store' });
      if(!res2.ok) return true;

      const fileData = await res2.json();
      if(!fileData || !fileData.data) return true;

      await ConfigSync.load(password);
      console.log('[FTSAuth] Secrets cifrados cargados');
      return true;
    } catch(e){
      console.warn('[FTSAuth] Secrets falló:', e.message);
      return true; // No es error crítico
    }
  }

  // ─── Helper: cargar URLs públicas inmediatamente ───
  // Versión sincrónica (rápida) para usar al inicio de módulos
  // que necesitan ops_n8n_url antes de hacer requests.
  // No carga secrets cifrados — solo n8n_url, odoo_url, demo_mode.
  async function loadPublicConfig(){
    if(localStorage.getItem('ops_n8n_url')) return true; // Ya está configurado
    try{
      const res = await fetch(
        'https://raw.githubusercontent.com/yinyo1/fts-suite/main/shared/public-config.json?t=' + Date.now(),
        { cache:'no-store' }
      );
      if(!res.ok) return false;
      const pub = await res.json();
      if(pub.n8n_url)  localStorage.setItem('ops_n8n_url',  pub.n8n_url);
      if(pub.odoo_url) localStorage.setItem('ops_odoo_url', pub.odoo_url);
      if(pub.demo_mode !== undefined){
        localStorage.setItem('ops_demo_mode', pub.demo_mode ? '1' : '0');
      }
      if(pub.geolocations && pub.geolocations.length > 0){
        localStorage.setItem('ops_kiosk_geolocations', JSON.stringify(pub.geolocations));
      }
      console.log('[FTSAuth] Public config loaded');
      return true;
    } catch(e){
      console.warn('[FTSAuth] Public config falló:', e.message);
      return false;
    }
  }

  window.FTSAuth = {
    login, logout, setSession, getSession,
    canAccess, isMaster, isLoggedIn, puenteModulos,
    hashPassword, loadUsers, autoLoadConfig, loadPublicConfig,
    initActivityTracking, updateActivity, resetInactivityTimer
  };

  if(typeof autoLoadConfig === 'function'){
    autoLoadConfig().catch(e => console.warn('[FTSAuth] autoLoad:', e.message));
  }
})();
