/*
 * Consentimento (compatível com Complianz + Consent Mode v2), GTM, atribuição e dataLayer.
 * Carregar no <head>, logo a seguir a /config.js e antes de qualquer outro script.
 */
(function () {
  var cfg = window.APP_CONFIG || {};

  // 0) Tira do URL os parâmetros que o Stripe acrescenta no regresso (inclui o client_secret),
  //    antes de o GTM/GA4 lerem o page_location.
  (function () {
    var u = new URL(location.href);
    var changed = false;
    ['payment_intent', 'payment_intent_client_secret', 'setup_intent', 'setup_intent_client_secret']
      .forEach(function (k) { if (u.searchParams.has(k)) { u.searchParams.delete(k); changed = true; } });
    if (changed) history.replaceState(null, '', u.pathname + u.search + u.hash);
  })();

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;

  // 1) Consent Mode v2: tudo recusado por omissão, até haver escolha.
  gtag('consent', 'default', {
    ad_storage: 'denied',
    analytics_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    functionality_storage: 'granted',
    security_storage: 'granted',
    wait_for_update: 500,
  });
  gtag('set', 'ads_data_redaction', true);
  gtag('set', 'url_passthrough', true);

  // --- cookies ----------------------------------------------------------------
  function getCookie(name) {
    var m = document.cookie.match('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&') + '=([^;]*)');
    return m ? decodeURIComponent(m[1]) : null;
  }
  function cookieDomainAttr() {
    var d = (cfg.cookieDomain || '').replace(/^\./, '');
    if (!d) return '';
    var h = location.hostname;
    return h === d || h.endsWith('.' + d) ? '; domain=.' + d : '';
  }
  function setCookie(name, value, days) {
    var exp = new Date(Date.now() + days * 864e5).toUTCString();
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = name + '=' + encodeURIComponent(value) + '; expires=' + exp + '; path=/' +
      cookieDomainAttr() + '; SameSite=Lax' + secure;
  }

  // --- consentimento ----------------------------------------------------------
  // Usa os mesmos cookies do Complianz (cmplz_statistics / cmplz_marketing). Se o Complianz
  // do site principal gravar os cookies no domínio .doutoronline.pt, a escolha feita lá
  // vale aqui e o banner não volta a aparecer.
  function readConsent() {
    var stats = getCookie('cmplz_statistics');
    var mkt = getCookie('cmplz_marketing');
    var decided = getCookie('cmplz_banner-status') === 'dismissed' || stats !== null || mkt !== null;
    return { decided: decided, statistics: stats === 'allow', marketing: mkt === 'allow' };
  }

  function applyConsent(c) {
    gtag('consent', 'update', {
      analytics_storage: c.statistics ? 'granted' : 'denied',
      ad_storage: c.marketing ? 'granted' : 'denied',
      ad_user_data: c.marketing ? 'granted' : 'denied',
      ad_personalization: c.marketing ? 'granted' : 'denied',
    });
    // Os mesmos eventos que o Complianz envia, para os triggers do GTM funcionarem igual.
    if (c.statistics) window.dataLayer.push({ event: 'cmplz_event_statistics' });
    if (c.marketing) window.dataLayer.push({ event: 'cmplz_event_marketing' });
    window.dataLayer.push({ event: 'consent_ready', consent_statistics: c.statistics, consent_marketing: c.marketing });
  }

  function saveConsent(statistics, marketing) {
    setCookie('cmplz_functional', 'allow', 365);
    setCookie('cmplz_statistics', statistics ? 'allow' : 'deny', 365);
    setCookie('cmplz_marketing', marketing ? 'allow' : 'deny', 365);
    setCookie('cmplz_banner-status', 'dismissed', 365);
    applyConsent({ statistics: statistics, marketing: marketing });
  }

  function showBanner() {
    if (cfg.copy && cfg.copy.consent) return showLocalizedBanner(cfg.copy.consent);
    var el = document.createElement('div');
    el.className = 'consent';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Cookie preferences');
    el.innerHTML =
      '<p><strong>Cookies</strong> <span class="consent__more">We use necessary cookies to process your payment and, if you agree, ' +
      'statistics and marketing cookies to measure our campaigns. We never share health information.</span>' +
      '<span class="consent__short"> We use cookies to process your payment and, if you agree, to measure our campaigns.</span></p>' +
      '<div class="consent__prefs" hidden>' +
      '<label><input type="checkbox" checked disabled> Necessary</label>' +
      '<label><input type="checkbox" data-c="statistics"> Statistics</label>' +
      '<label><input type="checkbox" data-c="marketing"> Marketing</label>' +
      '</div>' +
      '<div class="consent__actions">' +
      '<button type="button" class="btn btn--ghost" data-a="prefs">Preferences</button>' +
      '<button type="button" class="btn btn--ghost" data-a="deny">Necessary only</button>' +
      '<button type="button" class="btn" data-a="accept">Accept all</button>' +
      '</div>';
    el.addEventListener('click', function (e) {
      var a = e.target.getAttribute('data-a');
      if (!a) return;
      var prefs = el.querySelector('.consent__prefs');
      if (a === 'prefs') {
        if (prefs.hidden) { prefs.hidden = false; e.target.textContent = 'Save choices'; return; }
        saveConsent(el.querySelector('[data-c=statistics]').checked, el.querySelector('[data-c=marketing]').checked);
      } else {
        saveConsent(a === 'accept', a === 'accept');
      }
      el.remove();
    });
    document.body.appendChild(el);
  }

  // Mesma lógica do banner inglês. Só corre em pt (cfg.copy.consent). O UK não entra aqui.
  function showLocalizedBanner(c) {
    var el = document.createElement('div');
    el.className = 'consent';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', c.aria);
    el.innerHTML =
      '<p><strong>' + c.title + '</strong> <span class="consent__more">' + c.more + '</span>' +
      '<span class="consent__short"> ' + c.short + '</span></p>' +
      '<div class="consent__prefs" hidden>' +
      '<label><input type="checkbox" checked disabled> ' + c.necessary + '</label>' +
      '<label><input type="checkbox" data-c="statistics"> ' + c.statistics + '</label>' +
      '<label><input type="checkbox" data-c="marketing"> ' + c.marketing + '</label>' +
      '</div>' +
      '<div class="consent__actions">' +
      '<button type="button" class="btn btn--ghost" data-a="prefs">' + c.prefs + '</button>' +
      '<button type="button" class="btn btn--ghost" data-a="deny">' + c.deny + '</button>' +
      '<button type="button" class="btn" data-a="accept">' + c.accept + '</button>' +
      '</div>';
    el.addEventListener('click', function (e) {
      var a = e.target.getAttribute('data-a');
      if (!a) return;
      var prefs = el.querySelector('.consent__prefs');
      if (a === 'prefs') {
        if (prefs.hidden) { prefs.hidden = false; e.target.textContent = c.save; return; }
        saveConsent(el.querySelector('[data-c=statistics]').checked, el.querySelector('[data-c=marketing]').checked);
      } else {
        saveConsent(a === 'accept', a === 'accept');
      }
      el.remove();
    });
    document.body.appendChild(el);
  }

  var consent = readConsent();
  if (consent.decided) applyConsent(consent);
  else document.addEventListener('DOMContentLoaded', showBanner);

  // 2) GTM (carregado depois do consent default).
  if (cfg.gtmId) {
    (function (w, d, s, l, i) {
      w[l].push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
      var f = d.getElementsByTagName(s)[0], j = d.createElement(s);
      j.async = true; j.src = 'https://www.googletagmanager.com/gtm.js?id=' + i;
      f.parentNode.insertBefore(j, f);
    })(window, document, 'script', 'dataLayer', cfg.gtmId);
  } else if (cfg.ga4Id) {
    // Sem GTM, um GA4_ID carrega o gtag directo. Com GTM, o GA4 fica no contentor (não se duplica).
    var ga = document.createElement('script');
    ga.async = true;
    ga.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.ga4Id);
    document.head.appendChild(ga);
    gtag('js', new Date());
    gtag('config', cfg.ga4Id);
  }

  // --- atribuição --------------------------------------------------------------
  // Os parâmetros vêm no URL (o botão do site acrescenta-os) e vão para o Stripe
  // quando a subscrição é criada. Não ficam guardados no browser.
  var URL_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
    'gclid', 'gbraid', 'wbraid', 'fbclid'];

  function getAttribution() {
    var params = new URLSearchParams(location.search);
    var out = {};
    URL_KEYS.forEach(function (k) { var v = params.get(k); if (v) out[k] = v; });
    // Identificadores de browser: só existem se o utilizador aceitou os cookies.
    var ga = getCookie('_ga');
    if (ga) out.ga_client_id = ga.split('.').slice(-2).join('.');
    var fbp = getCookie('_fbp'); if (fbp) out.fbp = fbp;
    var fbc = getCookie('_fbc');
    if (fbc) out.fbc = fbc;
    else if (out.fbclid) out.fbc = 'fb.1.' + Date.now() + '.' + out.fbclid;
    if (document.referrer) out.referrer = document.referrer.split('?')[0];
    out.landing_page = location.origin + location.pathname;
    return out;
  }

  function attributionQuery() {
    var params = new URLSearchParams(location.search);
    var q = new URLSearchParams();
    URL_KEYS.forEach(function (k) { var v = params.get(k); if (v) q.set(k, v); });
    return q;
  }

  // --- dataLayer -------------------------------------------------------------
  // event_id: o mesmo valor segue no dataLayer (Meta Pixel, via GTM) e pode ser reutilizado na
  // Conversions API para deduplicar. Quem chama pode passar o seu (ex.: 'purchase_<transaction_id>',
  // determinístico, para o servidor calcular o mesmo valor); senão gera-se um id único.
  function newEventId(prefix) {
    var rnd = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    return prefix + '_' + rnd;
  }

  function pushEcommerce(event, ecommerce, extra) {
    window.dataLayer.push({ ecommerce: null });
    var payload = { event: event, event_id: newEventId(event), ecommerce: ecommerce };
    for (var k in extra || {}) payload[k] = extra[k];
    window.dataLayer.push(payload);
  }

  function planItem(plan) {
    return {
      item_id: 'plus_' + plan.id,
      item_name: plan.name,
      item_category: 'subscription',
      price: plan.amount / 100,
      quantity: 1,
    };
  }

  window.DRO = {
    getAttribution: getAttribution,
    attributionQuery: attributionQuery,
    pushEcommerce: pushEcommerce,
    planItem: planItem,
    openConsent: showBanner,
  };
})();
