(function () {
  var params = new URLSearchParams(location.search);
  var subId = params.get('subscription_id');
  var $ = function (s) { return document.querySelector(s); };

  function show(id) {
    ['#state-loading', '#state-paid', '#state-failed'].forEach(function (s) { $(s).hidden = s !== id; });
  }

  if (!subId || params.get('redirect_status') === 'failed') { show('#state-failed'); return; }

  // Dispara a compra uma única vez por transaction_id (mesmo que a página seja recarregada).
  function alreadyTracked(txId) {
    try { return localStorage.getItem('dro_tx_' + txId) === '1'; } catch (e) { return false; }
  }
  function markTracked(txId) {
    try { localStorage.setItem('dro_tx_' + txId, '1'); } catch (e) { /* sem storage: segue */ }
  }

  var attempts = 0;
  async function check() {
    attempts++;
    try {
      var res = await fetch('api/subscriptions/' + encodeURIComponent(subId) + '/confirmation');
      var data = await res.json();
      if (res.ok && data.status === 'paid') return onPaid(data);
      if (res.ok && data.status === 'processing' && attempts < 12) return setTimeout(check, 1500);
    } catch (e) { if (attempts < 12) return setTimeout(check, 1500); }
    show('#state-failed');
  }

  function onPaid(d) {
    $('#paid-plan').textContent = d.plan.name;
    $('#paid-value').textContent = new Intl.NumberFormat((window.APP_CONFIG && window.APP_CONFIG.locale) || 'en-GB', { style: 'currency', currency: d.currency }).format(d.value);
    show('#state-paid');

    if (alreadyTracked(d.transaction_id)) return;
    var plan = window.APP_CONFIG.plans[d.plan.id];
    var item = plan ? DRO.planItem(plan) : { item_id: 'plus_' + d.plan.id, item_name: d.plan.name, quantity: 1 };
    item.price = d.value;
    // Um só evento no dataLayer: "purchase" (GA4 ecommerce), o mesmo que os sites já usam.
    // No GTM, as tags de compra existentes enviam-no ao GA4 (purchase), ao Google Ads (conversão)
    // e à Meta (evento personalizado "complete_payment").
    // Sem email, nome, telefone ou qualquer dado pessoal.
    DRO.pushEcommerce('purchase', {
      transaction_id: d.transaction_id,
      value: d.value,
      currency: d.currency,
      items: [item],
    }, {
      plan_id: d.plan.id,
      subscription_id: d.subscription_id,
      // Determinístico: o servidor (webhook invoice.paid) calcula o mesmo valor para a CAPI.
      event_id: 'purchase_' + d.transaction_id,
    });
    markTracked(d.transaction_id);
  }

  check();
})();
