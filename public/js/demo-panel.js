/*
 * Painel de demonstração: mostra em tempo real os eventos que entram no dataLayer.
 * Liga-se com ?demo=1 (fica ligado durante a sessão do separador) e desliga-se com ?demo=0.
 * Só serve para apresentações; não envia nada para lado nenhum.
 */
(function () {
  var KEY = 'dro_demo';
  var p = new URLSearchParams(location.search).get('demo');
  try {
    if (p === '1') sessionStorage.setItem(KEY, '1');
    if (p === '0') sessionStorage.removeItem(KEY);
    if (sessionStorage.getItem(KEY) !== '1') return;
  } catch (e) { if (p !== '1') return; }

  var cfg = window.APP_CONFIG || {};
  var demoCopy = cfg.copy && cfg.copy.demo;
  var LABEL = demoCopy ? demoCopy.labels : {
    view_item_list: 'Saw the plans',
    select_item: 'Chose a plan',
    begin_checkout: 'Started checkout',
    add_payment_info: 'Entered payment details',
    complete_payment: 'Payment completed → GA4 purchase · Google Ads conversion · Meta complete_payment',
    consent_ready: 'Cookie consent applied',
  };
  var LOG = 'dro_demo_log';
  function loadLog() { try { return JSON.parse(sessionStorage.getItem(LOG) || '[]'); } catch (e) { return []; } }
  function saveLog(l) { try { sessionStorage.setItem(LOG, JSON.stringify(l.slice(-30))); } catch (e) {} }
  if (p === '1' && /\/checkout$/.test(location.pathname)) saveLog([]); // nova demonstração
  var SKIP = { 'gtm.js': 1, 'gtm.dom': 1, 'gtm.load': 1, 'cmplz_event_statistics': 1, 'cmplz_event_marketing': 1 };

  var css = document.createElement('style');
  css.textContent =
    '.demo{position:fixed;right:16px;bottom:16px;width:min(380px,calc(100vw - 32px));max-height:60vh;overflow:auto;' +
    'background:#0c1b33;color:#e6edf7;border:1px solid #2a3b5c;border-radius:16px;box-shadow:0 16px 40px rgba(0,0,0,.35);' +
    'font:13px/1.45 "DM Sans",system-ui,sans-serif;z-index:2000}' +
    '.demo h4{margin:0;padding:12px 14px;border-bottom:1px solid #2a3b5c;font-size:13px;display:flex;justify-content:space-between;align-items:center}' +
    '.demo h4 button{background:none;border:0;color:#9fb0c8;cursor:pointer;font:inherit;padding:0 0 0 8px}' +
    '.demo.min ol{display:none}' +
    '.demo .demo-page{padding:6px 14px 2px;color:#4fd1a5;font-size:11px;text-transform:uppercase;letter-spacing:.06em}' +
    '.demo h4 span{color:#4fd1a5;font-weight:700;letter-spacing:.06em;text-transform:uppercase;font-size:11px}' +
    '.demo ol{list-style:none;margin:0;padding:6px 0}' +
    '.demo li{padding:8px 14px;border-bottom:1px solid #1a2a47;animation:demoIn .35s ease}' +
    '.demo li b{display:block;color:#fff}.demo code{color:#7fb6ff;font-size:12px}' +
    '.demo .kv{color:#9fb0c8;font-size:12px;margin-top:2px;word-break:break-all}' +
    '.demo .hot{background:linear-gradient(90deg,rgba(79,209,165,.18),transparent)}' +
    '@keyframes demoIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}';
  document.head.appendChild(css);

  var box = document.createElement('aside');
  box.className = 'demo';
  box.innerHTML = '<h4>' + (demoCopy ? demoCopy.title : 'Tracking events (dataLayer)') +
    ' <span>live <button type="button" aria-label="' + (demoCopy ? demoCopy.minimise : 'Minimise') + '">–</button></span></h4><ol></ol>';
  box.querySelector('button').addEventListener('click', function () {
    box.classList.toggle('min');
    this.textContent = box.classList.contains('min') ? '+' : '–';
    pad();
  });
  function pad() { document.body.style.paddingBottom = (box.offsetHeight + 32) + 'px'; }
  var list = box.querySelector('ol');

  function summary(e) {
    var ec = e.ecommerce || {};
    var bits = [];
    if (ec.transaction_id) bits.push('transaction_id: ' + ec.transaction_id);
    if (ec.value != null) bits.push('value: ' + ec.value + ' ' + (ec.currency || ''));
    if (e.plan_id) bits.push('plan: ' + e.plan_id);
    if (e.event_id) bits.push('event_id: ' + e.event_id);
    if (e.event === 'consent_ready') bits.push('statistics: ' + e.consent_statistics + ' · marketing: ' + e.consent_marketing);
    return bits.join(' · ');
  }

  var pageNames = demoCopy ? demoCopy.pages : { '/checkout': 'Checkout', '/success': 'Confirmation' };
  var PAGE = pageNames[location.pathname.replace(/^.*\//, '/')] || location.pathname;
  var log = loadLog();

  function header(text) {
    var h = document.createElement('li'); h.className = 'demo-page'; h.textContent = text; list.appendChild(h);
  }

  function render(e, fromLog) {
    if (!e || typeof e !== 'object' || !e.event || SKIP[e.event] || /^gtm\./.test(e.event)) return;
    // O consentimento só aparece uma vez na jornada.
    if (!fromLog && e.event === 'consent_ready' && log.some(function (x) { return x.event === 'consent_ready'; })) return;
    if (!fromLog) { log.push({ event: e.event, ecommerce: e.ecommerce, plan_id: e.plan_id, event_id: e.event_id, consent_statistics: e.consent_statistics, consent_marketing: e.consent_marketing, t: Date.now(), page: PAGE }); saveLog(log); }
    var li = document.createElement('li');
    if (e.event === 'complete_payment') li.className = 'hot';
    var t = new Date(fromLog ? e.t : Date.now()).toLocaleTimeString(cfg.locale || 'en-GB');
    li.innerHTML = '<b>' + (LABEL[e.event] || e.event) + '</b><code>' + e.event + '</code> <span class="kv">' + t + '</span>' +
      (summary(e) ? '<div class="kv"></div>' : '');
    if (summary(e)) li.querySelector('div').textContent = summary(e);
    list.appendChild(li);
    box.scrollTop = box.scrollHeight;
    pad();
  }

  function start() {
    document.body.appendChild(box);
    var last = null;
    log.forEach(function (e) {
      if (e.page !== last) { header(e.page); last = e.page; }
      render(e, true);
    });
    header(PAGE + ' (' + (demoCopy ? demoCopy.now : 'now') + ')');
    var dl = window.dataLayer = window.dataLayer || [];
    dl.forEach(function (e) { render(e); });
    var push = dl.push;
    dl.push = function () {
      var r = push.apply(dl, arguments);
      for (var i = 0; i < arguments.length; i++) render(arguments[i]);
      return r;
    };
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
