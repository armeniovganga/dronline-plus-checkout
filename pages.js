// Renders checkout and success HTML from the country config.
// UK copy is the same text the static pages used to ship.

import { escapeAttr, escapeHtml, renderParts } from './html.js';

function pricingUrl(plansUrl) {
  if (!plansUrl) return '#pricing';
  if (plansUrl.includes('#')) return plansUrl;
  return plansUrl + '#pricing';
}

function legalHtml(country) {
  if (country.consentRequired && country.consentParts) {
    const inner = renderParts(country.consentParts, country.legal);
    return `<label class="consent-terms"><input id="terms-consent" type="checkbox" name="terms" value="yes"><span>${inner}</span></label>`;
  }
  return '';
}

function termsNoteHtml(country) {
  const note = country.termsNote;
  if (!note || country.consentRequired) return '';
  const href = note.hrefKey ? country.legal[note.hrefKey] : note.href;
  if (!href) return '';
  return `<p class="small muted center">${escapeHtml(note.before)}<a href="${escapeAttr(href)}" target="_blank" rel="noopener">${escapeHtml(note.label)}</a>${escapeHtml(note.after)}</p>`;
}

function expressHtml(country) {
  if (!country.expressCheckout) return '';
  return `<div id="express-checkout-element"></div>
          <div id="express-divider" class="divider" hidden><span>${escapeHtml(country.copy.or)}</span></div>`;
}

function perksHtml(perks) {
  return (perks || []).map((perk) => `<li>${escapeHtml(perk)}</li>`).join('\n              ');
}

export function renderCheckout(country) {
  const c = country.copy;
  const plansHref = escapeAttr(country.plansUrl);
  return `<!doctype html>
<html lang="${escapeAttr(country.locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>${escapeHtml(c.checkoutTitle)}</title>
  <meta name="robots" content="noindex">
  <script src="config.js?country=${encodeURIComponent(country.id)}"></script>
  <script src="js/tracking.js"></script>
  <script src="https://js.stripe.com/v3/"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700;9..40,800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="css/style.css">
</head>
<body data-country="${escapeAttr(country.id)}">
  <header class="site-header">
    <div class="wrap">
      <a class="logo" href="${plansHref}"><img src="img/dronline-logo-white.png" alt="${escapeAttr(c.logoAlt)}"></a>
      <span id="test-badge" class="badge" hidden>${escapeHtml(c.testBadge)}</span>
    </div>
  </header>
  <main class="page">
    <div class="wrap">
      <section id="no-plan" class="panel result" hidden>
        <h1>${escapeHtml(c.choosePlanTitle)}</h1>
        <p class="muted">${escapeHtml(c.choosePlanBody)}</p>
        <a class="btn" href="${plansHref}">${escapeHtml(c.seePlans)}</a>
      </section>

      <div id="checkout" class="checkout">
        <aside id="summary" class="panel summary">
          <div class="summary__bar">
            <div class="summary__title">
              <span class="eyebrow">${escapeHtml(c.brand)}</span>
              <h1 id="plan-name"></h1>
            </div>
            <div class="summary__price">
              <p class="price-line"><span id="plan-price"></span><span id="plan-interval"></span></p>
              <p id="plan-price-note" class="price-note" hidden></p>
              <button id="summary-toggle" class="summary__toggle" type="button" aria-expanded="false" aria-controls="summary-more">${escapeHtml(c.details)} <span aria-hidden="true">▾</span></button>
            </div>
          </div>
          <div id="summary-more" class="summary__more">
            <p id="plan-desc" class="muted"></p>
            <ul class="perks">
              ${perksHtml(c.perks)}
            </ul>
            <hr>
            <div class="row"><span>${escapeHtml(c.totalToday)}</span><strong id="plan-total"></strong></div>
            <p class="muted small">${escapeHtml(c.renews)}</p>
            <a id="change-plan" class="small" href="${plansHref}">${escapeHtml(c.changePlan)}</a>
          </div>
        </aside>

        <form id="payment-form" class="panel" novalidate>
          <h2>${escapeHtml(c.paymentDetails)}</h2>
          ${expressHtml(country)}
          <label class="field">${escapeHtml(c.email)}
            <input id="email" type="email" autocomplete="email" inputmode="email" required placeholder="${escapeAttr(c.emailPlaceholder)}">
          </label>
          <label class="field">${escapeHtml(c.fullName)}
            <input id="name" type="text" autocomplete="name" placeholder="${escapeAttr(c.namePlaceholder)}">
          </label>
          <div id="payment-element"></div>
          <p id="error" class="error" role="alert" hidden></p>
          ${legalHtml(country)}
          <button id="pay" class="btn btn--lg btn--block" type="submit" disabled>${escapeHtml(c.pay)}</button>
          ${termsNoteHtml(country)}
          <p class="secure">${escapeHtml(c.secure)}</p>
        </form>
      </div>
    </div>
  </main>
  <script src="js/checkout.js"></script>
  <script src="js/demo-panel.js"></script>
</body>
</html>
`;
}

export function renderSuccess(country) {
  const c = country.copy;
  const plansHref = escapeAttr(country.plansUrl);
  const homeHref = escapeAttr(country.homeUrl);
  const backHref = escapeAttr(pricingUrl(country.plansUrl));
  return `<!doctype html>
<html lang="${escapeAttr(country.locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>${escapeHtml(c.successTitle)}</title>
  <meta name="robots" content="noindex">
  <script src="config.js?country=${encodeURIComponent(country.id)}"></script>
  <script src="js/tracking.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700;9..40,800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="css/style.css">
</head>
<body data-country="${escapeAttr(country.id)}">
  <header class="site-header">
    <div class="wrap">
      <a class="logo" href="${plansHref}"><img src="img/dronline-logo-white.png" alt="${escapeAttr(c.logoAlt)}"></a>
    </div>
  </header>
  <main class="page">
    <div class="wrap">
      <section id="state-loading" class="panel result">
        <div class="spinner" aria-hidden="true"></div>
        <h1>${escapeHtml(c.confirming)}</h1>
      </section>
      <section id="state-paid" class="panel result" hidden>
        <div class="check" aria-hidden="true">✓</div>
        <h1>${escapeHtml(c.welcome)}</h1>
        <p>${escapeHtml(c.paidBefore)} <strong id="paid-plan"></strong> ${escapeHtml(c.paidAfter)} <strong id="paid-value"></strong>.</p>
        <p class="muted">${escapeHtml(c.receipt)}</p>
        <a class="btn" href="${homeHref}">${escapeHtml(c.goToSite)}</a>
      </section>
      <section id="state-failed" class="panel result" hidden>
        <h1>${escapeHtml(c.failedTitle)}</h1>
        <p class="muted">${escapeHtml(c.failedBody)}</p>
        <a class="btn" href="${backHref}">${escapeHtml(c.backToPlans)}</a>
      </section>
    </div>
  </main>
  <script src="js/success.js"></script>
  <script src="js/demo-panel.js"></script>
</body>
</html>
`;
}
