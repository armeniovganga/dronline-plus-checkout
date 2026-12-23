(function () {
  var cfg = window.APP_CONFIG;
  var T = cfg.t || {};
  var params = new URLSearchParams(location.search);
  var plan = Object.hasOwn(cfg.plans, params.get('plan')) ? cfg.plans[params.get('plan')] : null;
  var promoEnabled = Boolean(plan && plan.promoCodesEnabled);
  var upgradeEnabled = Boolean(plan && plan.upgradeCreditEnabled);
  // O tracking.js já tirou o ?upgrade= do URL, antes de o GTM carregar.
  var urlUpgradeToken = upgradeEnabled ? DRO.upgradeToken : '';
  // Parâmetro principal: promo. Aliases: prefilled_promo_code (Stripe Checkout) e coupon.
  var PROMO_URL_PARAMS = ['promo', 'prefilled_promo_code', 'coupon'];
  function promoCodeFromUrl(searchParams) {
    for (var i = 0; i < PROMO_URL_PARAMS.length; i++) {
      var raw = searchParams.get(PROMO_URL_PARAMS[i]);
      var code = raw ? String(raw).trim().slice(0, 64) : '';
      if (code) return code;
    }
    return '';
  }
  var urlPromoCode = promoEnabled ? promoCodeFromUrl(params) : '';
  var $ = function (s) { return document.querySelector(s); };
  var fmt = function (cents, cur) {
    return new Intl.NumberFormat(cfg.locale || 'en-GB', { style: 'currency', currency: cur.toUpperCase() }).format(cents / 100);
  };

  // Links de volta aos planos mantêm UTMs, gclid e fbclid.
  function plansLink(hash) {
    var q = DRO.attributionQuery().toString();
    var base = cfg.plansUrl || 'https://dronline.uk/dronlineplus/';
    return base + (q ? (base.indexOf('?') > -1 ? '&' : '?') + q : '') + (hash || '');
  }
  document.querySelectorAll('a.logo').forEach(function (a) { a.href = plansLink(); });

  if (!plan) {
    $('#checkout').hidden = true;
    $('#no-plan').hidden = false;
    $('#no-plan a').href = plansLink();
    return;
  }

  // Resumo do plano
  $('#plan-name').textContent = plan.name;
  $('#plan-desc').textContent = plan.description;
  $('#plan-price').textContent = fmt(plan.amount, plan.currency);
  $('#plan-interval').textContent = '/' + plan.intervalLabel;
  var billing = $('#plan-billing');
  if (billing) {
    billing.textContent = plan.billingNote || '';
    billing.hidden = !plan.billingNote;
  }
  $('#plan-total').textContent = fmt(plan.amount, plan.currency);
  $('#change-plan').href = plansLink();
  if (cfg.testMode) $('#test-badge').hidden = false;

  // Mobile: resumo compacto; "Details" abre/fecha o resto (no desktop está sempre aberto).
  var toggle = $('#summary-toggle');
  toggle.addEventListener('click', function () {
    var open = $('#summary').classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.firstChild.textContent = (open ? T.hide : T.details) + ' ';
    toggle.lastElementChild.textContent = open ? '▴' : '▾';
  });

  var ecommerce = { currency: plan.currency.toUpperCase(), value: plan.amount / 100, items: [DRO.planItem(plan)] };
  DRO.pushEcommerce('begin_checkout', ecommerce, { plan_id: plan.id });

  var appliedPromo = null;
  var appliedUpgrade = null;
  var amountDue = plan.amount;
  var promoBusy = false;
  // Enquanto o código do URL ainda está a ser validado, o Pay e o Express Checkout ficam bloqueados
  // para o amount do Elements (incluindo 100% / modo setup) ficar estável antes do ready ou depois dele.
  var promoBootPending = Boolean(urlPromoCode) || Boolean(urlUpgradeToken);
  var paymentReady = false;
  var expressAvailable = false;

  // Stripe: Express Checkout (Apple Pay / Google Pay / Link) + Payment Element (modo "deferred":
  // a subscrição só é criada ao submeter). Só cartão e Link, como no checkout de produção do Stripe UK.
  var METHODS = cfg.paymentMethods || ['card', 'link'];
  if (cfg.requireTermsCheckbox) $('#terms-consent').hidden = false;
  var stripe = Stripe(cfg.stripePublishableKey, { locale: cfg.stripeLocale || 'en-GB' });
  var elements = stripe.elements({
    mode: 'subscription',
    amount: plan.amount,
    currency: plan.currency,
    paymentMethodTypes: METHODS,
    fonts: [{ cssSrc: 'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&display=swap' }],
    appearance: {
      theme: 'stripe',
      variables: {
        colorPrimary: '#1a7fe8',
        colorText: '#14213d',
        colorDanger: '#b42318',
        borderRadius: '12px',
        fontFamily: '"DM Sans", system-ui, sans-serif',
        spacingUnit: '4px',
      },
      rules: { '.Tab--selected': { borderColor: '#1a7fe8' }, '.Label': { fontWeight: '600', color: '#0c1b33' } },
    },
  });

  var expressCheckoutElement = elements.create('expressCheckout', {
    paymentMethods: { applePay: 'auto', googlePay: 'auto', link: 'auto' },
    buttonHeight: 48,
  });
  expressCheckoutElement.mount('#express-checkout-element');
  expressCheckoutElement.on('ready', function (event) {
    var available = event && event.availablePaymentMethods;
    expressAvailable = !!available && Object.keys(available).some(function (k) { return available[k]; });
    syncExpressVisibility();
  });
  function syncExpressVisibility() {
    var hide = !expressAvailable || amountDue === 0 || promoBootPending || promoBusy;
    $('#express-divider').hidden = hide;
    $('#express-checkout-element').hidden = hide;
  }
  // Em Portugal é preciso aceitar os termos antes de pagar (como no Payment Link).
  function termsAccepted() {
    if (!cfg.requireTermsCheckbox || $('#terms').checked) return true;
    showError(T.terms_required);
    $('#terms').focus();
    return false;
  }

  expressCheckoutElement.on('click', function (event) {
    if (promoBootPending || promoBusy) return; // espera o cupão do URL / a validação em curso
    if (!termsAccepted()) return; // sem resolve(): a janela do Apple Pay / Google Pay não abre
    showError('');
    event.resolve({ emailRequired: true });
  });

  var paymentElement = elements.create('payment', { layout: 'tabs' });
  paymentElement.mount('#payment-element');
  paymentElement.on('ready', function () {
    paymentReady = true;
    syncPayButton();
  });

  var form = $('#payment-form');
  var errorBox = $('#error');
  var pending = null; // reaproveita a subscrição se o pagamento falhar e a pessoa tentar de novo
  var paymentInfoSent = false;

  function showError(msg) { errorBox.textContent = msg; errorBox.hidden = !msg; }
  function payLabel() {
    return amountDue === 0 ? (T.promo_pay_zero || T.pay) : T.pay;
  }
  function syncPayButton() {
    if ($('#pay').textContent === T.processing) return;
    $('#pay').disabled = !paymentReady || promoBusy || promoBootPending;
    $('#pay').textContent = payLabel();
  }
  function setLoading(on) {
    if (on) {
      $('#pay').disabled = true;
      $('#pay').textContent = T.processing;
      return;
    }
    $('#pay').textContent = payLabel();
    syncPayButton();
  }

  function currentPromoCode() {
    return appliedPromo && appliedPromo.code ? appliedPromo.code : '';
  }

  function syncEcommerce() {
    ecommerce = {
      currency: plan.currency.toUpperCase(),
      value: amountDue / 100,
      items: [DRO.planItem(plan)],
    };
    if (appliedPromo && appliedPromo.code) ecommerce.coupon = appliedPromo.code;
    if (appliedPromo) ecommerce.items[0].discount = (appliedPromo.discountAmount || 0) / 100;
    if (appliedUpgrade) ecommerce.items[0].discount = (appliedUpgrade.discountAmount || 0) / 100;
    ecommerce.items[0].price = amountDue / 100;
  }

  function renderTotals() {
    var priceEl = $('#plan-price');
    if (appliedPromo || appliedUpgrade) {
      priceEl.innerHTML = '<s></s>';
      priceEl.firstChild.textContent = fmt(plan.amount, plan.currency);
      priceEl.appendChild(document.createTextNode(fmt(amountDue, plan.currency)));
    } else {
      priceEl.textContent = fmt(plan.amount, plan.currency);
    }
    $('#plan-total').textContent = fmt(amountDue, plan.currency);
    var discountRow = $('#discount-row');
    var upgradeRow = $('#upgrade-row');
    var durationEl = $('#discount-duration');
    if (appliedPromo) {
      discountRow.hidden = false;
      $('#discount-code').textContent = '(' + appliedPromo.code + ')';
      $('#discount-amount').textContent = '−' + fmt(appliedPromo.discountAmount, plan.currency);
      durationEl.hidden = !appliedPromo.durationMessage;
      durationEl.textContent = appliedPromo.durationMessage || '';
    } else {
      discountRow.hidden = true;
      if (!appliedUpgrade) {
        durationEl.hidden = true;
        durationEl.textContent = '';
      }
    }
    if (upgradeRow) {
      if (appliedUpgrade) {
        upgradeRow.hidden = false;
        $('#upgrade-amount').textContent = '−' + fmt(appliedUpgrade.discountAmount, plan.currency);
        durationEl.hidden = !appliedUpgrade.durationMessage;
        durationEl.textContent = appliedUpgrade.durationMessage || '';
      } else {
        upgradeRow.hidden = true;
      }
    }
    var zeroNote = $('#promo-zero');
    if (zeroNote) zeroNote.hidden = amountDue !== 0;
    syncPayButton();
    syncExpressVisibility();
    syncEcommerce();
  }

  function syncElementsAmount() {
    try {
      if (amountDue > 0) {
        elements.update({ mode: 'subscription', amount: amountDue, currency: plan.currency });
      } else {
        // O Elements não aceita amount 0. Passamos a setup para guardar o método, se o Stripe o pedir.
        elements.update({ mode: 'setup', currency: plan.currency });
      }
    } catch (e) { /* o submit trata o 100% no servidor */ }
  }

  function setPromoStatus(msg, kind) {
    var el = $('#promo-status');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
    el.classList.toggle('is-error', kind === 'error');
    el.classList.toggle('is-ok', kind === 'ok');
  }

  function setPromoBusy(on) {
    promoBusy = on;
    var apply = $('#promo-apply');
    var remove = $('#promo-remove');
    var input = $('#promo-code');
    if (apply) {
      apply.disabled = on;
      apply.textContent = on ? (T.promo_applying || T.promo_apply) : T.promo_apply;
    }
    if (remove) remove.disabled = on;
    if (input) input.disabled = on || Boolean(appliedPromo);
    syncPayButton();
    syncExpressVisibility();
  }

  function setUpgradeStatus(msg, kind) {
    var el = $('#upgrade-status');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
    el.classList.toggle('is-error', kind === 'error');
    el.classList.toggle('is-ok', kind === 'ok');
  }

  function hidePromoForUpgrade() {
    if ($('#promo')) $('#promo').hidden = true;
  }

  function showPromoIfAllowed() {
    if (promoEnabled && $('#promo') && !appliedUpgrade) $('#promo').hidden = false;
  }

  async function applyUpgradeCredit() {
    if (!upgradeEnabled || !urlUpgradeToken) return;
    try {
      var res = await fetch('api/upgrade-credit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: plan.id, token: urlUpgradeToken }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || T.upgrade_invalid);
      appliedUpgrade = data;
      appliedPromo = null;
      amountDue = data.amountDue;
      pending = null;
      hidePromoForUpgrade();
      setUpgradeStatus(T.upgrade_applied, 'ok');
      renderTotals();
      syncElementsAmount();
    } catch (err) {
      appliedUpgrade = null;
      amountDue = plan.amount;
      setUpgradeStatus(err && err.message ? err.message : T.upgrade_invalid, 'error');
      showPromoIfAllowed();
      renderTotals();
    }
  }

  async function applyPromo() {
    if (!promoEnabled || promoBusy || appliedUpgrade) return;
    var input = $('#promo-code');
    var code = (input.value || '').trim();
    if (!code) { setPromoStatus(T.promo_empty, 'error'); return; }
    setPromoBusy(true);
    setPromoStatus('', '');
    try {
      var res = await fetch('api/promo-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: plan.id, code: code, email: ($('#email').value || '').trim() }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || T.promo_invalid);
      appliedPromo = data;
      amountDue = data.amountDue;
      pending = null; // o código mudou: nunca reutilizar a subscrição pendente
      input.value = data.code;
      $('#promo-apply').hidden = true;
      $('#promo-remove').hidden = false;
      var okMsg = T.promo_applied;
      if (data.firstTimePending) okMsg += ' ' + T.promo_first_time_pending;
      setPromoStatus(okMsg, 'ok');
      renderTotals();
      syncElementsAmount();
    } catch (err) {
      // Código inválido, expirado ou indisponível: o input fica editável para corrigir ou pagar sem cupão.
      appliedPromo = null;
      amountDue = plan.amount;
      setPromoStatus(err && err.message ? err.message : T.promo_invalid, 'error');
      renderTotals();
    }
    setPromoBusy(false);
  }

  function removePromo() {
    if (promoBusy) return;
    appliedPromo = null;
    amountDue = plan.amount;
    pending = null;
    var input = $('#promo-code');
    if (input) { input.value = ''; input.disabled = false; }
    $('#promo-apply').hidden = false;
    $('#promo-remove').hidden = true;
    setPromoStatus('', '');
    renderTotals();
    syncElementsAmount();
  }

  if (promoEnabled && $('#promo')) {
    $('#promo').hidden = false;
    $('#promo-apply').addEventListener('click', applyPromo);
    $('#promo-remove').addEventListener('click', removePromo);
    $('#promo-code').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyPromo(); }
    });
  }

  function finishBoot() {
    promoBootPending = false;
    syncPayButton();
    syncExpressVisibility();
  }

  if (urlUpgradeToken) {
    applyUpgradeCredit().then(function () {
      if (!appliedUpgrade && promoEnabled && urlPromoCode) {
        $('#promo-code').value = urlPromoCode;
        return applyPromo();
      }
    }).finally(finishBoot);
  } else if (promoEnabled && urlPromoCode) {
    $('#promo-code').value = urlPromoCode;
    applyPromo().finally(finishBoot);
  } else {
    finishBoot();
  }

  // add_payment_info: uma só vez por visita, venha do formulário ou do Express Checkout.
  function trackPaymentInfo() {
    if (paymentInfoSent) return;
    syncEcommerce();
    DRO.pushEcommerce('add_payment_info', ecommerce, { plan_id: plan.id });
    paymentInfoSent = true;
  }

  // Cria Customer + Subscription (com a atribuição UTM/gclid/fbclid) e devolve o client secret.
  async function ensureSubscription(email, name) {
    var promoCode = currentPromoCode();
    var upgradeToken = appliedUpgrade ? urlUpgradeToken : '';
    if (pending && pending.email === email && (pending.promoCode || '') === promoCode && (pending.upgradeToken || '') === upgradeToken) return pending;
    var res = await fetch('api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan: plan.id, email: email, name: name, attribution: DRO.getAttribution(),
        terms: cfg.requireTermsCheckbox ? $('#terms').checked : undefined,
        promoCode: promoEnabled && !appliedUpgrade ? promoCode : undefined,
        upgradeToken: appliedUpgrade ? urlUpgradeToken : undefined,
      }),
    });
    var data = await res.json();
    if (!res.ok) throw new Error(data.error || T.error_generic);
    pending = {
      email: email,
      promoCode: promoCode,
      upgradeToken: upgradeToken,
      subscriptionId: data.subscriptionId,
      clientSecret: data.clientSecret,
      mode: data.mode,
      complete: data.complete,
    };
    return pending;
  }

  function returnUrl(sub) {
    var url = new URL('success?subscription_id=' + encodeURIComponent(sub.subscriptionId), location.href);
    DRO.attributionQuery().forEach(function (v, k) { url.searchParams.set(k, v); });
    return url.href;
  }

  async function confirmSubscription(sub, extra) {
    if (sub.complete || !sub.clientSecret) {
      location.href = returnUrl(sub);
      return;
    }
    if (sub.mode === 'setup') {
      var setup = await stripe.confirmSetup({
        elements: elements,
        clientSecret: sub.clientSecret,
        confirmParams: extra,
      });
      if (setup.error) throw new Error(setup.error.message);
      return;
    }
    var result = await stripe.confirmPayment({
      elements: elements,
      clientSecret: sub.clientSecret,
      confirmParams: extra,
    });
    // Só chega aqui se houver erro; em caso de sucesso o Stripe redireciona para /success.
    if (result.error) throw new Error(result.error.message);
  }

  // Express Checkout (Apple Pay / Google Pay / Link)
  expressCheckoutElement.on('confirm', async function (event) {
    showError('');
    if (promoBootPending || promoBusy) {
      if (event.paymentFailed) event.paymentFailed({ reason: 'fail' });
      return;
    }
    var billing = event.billingDetails || {};
    var email = (billing.email || '').trim();
    var name = (billing.name || '').trim();
    trackPaymentInfo();
    try {
      if (!email) throw new Error(T.error_email);
      var submit = await elements.submit();
      if (submit.error) throw new Error(submit.error.message);
      var sub = await ensureSubscription(email, name);
      await confirmSubscription(sub, { return_url: returnUrl(sub) });
    } catch (err) {
      showError(err && err.message ? err.message : T.error_payment);
      if (event.paymentFailed) event.paymentFailed({ reason: 'fail' });
    }
  });

  // Formulário (email + nome + cartão/Link)
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    showError('');
    var email = $('#email').value.trim();
    var name = $('#name').value.trim();
    if (!form.reportValidity()) return;
    if (!termsAccepted()) return;
    if (promoBootPending || promoBusy) return;
    setLoading(true);
    trackPaymentInfo();

    try {
      if (amountDue > 0 || ((appliedPromo || appliedUpgrade) && amountDue === 0)) {
        var submit = await elements.submit();
        if (submit.error) { showError(submit.error.message); setLoading(false); return; }
      }

      var sub = await ensureSubscription(email, name);
      await confirmSubscription(sub, {
        return_url: returnUrl(sub),
        payment_method_data: { billing_details: { email: email, name: name || undefined } },
      });
    } catch (err) {
      showError(err && err.message ? err.message : T.error_connection);
    }
    setLoading(false);
  });
})();
