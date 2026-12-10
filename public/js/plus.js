/*
 * Página Plus: liga os botões dos planos ao checkout (com os parâmetros de atribuição)
 * e envia view_item_list / select_item para o dataLayer.
 * O mesmo código serve para a página real em WordPress: ver wordpress-snippet.html.
 */
(function () {
  var CHECKOUT_URL = 'checkout'; // no WordPress: 'https://checkout.dronline.uk/checkout'
  var KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'gbraid', 'wbraid', 'fbclid'];
  var current = new URLSearchParams(location.search);
  var plans = (window.APP_CONFIG && window.APP_CONFIG.plans) || {};
  var LIST = { item_list_id: 'dronline_plus', item_list_name: 'Dr.Online Plus UK' };

  function item(planId, index) {
    var p = plans[planId];
    var it = p ? DRO.planItem(p) : { item_id: 'plus_' + planId, item_name: planId, quantity: 1 };
    it.index = index;
    it.item_list_id = LIST.item_list_id;
    it.item_list_name = LIST.item_list_name;
    return it;
  }

  // O logótipo volta a esta página sem perder UTMs, gclid e fbclid.
  var q = window.DRO ? DRO.attributionQuery().toString() : '';
  document.querySelectorAll('a.logo').forEach(function (a) { a.href = 'plus' + (q ? '?' + q : ''); });
  var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-plan]'));
  var items = buttons.map(function (a, i) { return item(a.getAttribute('data-plan'), i); });

  buttons.forEach(function (a, i) {
    var planId = a.getAttribute('data-plan');
    var q = new URLSearchParams({ plan: planId });
    KEYS.forEach(function (k) { var v = current.get(k); if (v) q.set(k, v); });
    a.href = CHECKOUT_URL + '?' + q.toString();
    a.addEventListener('click', function () {
      DRO.pushEcommerce('select_item', {
        item_list_id: LIST.item_list_id,
        item_list_name: LIST.item_list_name,
        items: [items[i]],
      }, { plan_id: planId });
    });
  });

  if (items.length) {
    DRO.pushEcommerce('view_item_list', {
      item_list_id: LIST.item_list_id,
      item_list_name: LIST.item_list_name,
      items: items,
    });
  }
})();
