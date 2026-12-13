(function () {
  var cfg = window.APP_CONFIG;
  var params = new URLSearchParams(location.search);
  var plan = Object.hasOwn(cfg.plans, params.get('plan')) ? cfg.plans[params.get('plan')] : null;
  var $ = function (s) { return document.querySelector(s); };
  var copy = cfg.copy || {};
  var errors = copy.errors || {};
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
  $('#plan-total').textContent = fmt(plan.amount, plan.currency);
  var priceNote = $('#plan-price-note');
  if (priceNote && plan.priceNote) {
    priceNote.textContent = plan.priceNote;
    priceNote.hidden = false;
  }
  $('#change-plan').href = plansLink();
  if (cfg.testMode) $('#test-badge').hidden = false;

  // Mobile: resumo compacto; "Details" abre/fecha o resto (no desktop está sempre aberto).
  var toggle = $('#summary-toggle');
  toggle.addEventListener('click', function () {
    var open = $('#summary').classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.firstChild.textContent = (open ? (copy.hide || 'Hide') : (copy.details || 'Details')) + ' ';
    toggle.lastElementChild.textContent = open ? '▴' : '▾';
  });

  var ecommerce = { currency: plan.currency.toUpperCase(), value: plan.amount / 100, items: [DRO.planItem(plan)] };
  DRO.pushEcommerce('begin_checkout', ecommerce, { plan_id: plan.id });

  // Stripe: Express Checkout + Payment Element (modo "deferred": a subscrição só é criada ao submeter).
  // Métodos e wallets vêm da configuração do país. No Reino Unido: cartão + Link, e Apple Pay / Google Pay / Link.
  var stripe = Stripe(cfg.stripePublishableKey, { locale: cfg.stripeLocale || 'en-GB' });
  var elementsOptions = {
    mode: 'subscription',
    amount: plan.amount,
    currency: plan.currency,
    paymentMethodTypes: cfg.paymentMethods,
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
  };
  if (cfg.paymentMethodOrder && cfg.paymentMethodOrder.length) elementsOptions.paymentMethodOrder = cfg.paymentMethodOrder;
  var elements = stripe.elements(elementsOptions);

  var expressCheckoutElement = null;
  if (cfg.expressCheckout) {
    expressCheckoutElement = elements.create('expressCheckout', {
      paymentMethods: cfg.expressCheckout,
      buttonHeight: 48,
    });
    expressCheckoutElement.mount('#express-checkout-element');
    expressCheckoutElement.on('ready', function (event) {
      var available = event && event.availablePaymentMethods;
      var any = !!available && Object.keys(available).some(function (k) { return available[k]; });
      var divider = $('#express-divider');
      if (divider) divider.hidden = !any;
      var slot = $('#express-checkout-element');
      if (slot) slot.hidden = !any;
    });
    expressCheckoutElement.on('click', function (event) { event.resolve({ emailRequired: true }); });
  }

  var paymentElement = elements.create('payment', { layout: cfg.paymentElementLayout || 'tabs' });
  paymentElement.mount('#payment-element');
  paymentElement.on('ready', function () { $('#pay').disabled = false; });

  var form = $('#payment-form');
  var errorBox = $('#error');
  var pending = null; // reaproveita a subscrição se o pagamento falhar e a pessoa tentar de novo
  var paymentInfoSent = false;

  function showError(msg) { errorBox.textContent = msg; errorBox.hidden = !msg; }
  function setLoading(on) {
    $('#pay').disabled = on;
    $('#pay').textContent = on ? (copy.processing || 'Processing…') : (copy.pay || 'Pay and subscribe');
  }

  // add_payment_info: uma só vez por visita, venha do formulário ou do Express Checkout.
  function trackPaymentInfo() {
    if (paymentInfoSent) return;
    DRO.pushEcommerce('add_payment_info', ecommerce, { plan_id: plan.id });
    paymentInfoSent = true;
  }

  // Cria Customer + Subscription (com a atribuição UTM/gclid/fbclid) e devolve o client secret.
  async function ensureSubscription(email, name) {
    if (pending && pending.email === email) return pending;
    var payload = { plan: plan.id, email: email, name: name, attribution: DRO.getAttribution() };
    if (cfg.consentRequired) payload.termsAccepted = true;
    var res = await fetch('api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    var data = await res.json();
    if (!res.ok) throw new Error(data.error || errors.generic || 'Something went wrong.');
    pending = { email: email, subscriptionId: data.subscriptionId, clientSecret: data.clientSecret };
    return pending;
  }

  function returnUrl(sub) {
    return new URL('success?subscription_id=' + encodeURIComponent(sub.subscriptionId), location.href).href;
  }

  function consentOk() {
    if (!cfg.consentRequired) return true;
    var box = $('#terms-consent');
    if (box && box.checked) return true;
    showError(errors.consentRequired || 'Please accept the terms to continue.');
    return false;
  }

  // Express Checkout (Apple Pay / Google Pay / Link / Amazon Pay, conforme o país)
  if (expressCheckoutElement) expressCheckoutElement.on('confirm', async function (event) {
    showError('');
    var billing = event.billingDetails || {};
    var email = (billing.email || '').trim();
    var name = (billing.name || '').trim();
    try {
      if (!consentOk()) throw new Error(errors.consentRequired || 'Please accept the terms to continue.');
      if (!email) throw new Error(errors.emailRequired || 'We need an email address to set up your subscription.');
      trackPaymentInfo();
      var submit = await elements.submit();
      if (submit.error) throw new Error(submit.error.message);
      var sub = await ensureSubscription(email, name);
      var result = await stripe.confirmPayment({
        elements: elements,
        clientSecret: sub.clientSecret,
        confirmParams: { return_url: returnUrl(sub) },
      });
      // Só chega aqui se houver erro; em caso de sucesso o Stripe redireciona para /success.
      if (result.error) throw new Error(result.error.message);
    } catch (err) {
      showError(err && err.message ? err.message : (errors.paymentFailed || 'We couldn\'t complete the payment. Please try again.'));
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
    if (!consentOk()) return;
    setLoading(true);
    trackPaymentInfo();

    try {
      var submit = await elements.submit();
      if (submit.error) { showError(submit.error.message); setLoading(false); return; }

      var sub = await ensureSubscription(email, name);
      var result = await stripe.confirmPayment({
        elements: elements,
        clientSecret: sub.clientSecret,
        confirmParams: {
          return_url: returnUrl(sub),
          payment_method_data: { billing_details: { email: email, name: name || undefined } },
        },
      });
      // Só chega aqui se houver erro; em caso de sucesso o Stripe redireciona para /success.
      if (result.error) showError(result.error.message);
    } catch (err) {
      showError(err && err.message ? err.message : (errors.paymentFailedNetwork || 'We couldn\'t complete the payment. Check your connection and try again.'));
    }
    setLoading(false);
  });
})();
