/* ═══ Conceptualizador · la orden en Odoo, a la vista (V1.66.1, fts-conceptualizador#50) ═══
 *
 *   · derivar(H): si el caso no trae su orden pero hay una acción `crear_borrador` HECHA con la orden releída de Odoo
 *     (`resultado.orden_id`), la orden del caso se toma de ahí (`caso.orden_derivada = true`). Nunca inventa una.
 *   · ligaOdoo(c) y ligaPdf(c): la orden y su PDF directo en Odoo, con la sesión de Odoo de la persona.
 *   · tarjeta(H, a): el borrador vigente a la vista: folio como liga, monto, estado y «Descargar PDF».
 *   · deshacerAplica(H, a) y tituloDeshacer(H, a): «↺ Deshacer» solo cuando hay una versión de antes a la cual regresar, y dice cuál.
 */
(function (G) {
  'use strict';
  var ODOO = 'https://serviciosfts.odoo.com';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (n) { return Number(n) > 0 ? Number(n) : 0; };

  function hechos(H) {
    return ((H && H.acciones) || []).filter(function (a) { return a.tipo === 'crear_borrador' && a.estado === 'hecha' && a.resultado && num(a.resultado.orden_id); })
      .sort(function (x, y) { return Number(x.id) - Number(y.id); });
  }
  /** La orden del caso: la de la base, o la de la última acción hecha con orden releída. Muta H.caso (una sola vez por hilo). */
  function derivar(H) {
    var c = H && H.caso; if (!c) return H;
    if (num(c.orden_id)) return H;
    var b = hechos(H).pop(); if (!b) return H;
    var r = b.resultado;
    c.orden_id = num(r.orden_id); c.orden_nombre = c.orden_nombre || r.orden_nombre || null;
    if (c.orden_subtotal == null && r.subtotal != null) c.orden_subtotal = r.subtotal;
    c.orden_derivada = true; c.orden_derivada_de = b.id;
    return H;
  }
  function empresa(c) { return num(c && c.empresa_id) || null; }
  /** La orden en Odoo, en la empresa del caso. */
  function ligaOdoo(c) {
    var id = num(c && c.orden_id); if (!id) return null;
    var e = empresa(c);
    return ODOO + '/odoo/sales/' + id + (e ? '?cids=' + e : '');
  }
  /** El PDF de la orden tal como está en Odoo (el reporte estándar de cotización). */
  function ligaPdf(c) {
    var id = num(c && c.orden_id); return id ? ODOO + '/report/pdf/sale.report_saleorder/' + id : null;
  }
  var EMP = { 1: 'FTS México', 6: 'FTS USA' };
  /** El impuesto que se nombra junto a un monto de orden: en USD (FTS USA) es sales tax, no IVA. */
  function impuesto(mon) { return String(mon || '').toUpperCase() === 'USD' ? ' + sales tax si aplica' : ' más IVA'; }
  function monto(r, c) {
    var v = r && r.subtotal != null ? Number(r.subtotal) : (c && c.orden_subtotal != null ? Number(c.orden_subtotal) : null);
    if (v == null || !isFinite(v)) return '';
    var mon = (r && r.moneda) || (c && c.moneda) || 'MXN';
    return (mon === 'MXN' ? '$' : mon + ' ') + v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + impuesto(mon);
  }
  /** El borrador vigente, a la vista. `opc.version` = su número de versión; `opc.puede` = la persona puede bajar el PDF. */
  function tarjeta(H, a, opc) {
    opc = opc || {}; var c = (H && H.caso) || {}, r = (a && a.resultado) || {};
    var so = r.orden_nombre || c.orden_nombre || 'la orden', lo = ligaOdoo({ orden_id: r.orden_id || c.orden_id, empresa_id: c.empresa_id });
    var est = r.estado === 'sent' || c.estado === 'enviada' ? 'Enviada al cliente' : 'Borrador en Odoo · todavía no se manda al cliente';
    var e = EMP[empresa(c)] || '';
    return '<div class="carta czo-orden" data-czo-orden="' + esc(r.orden_id || c.orden_id || '') + '">' +
      '<div class="czo-tit">' + (lo ? '<a href="' + esc(lo) + '" target="_blank" rel="noopener" data-czo-liga>' + esc(so) + ' ↗</a>' : '<b>' + esc(so) + '</b>') +
        (opc.version ? ' · versión ' + esc(opc.version) : '') + (monto(r, c) ? ' · ' + esc(monto(r, c)) : '') + '</div>' +
      '<p class="czo-sub">' + esc(est) + (e ? ' · ' + esc(e) : '') + (r.partner ? ' · ' + esc(r.partner) : '') + '</p>' +
      '<div class="acc czp-acc"><button type="button" class="boton si" data-czo-pdf="' + esc(r.orden_id || c.orden_id || '') + '"' + (opc.puede === false ? ' disabled' : '') + '>Descargar PDF</button>' +
        (lo ? '<a class="boton" href="' + esc(lo) + '" target="_blank" rel="noopener">Abrir en Odoo</a>' : '') + '</div></div>';
  }
  /** ¿Este «↺ Deshacer» regresa a algo? Solo si antes de la escritura de su trabajo ya había una orden hecha. */
  function deshacerAplica(H, a) {
    if (!(a && a.tipo === 'crear_borrador' && (a.datos || {}).deshacer === true)) return true;
    var L = hechos(H), t = Number(a.trabajo_id) || 0;
    var deEse = L.filter(function (x) { return Number(x.trabajo_id) === t; })[0];
    var corte = deEse ? Number(deEse.id) : Number(a.id);
    var antes = L.filter(function (x) { return Number(x.id) < corte; });
    if (!antes.length) return false;                                    // la orden nació en esa vuelta: no hay «como estaba»
    if (L.some(function (x) { return Number(x.id) > Math.max(corte, Number(a.id)); })) return false;   // ya se escribió otra versión después
    return true;
  }
  /** «↺ Deshacer · regresa SO… a la versión 2 (USD 1,000.00)». */
  function tituloDeshacer(H, a) {
    var L = hechos(H), t = Number(a.trabajo_id) || 0, deEse = L.filter(function (x) { return Number(x.trabajo_id) === t; })[0];
    var corte = deEse ? Number(deEse.id) : Number(a.id), antes = L.filter(function (x) { return Number(x.id) < corte; });
    var p = antes[antes.length - 1]; if (!p) return a.titulo;
    var c = (H && H.caso) || {}, so = p.resultado.orden_nombre || c.orden_nombre || 'la orden', m = monto({ subtotal: p.resultado.subtotal, moneda: p.resultado.moneda }, c).replace(/ (\+ sales tax si aplica|más IVA)$/, '');
    return '↺ Deshacer · regresa ' + so + ' a la versión ' + antes.length + (m ? ' (' + m + ')' : '');
  }
  /** Baja el PDF: por la suite cuando la base conoce la orden; si no (orden derivada) o la suite contesta SIN_ORDEN, directo de Odoo. */
  function bajarPdf(c, opc) {
    var directo = function () { var u = ligaPdf(c); if (u) G.open(u, '_blank', 'noopener'); return Promise.resolve({ ok: !!u, directo: true }); };
    if (c && c.orden_derivada) return directo();
    if (!(G.CzEnviar && G.CzEnviar.bajar)) return directo();
    return G.CzEnviar.bajar(c, opc).then(function (r) { return r && r.ok ? r : (r && r.error === 'SIN_ORDEN' ? directo() : r); });
  }
  var CSS = '.czo-orden .czo-tit{font-weight:600}.czo-orden .czo-tit a{color:inherit;text-decoration:underline}.czo-orden .czo-sub{margin:.2em 0 .5em;opacity:.8;font-size:.92em}' +
    '.czo-orden .acc{display:flex;gap:.5em;flex-wrap:wrap}.czo-orden a.boton{text-decoration:none;display:inline-flex;align-items:center}';
  function css() { if (G.document && !G.document.getElementById('czo-css')) { var s = G.document.createElement('style'); s.id = 'czo-css'; s.textContent = CSS; G.document.head.appendChild(s); } }
  G.CzOrden = { derivar: derivar, ligaOdoo: ligaOdoo, ligaPdf: ligaPdf, tarjeta: function (H, a, o) { css(); return tarjeta(H, a, o); }, deshacerAplica: deshacerAplica,
    tituloDeshacer: tituloDeshacer, bajarPdf: bajarPdf, impuesto: impuesto, _hechos: hechos };
})(typeof window !== 'undefined' ? window : globalThis);
