(function () {
  var cfg = window.APP_CONFIG;
  var params = new URLSearchParams(location.search);
  var plan = cfg.plans[params.get('plan')];
  var $ = function (s) { return document.querySelector(s); };
  var fmt = function (cents, cur) {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur.toUpperCase() }).format(cents / 100);
  };

  // Links de volta aos planos mantêm UTMs, gclid e fbclid.
  document.querySelectorAll('a.logo').forEach(function (a) { a.href = (cfg.plansUrl || 'plus') + '?' + DRO.attributionQuery().toString(); });

  if (!plan) {
    $('#checkout').hidden = true;
    $('#no-plan').hidden = false;
    $('#no-plan a').href = (cfg.plansUrl || 'plus') + '?' + DRO.attributionQuery().toString();
    return;
  }

  // Resumo do plano
  $('#plan-name').textContent = plan.name;
  $('#plan-desc').textContent = plan.description;
  $('#plan-price').textContent = fmt(plan.amount, plan.currency);
  $('#plan-interval').textContent = '/' + plan.intervalLabel;
  $('#plan-total').textContent = fmt(plan.amount, plan.currency);
  $('#change-plan').href = (cfg.plansUrl || 'plus') + '?' + DRO.attributionQuery().toString();
  if (cfg.testMode) $('#test-badge').hidden = false;

  var ecommerce = { currency: plan.currency.toUpperCase(), value: plan.amount / 100, items: [DRO.planItem(plan)] };
  DRO.pushEcommerce('begin_checkout', ecommerce, { plan_id: plan.id });

  // Stripe Payment Element (modo "deferred": a subscrição só é criada ao submeter)
  var stripe = Stripe(cfg.stripePublishableKey, { locale: 'en-GB' });
  var elements = stripe.elements({
    mode: 'subscription',
    amount: plan.amount,
    currency: plan.currency,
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
  var paymentElement = elements.create('payment', { layout: 'tabs' });
  paymentElement.mount('#payment-element');
  paymentElement.on('ready', function () { $('#pay').disabled = false; });

  var form = $('#payment-form');
  var errorBox = $('#error');
  var pending = null; // reaproveita a subscrição se o pagamento falhar e a pessoa tentar de novo
  var paymentInfoSent = false;

  function showError(msg) { errorBox.textContent = msg; errorBox.hidden = !msg; }
  function setLoading(on) {
    $('#pay').disabled = on;
    $('#pay').textContent = on ? 'Processing…' : 'Subscribe and pay';
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    showError('');
    var email = $('#email').value.trim();
    var name = $('#name').value.trim();
    if (!form.reportValidity()) return;
    setLoading(true);

    if (!paymentInfoSent) {
      DRO.pushEcommerce('add_payment_info', ecommerce, { plan_id: plan.id });
      paymentInfoSent = true;
    }

    try {
      var submit = await elements.submit();
      if (submit.error) { showError(submit.error.message); setLoading(false); return; }

      if (!pending || pending.email !== email) {
        var res = await fetch('api/subscriptions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: plan.id, email: email, name: name, attribution: DRO.getAttribution() }),
        });
        var data = await res.json();
        if (!res.ok) { showError(data.error || 'Something went wrong.'); setLoading(false); return; }
        pending = { email: email, subscriptionId: data.subscriptionId, clientSecret: data.clientSecret };
      }

      var result = await stripe.confirmPayment({
        elements: elements,
        clientSecret: pending.clientSecret,
        confirmParams: {
          return_url: new URL('sucesso?subscription_id=' + encodeURIComponent(pending.subscriptionId), location.href).href,
          payment_method_data: { billing_details: { email: email, name: name || undefined } },
        },
      });
      // Só chega aqui se houver erro; em caso de sucesso o Stripe redireciona para /sucesso.
      if (result.error) showError(result.error.message);
    } catch (err) {
      showError('We couldn\'t complete the payment. Check your connection and try again.');
    }
    setLoading(false);
  });
})();
