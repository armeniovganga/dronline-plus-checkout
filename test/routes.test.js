import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, it, before, after } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let portCursor = 21000 + (process.pid % 200) * 30;

const baseEnv = {
  STRIPE_SECRET_KEY: 'sk_test_dummy',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_dummy',
  STRIPE_PRICE_ANNUAL: 'price_annual_dummy',
  GTM_ID: '',
  PLANS_URL: '',
  PAYMENT_METHODS: '',
  ALLOW_INDEXING: '',
  BASE_PATH: '',
  HOST: '127.0.0.1',
};

function startServer(extra) {
  const port = portCursor++;
  const env = { ...process.env, ...baseEnv, PORT: String(port), ...extra };
  delete env.STRIPE_PRICE_MENSAL;
  delete env.STRIPE_PRICE_ANUAL;
  if (!Object.hasOwn(extra, 'STRIPE_PRICE_MONTHLY')) delete env.STRIPE_PRICE_MONTHLY;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  const base = `http://127.0.0.1:${port}`;
  const ready = (async () => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (child.exitCode != null) throw new Error(`server saiu (${child.exitCode}): ${logs}`);
      try {
        const res = await fetch(base + '/healthz');
        if (res.ok) return;
      } catch { /* ainda a arrancar */ }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout à espera do servidor: ${logs}`);
  })();
  return {
    base,
    ready,
    async stop() {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    },
  };
}

async function configOf(base) {
  const res = await fetch(base + '/config.js');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.doesNotMatch(text, /sk_test|price_|lookupKey|requiresPriceEnv/);
  return JSON.parse(text.replace(/^window\.APP_CONFIG = /, '').replace(/;$/, ''));
}

function app(extra) {
  const server = startServer(extra);
  before(async () => { await server.ready; });
  after(async () => { await server.stop(); });
  return server;
}

describe('Portugal sem STRIPE_PRICE_MONTHLY', () => {
  const server = app({ COUNTRY: 'pt' });

  it('redireciona ?plan=monthly para a página Plus e preserva a atribuição', async () => {
    const res = await fetch(server.base + '/checkout?plan=monthly&utm_source=google&utm_medium=cpc&gclid=abc', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://dronline.pt/dronlineplus/?utm_source=google&utm_medium=cpc&gclid=abc');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  });

  it('redireciona o slug antigo ?plan=mensal para a página Plus', async () => {
    const res = await fetch(server.base + '/checkout?utm_source=meta&plan=mensal', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://dronline.pt/dronlineplus/?utm_source=meta');
  });

  it('continua a servir o plano anual', async () => {
    const res = await fetch(server.base + '/checkout?plan=annual');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /Subscrição Dr.Online Plus/);
    assert.match(html, /id="plan-billing"/);
    assert.match(html, /Li e aceito os Termos e Condições/);
    const cfg = await configOf(server.base);
    assert.deepEqual(Object.keys(cfg.plans), ['annual']);
    assert.equal(cfg.plans.annual.amount, 5880);
    assert.equal(cfg.plans.annual.currency, 'eur');
    assert.equal(cfg.country, 'pt');
    assert.equal(cfg.locale, 'pt-PT');
    assert.equal(cfg.requireTermsCheckbox, true);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);
    assert.deepEqual(cfg.paymentMethods, ['card', 'link', 'klarna', 'paypal']);
    assert.match(html, /id="promo"/);
    assert.match(html, /Código promocional/);
    assert.ok(html.indexOf('id="summary"') < html.indexOf('id="promo"'));
    assert.ok(html.indexOf('id="promo"') < html.indexOf('id="plan-total"'));
    assert.ok(html.indexOf('id="promo"') < html.indexOf('id="payment-form"'));
    const withPromo = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS39');
    assert.equal(withPromo.status, 200);
    assert.match(await withPromo.text(), /id="promo-code"/);
  });

  it('recusa criar a subscrição mensal', async () => {
    const res = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', email: 'a@b.pt', terms: true }),
    });
    assert.equal(res.status, 400);
  });
});

describe('Portugal com STRIPE_PRICE_MONTHLY', () => {
  const server = app({ COUNTRY: 'pt', STRIPE_PRICE_MONTHLY: 'price_pt_monthly_dummy' });

  it('serve o checkout mensal', async () => {
    const res = await fetch(server.base + '/checkout?plan=monthly');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /noindex/);
    assert.match(html, /id="terms-consent"/);
    const cfg = await configOf(server.base);
    assert.deepEqual(Object.keys(cfg.plans), ['annual', 'monthly']);
    assert.equal(cfg.plans.monthly.amount, 490);
    assert.equal(cfg.plans.monthly.currency, 'eur');
    assert.equal(cfg.plans.monthly.intervalLabel, 'mês');
    assert.equal(cfg.plans.monthly.id, 'monthly');
    assert.match(cfg.plans.monthly.billingNote, /Cobrança mensal/);
    assert.match(cfg.plans.monthly.billingNote, /58,80 € por ano/);
    assert.equal(cfg.plans.monthly.billingNote.includes('4,90 €/mês'), false);
    assert.equal(cfg.plans.annual.amount, 5880);
    assert.equal(cfg.plans.annual.billingNote, undefined);
    assert.equal(cfg.plans.annual.description, '12 meses de acesso + 2 meses extra de oferta. Renova automaticamente a 58,80 € por ano.');
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
  });

  it('aceita o slug antigo mensal', async () => {
    const res = await fetch(server.base + '/checkout?plan=mensal&utm_campaign=plus', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/checkout?plan=monthly&utm_campaign=plus');
  });

  it('redireciona ?plan=anual para annual e preserva promo e UTMs', async () => {
    const res = await fetch(server.base + '/checkout?plan=anual&utm_source=phonecall&promo=UPGRADEPLUS39&utm_medium=phone', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS39&utm_medium=phone');
  });
});

describe('Irlanda sem e com price mensal', () => {
  const off = app({ COUNTRY: 'ie' });
  const on = app({ COUNTRY: 'ie', STRIPE_PRICE_MONTHLY: 'price_ie_monthly_dummy' });

  it('sem price, ?plan=monthly vai para a página Plus da Irlanda', async () => {
    await off.ready;
    const res = await fetch(off.base + '/checkout?plan=monthly&fbclid=xyz', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://dronline.ie/dronlineplus/?fbclid=xyz');
    const annual = await fetch(off.base + '/checkout?plan=annual');
    assert.equal(annual.status, 200);
    const cfg = await configOf(off.base);
    assert.deepEqual(Object.keys(cfg.plans), ['annual']);
    assert.equal(cfg.plans.annual.amount, 15000);
    assert.equal(cfg.requireTermsCheckbox, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);
    const iePromoUrl = await fetch(off.base + '/checkout?plan=annual&promo=UPGRADEPLUS75&utm_source=phonecall');
    assert.equal(iePromoUrl.status, 200);
    const ieHtml = await iePromoUrl.text();
    assert.match(ieHtml, /id="promo"/);
    assert.match(ieHtml, /Promotion code/);
    assert.match(ieHtml, /id="promo-code"/);
    assert.deepEqual(cfg.paymentMethods, ['card', 'link', 'klarna']);
    assert.equal(cfg.locale, 'en-IE');
  });

  it('com price, o checkout mensal leva €15 e o anual fica €150', async () => {
    await on.ready;
    const res = await fetch(on.base + '/checkout?plan=monthly');
    assert.equal(res.status, 200);
    assert.match(await res.text(), /noindex/);
    const cfg = await configOf(on.base);
    assert.deepEqual(Object.keys(cfg.plans), ['annual', 'monthly']);
    assert.equal(cfg.plans.monthly.amount, 1500);
    assert.equal(cfg.plans.monthly.currency, 'eur');
    assert.equal(cfg.plans.monthly.intervalLabel, 'month');
    assert.match(cfg.plans.monthly.billingNote, /Monthly billing/);
    assert.match(cfg.plans.monthly.billingNote, /€150 a year, paid once/);
    assert.equal(cfg.plans.annual.amount, 15000);
    assert.equal(cfg.plans.annual.description, '12 months of cover + 2 extra free months. Renews automatically at €150 a year.');
    assert.equal(cfg.plans.annual.billingNote, undefined);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);
  });
});

describe('Reino Unido', () => {
  const server = app({ COUNTRY: 'uk', STRIPE_PRICE_MONTHLY: 'price_uk_monthly_dummy' });

  it('continua a servir anual e mensal, em libras, sem nota de faturação extra', async () => {
    const annual = await fetch(server.base + '/checkout?plan=annual');
    const monthly = await fetch(server.base + '/checkout?plan=monthly');
    assert.equal(annual.status, 200);
    assert.equal(monthly.status, 200);
    assert.match(await annual.text(), /noindex/);
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.annual.amount, 14900);
    assert.equal(cfg.plans.monthly.amount, 1499);
    assert.equal(cfg.plans.annual.currency, 'gbp');
    assert.equal(cfg.plans.monthly.currency, 'gbp');
    assert.equal(cfg.plans.monthly.billingNote, undefined);
    assert.equal(cfg.requireTermsCheckbox, false);
    assert.deepEqual(cfg.paymentMethods, ['card', 'link']);
    assert.equal(cfg.locale, 'en-GB');
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);
    assert.equal(cfg.plans.monthly.upgradeCreditEnabled, false);
    const ukPromoUrl = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS59');
    assert.equal(ukPromoUrl.status, 200);
    const ukHtml = await ukPromoUrl.text();
    assert.match(ukHtml, /id="promo"/);
    assert.match(ukHtml, /Promotion code/);
    assert.match(ukHtml, /id="promo-code"/);
  });
});

describe('Portugal códigos promocionais (fixtures, sem Stripe live)', () => {
  const server = app({ COUNTRY: 'pt', STRIPE_PRICE_MONTHLY: 'price_pt_monthly_dummy', PROMO_FIXTURES: '1' });

  async function apply(body) {
    const res = await fetch(server.base + '/api/promo-codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('aceita percent_off e amount_off e devolve o total sem IDs Stripe', async () => {
    const pct = await apply({ plan: 'annual', code: '  plus20  ' });
    assert.equal(pct.res.status, 200);
    assert.equal(pct.data.code, 'PLUS20');
    assert.equal(pct.data.percentOff, 20);
    assert.equal(pct.data.discountAmount, 1176);
    assert.equal(pct.data.amountDue, 4704);
    assert.equal(pct.data.duration, 'once');
    assert.match(pct.data.durationMessage, /primeiro pagamento/);
    assert.match(pct.data.durationMessage, /58,80/);
    assert.equal(pct.data.id, undefined);
    assert.equal(pct.data.coupon, undefined);

    const amt = await apply({ plan: 'annual', code: 'EURO2' });
    assert.equal(amt.res.status, 200);
    assert.equal(amt.data.amountOff, 200);
    assert.equal(amt.data.amountDue, 5680);
    assert.equal(amt.data.duration, 'forever');
    assert.match(amt.data.durationMessage, /renovações/);
  });

  it('recusa códigos no plano mensal de Portugal, nas duas APIs', async () => {
    const monthlyPage = await fetch(server.base + '/checkout?plan=monthly');
    assert.equal(monthlyPage.status, 200);
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);

    const promo = await apply({ plan: 'monthly', code: 'PLUS20' });
    assert.equal(promo.res.status, 404);

    const sub = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', email: 'a@b.pt', terms: true, promoCode: 'PLUS20' }),
    });
    assert.equal(sub.status, 400);
    assert.match((await sub.json()).error, /não é válido/);
  });

  it('recusa código inválido, inativo, expirado, moeda, produto e mínimo', async () => {
    for (const code of ['NOPE', 'INACTIVE', 'EXPIRED', 'GBPONLY']) {
      const { res, data } = await apply({ plan: 'annual', code });
      assert.equal(res.status, 400, code);
      assert.match(data.error, /não é válido/);
    }
    const product = await apply({ plan: 'annual', code: 'MONTHLYONLY' });
    assert.equal(product.res.status, 400);
    const min = await apply({ plan: 'annual', code: 'MIN50' });
    assert.equal(min.res.status, 200);
  });

  it('trata first_time_transaction sem email como pré-visualização pendente', async () => {
    const first = await apply({ plan: 'annual', code: 'FIRST' });
    assert.equal(first.res.status, 200);
    assert.equal(first.data.code, 'FIRST');
    assert.equal(first.data.firstTimeOnly, true);
    assert.equal(first.data.firstTimePending, true);
    assert.equal(first.data.amountDue, 4410);
  });

  it('descreve a duração repeating e o 100% no anual', async () => {
    const repeating = await apply({ plan: 'annual', code: 'REPEAT3' });
    assert.equal(repeating.res.status, 200);
    assert.equal(repeating.data.duration, 'repeating');
    assert.equal(repeating.data.durationInMonths, 3);
    assert.match(repeating.data.durationMessage, /3 meses/);
    assert.match(repeating.data.durationMessage, /58,80/);

    const full = await apply({ plan: 'annual', code: 'FULL' });
    assert.equal(full.res.status, 200);
    assert.equal(full.data.amountDue, 0);
    assert.equal(full.data.discountAmount, 5880);
  });
});

describe('Irlanda códigos promocionais (fixtures, sem Stripe live)', () => {
  const server = app({ COUNTRY: 'ie', STRIPE_PRICE_MONTHLY: 'price_ie_monthly_dummy', PROMO_FIXTURES: '1' });

  async function apply(body) {
    const res = await fetch(server.base + '/api/promo-codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('aceita percent_off e amount_off no anual e devolve o total sem IDs Stripe', async () => {
    const pct = await apply({ plan: 'annual', code: '  plus20  ' });
    assert.equal(pct.res.status, 200);
    assert.equal(pct.data.code, 'PLUS20');
    assert.equal(pct.data.percentOff, 20);
    assert.equal(pct.data.discountAmount, 3000);
    assert.equal(pct.data.amountDue, 12000);
    assert.equal(pct.data.duration, 'once');
    assert.match(pct.data.durationMessage, /first payment only/);
    assert.match(pct.data.durationMessage, /€150/);
    assert.equal(pct.data.id, undefined);
    assert.equal(pct.data.coupon, undefined);

    const amt = await apply({ plan: 'annual', code: 'EURO2' });
    assert.equal(amt.res.status, 200);
    assert.equal(amt.data.amountOff, 200);
    assert.equal(amt.data.amountDue, 14800);
    assert.equal(amt.data.duration, 'forever');
    assert.match(amt.data.durationMessage, /renewals/);
  });

  it('recusa códigos no plano mensal da Irlanda, nas duas APIs', async () => {
    const monthlyPage = await fetch(server.base + '/checkout?plan=monthly');
    assert.equal(monthlyPage.status, 200);
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);

    const promo = await apply({ plan: 'monthly', code: 'PLUS20' });
    assert.equal(promo.res.status, 404);

    const sub = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', email: 'a@b.ie', promoCode: 'PLUS20' }),
    });
    assert.equal(sub.status, 400);
    assert.match((await sub.json()).error, /not valid/);
  });

  it('recusa código inválido, inativo, expirado e moeda', async () => {
    for (const code of ['NOPE', 'INACTIVE', 'EXPIRED', 'GBPONLY']) {
      const { res, data } = await apply({ plan: 'annual', code });
      assert.equal(res.status, 400, code);
      assert.match(data.error, /not valid/);
    }
  });

  it('descreve o 100% no anual da Irlanda', async () => {
    const full = await apply({ plan: 'annual', code: 'FULL' });
    assert.equal(full.res.status, 200);
    assert.equal(full.data.amountDue, 0);
    assert.equal(full.data.discountAmount, 15000);
  });
});

describe('Reino Unido códigos promocionais (fixtures, sem Stripe live)', () => {
  const server = app({ COUNTRY: 'uk', STRIPE_PRICE_MONTHLY: 'price_uk_monthly_dummy', PROMO_FIXTURES: '1' });

  async function apply(body) {
    const res = await fetch(server.base + '/api/promo-codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('aceita percent_off e amount_off em GBP no anual e devolve o total sem IDs Stripe', async () => {
    const pct = await apply({ plan: 'annual', code: '  plus20  ' });
    assert.equal(pct.res.status, 200);
    assert.equal(pct.data.code, 'PLUS20');
    assert.equal(pct.data.percentOff, 20);
    assert.equal(pct.data.discountAmount, 2980);
    assert.equal(pct.data.amountDue, 11920);
    assert.equal(pct.data.duration, 'once');
    assert.match(pct.data.durationMessage, /first payment only/);
    assert.match(pct.data.durationMessage, /£149/);
    assert.equal(pct.data.id, undefined);
    assert.equal(pct.data.coupon, undefined);

    const amt = await apply({ plan: 'annual', code: 'GBPONLY' });
    assert.equal(amt.res.status, 200);
    assert.equal(amt.data.amountOff, 500);
    assert.equal(amt.data.amountDue, 14400);
  });

  it('recusa códigos no plano mensal do Reino Unido, nas duas APIs', async () => {
    const monthlyPage = await fetch(server.base + '/checkout?plan=monthly');
    assert.equal(monthlyPage.status, 200);
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.monthly.promoCodesEnabled, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);

    const promo = await apply({ plan: 'monthly', code: 'PLUS20' });
    assert.equal(promo.res.status, 404);

    const sub = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', email: 'a@b.uk', promoCode: 'PLUS20' }),
    });
    assert.equal(sub.status, 400);
    assert.match((await sub.json()).error, /not valid/);
  });

  it('recusa código inválido, inativo, expirado e moeda', async () => {
    for (const code of ['NOPE', 'INACTIVE', 'EXPIRED', 'EURO2']) {
      const { res, data } = await apply({ plan: 'annual', code });
      assert.equal(res.status, 400, code);
      assert.match(data.error, /not valid/);
    }
  });

  it('descreve o 100% no anual do Reino Unido', async () => {
    const full = await apply({ plan: 'annual', code: 'FULL' });
    assert.equal(full.res.status, 200);
    assert.equal(full.data.amountDue, 0);
    assert.equal(full.data.discountAmount, 14900);
  });
});

describe('Portugal crédito da consulta (fixtures, sem Stripe live)', () => {
  const secret = 'route-upgrade-secret';
  const server = app({
    COUNTRY: 'pt',
    STRIPE_PRICE_MONTHLY: 'price_pt_monthly_dummy',
    PROMO_FIXTURES: '1',
    UPGRADE_FIXTURES: '1',
    UPGRADE_TOKEN_SECRET: secret,
  });

  async function tokenFor(pi) {
    const { signUpgradeToken } = await import('../upgrade.js');
    return signUpgradeToken(pi, secret);
  }

  async function preview(body) {
    const res = await fetch(server.base + '/api/upgrade-credit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('liga a flag só no anual e serve o checkout com upgrade no URL', async () => {
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, true);
    assert.equal(cfg.plans.monthly.upgradeCreditEnabled, false);
    const token = await tokenFor('pi_upgrade_ok_3900');
    const page = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&upgrade=' + encodeURIComponent(token));
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /id="upgrade-row"/);
    assert.match(html, /Crédito da consulta/);
    assert.match(html, /id="promo"/);
    const promoStill = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS39');
    assert.equal(promoStill.status, 200);
  });

  it('pré-visualiza um token válido, aceita consulta antiga e recusa adulterado, reembolsado e já usado', async () => {
    const ok = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ok_3900') });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.data.amountDue, 1980);
    assert.equal(ok.data.discountAmount, 3900);
    assert.equal(ok.data.paymentIntentId, undefined);

    const tampered = await preview({ plan: 'annual', token: (await tokenFor('pi_upgrade_ok_3900')) + 'x' });
    assert.equal(tampered.res.status, 400);

    const older = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_expired') });
    assert.equal(older.res.status, 200);
    assert.equal(older.data.discountAmount, 3900);
    assert.equal(older.data.amountDue, 1980);

    const refunded = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_refunded') });
    assert.equal(refunded.res.status, 400);
    assert.match(refunded.data.error, /reembolsado/);

    const used = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_redeemed') });
    assert.equal(used.res.status, 400);
    assert.match(used.data.error, /já foi utilizado/);

    const weightLoss = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_pt_weight_loss') });
    assert.equal(weightLoss.res.status, 400);
    assert.equal(weightLoss.data.code, 'not_eligible');
    assert.match(weightLoss.data.error, /medicina geral/);
  });

  it('limita ao preço do plano e trata o mínimo cobrável', async () => {
    const above = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_above') });
    assert.equal(above.res.status, 200);
    assert.equal(above.data.amountDue, 0);
    assert.equal(above.data.discountAmount, 5880);

    const min = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_min') });
    assert.equal(min.res.status, 200);
    assert.equal(min.data.amountDue, 0);
    assert.equal(min.data.waivedRemainder, 40);
  });

  it('não acumula com código promocional e recusa o mensal', async () => {
    const token = await tokenFor('pi_upgrade_ok_3900');
    const stacked = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        plan: 'annual', email: 'a@b.pt', terms: true, promoCode: 'PLUS20', upgradeToken: token,
      }),
    });
    assert.equal(stacked.status, 400);
    assert.match((await stacked.json()).error, /não pode ser combinado/);

    const monthly = await preview({ plan: 'monthly', token });
    assert.equal(monthly.res.status, 404);

    const created = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'a@b.pt', terms: true, upgradeToken: token }),
    });
    assert.equal(created.status, 200);
    const body = await created.json();
    assert.equal(body.subscriptionId.startsWith('sub_upgrade_'), true);
  });
});

describe('crédito da consulta desligado sem segredo', () => {
  const pt = app({ COUNTRY: 'pt', UPGRADE_FIXTURES: '1' });
  const uk = app({ COUNTRY: 'uk', UPGRADE_FIXTURES: '1' });
  const ie = app({ COUNTRY: 'ie', UPGRADE_FIXTURES: '1' });

  it('sem UPGRADE_TOKEN_SECRET o anual continua com ?promo= e a API devolve 404', async () => {
    for (const server of [pt, uk, ie]) {
      await server.ready;
      const cfg = await configOf(server.base);
      assert.equal(cfg.plans.annual.upgradeCreditEnabled, false);
      assert.equal(cfg.plans.annual.promoCodesEnabled, true);
      const preview = await fetch(server.base + '/api/upgrade-credit', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan: 'annual', token: 'v1.abc.def' }),
      });
      assert.equal(preview.status, 404);
      const page = await fetch(server.base + '/checkout?plan=annual&promo=UPGRADEPLUS39');
      assert.equal(page.status, 200);
    }
  });
});

describe('Irlanda crédito da consulta (fixtures, sem Stripe live)', () => {
  const secret = 'route-upgrade-secret-ie';
  const server = app({
    COUNTRY: 'ie',
    STRIPE_PRICE_MONTHLY: 'price_ie_monthly_dummy',
    PROMO_FIXTURES: '1',
    UPGRADE_FIXTURES: '1',
    UPGRADE_TOKEN_SECRET: secret,
  });

  async function tokenFor(pi) {
    const { signUpgradeToken } = await import('../upgrade.js');
    return signUpgradeToken(pi, secret);
  }

  async function preview(body) {
    const res = await fetch(server.base + '/api/upgrade-credit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('liga a flag só no anual e serve o checkout com upgrade no URL', async () => {
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, true);
    assert.equal(cfg.plans.monthly.upgradeCreditEnabled, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    const token = await tokenFor('pi_upgrade_ie_ok_3900');
    const page = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&upgrade=' + encodeURIComponent(token));
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /id="upgrade-row"/);
    assert.match(html, /Consultation credit/);
    assert.match(html, /id="promo"/);
  });

  it('pré-visualiza o crédito em EUR, aceita consulta antiga e recusa token adulterado e moeda GBP', async () => {
    const ok = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ie_ok_3900') });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.data.amountDue, 11100);
    assert.equal(ok.data.discountAmount, 3900);
    assert.match(ok.data.durationMessage, /first payment only/);
    assert.match(ok.data.durationMessage, /€150/);

    const tampered = await preview({ plan: 'annual', token: (await tokenFor('pi_upgrade_ie_ok_3900')) + 'x' });
    assert.equal(tampered.res.status, 400);

    const older = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ie_expired') });
    assert.equal(older.res.status, 200);
    assert.equal(older.data.discountAmount, 3900);
    assert.equal(older.data.amountDue, 11100);

    const gbp = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_ok_3900') });
    assert.equal(gbp.res.status, 400);

    const adhd = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ie_adhd') });
    assert.equal(adhd.res.status, 400);
    assert.equal(adhd.data.code, 'not_eligible');
    assert.match(adhd.data.error, /GP consultations included/);
  });

  it('limita ao preço do plano, trata o mínimo cobrável e recusa o mensal', async () => {
    const above = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ie_above') });
    assert.equal(above.res.status, 200);
    assert.equal(above.data.amountDue, 0);
    assert.equal(above.data.discountAmount, 15000);

    const min = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ie_min') });
    assert.equal(min.res.status, 200);
    assert.equal(min.data.amountDue, 0);
    assert.equal(min.data.waivedRemainder, 40);

    const monthly = await preview({ plan: 'monthly', token: await tokenFor('pi_upgrade_ie_ok_3900') });
    assert.equal(monthly.res.status, 404);

    const created = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'a@b.ie', upgradeToken: await tokenFor('pi_upgrade_ie_ok_3900') }),
    });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).subscriptionId.startsWith('sub_upgrade_'), true);
  });
});

describe('Reino Unido crédito da consulta (fixtures, sem Stripe live)', () => {
  const secret = 'route-upgrade-secret-uk';
  const server = app({
    COUNTRY: 'uk',
    STRIPE_PRICE_MONTHLY: 'price_uk_monthly_dummy',
    PROMO_FIXTURES: '1',
    UPGRADE_FIXTURES: '1',
    UPGRADE_TOKEN_SECRET: secret,
  });

  async function tokenFor(pi) {
    const { signUpgradeToken } = await import('../upgrade.js');
    return signUpgradeToken(pi, secret);
  }

  async function preview(body) {
    const res = await fetch(server.base + '/api/upgrade-credit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  }

  it('liga a flag só no anual e serve o checkout com upgrade no URL', async () => {
    const cfg = await configOf(server.base);
    assert.equal(cfg.plans.annual.upgradeCreditEnabled, true);
    assert.equal(cfg.plans.monthly.upgradeCreditEnabled, false);
    assert.equal(cfg.plans.annual.promoCodesEnabled, true);
    const token = await tokenFor('pi_upgrade_gbp_ok_3900');
    const page = await fetch(server.base + '/checkout?plan=annual&utm_source=phonecall&upgrade=' + encodeURIComponent(token));
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /id="upgrade-row"/);
    assert.match(html, /Consultation credit/);
    assert.match(html, /id="promo"/);
  });

  it('pré-visualiza o crédito em GBP, aceita consulta antiga e recusa token adulterado e moeda EUR', async () => {
    const ok = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_ok_3900') });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.data.amountDue, 11000);
    assert.equal(ok.data.discountAmount, 3900);
    assert.match(ok.data.durationMessage, /first payment only/);
    assert.match(ok.data.durationMessage, /£149/);

    const tampered = await preview({ plan: 'annual', token: (await tokenFor('pi_upgrade_gbp_ok_3900')) + 'x' });
    assert.equal(tampered.res.status, 400);

    const older = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_expired') });
    assert.equal(older.res.status, 200);
    assert.equal(older.data.discountAmount, 3900);
    assert.equal(older.data.amountDue, 11000);

    const eur = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_ok_3900') });
    assert.equal(eur.res.status, 400);

    const online = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_online_4500') });
    assert.equal(online.res.status, 200);
    assert.equal(online.data.discountAmount, 4500);
    assert.equal(online.data.amountDue, 10400);

    const shop = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_shop_order') });
    assert.equal(shop.res.status, 400);
    assert.equal(shop.data.code, 'not_consultation');

    const subscription = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_subscription') });
    assert.equal(subscription.res.status, 400);
    assert.equal(subscription.data.code, 'not_consultation');

    const children = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_children') });
    assert.equal(children.res.status, 400);
    assert.equal(children.data.code, 'not_eligible');
    const triage = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_children_triage') });
    assert.equal(triage.res.status, 400);
    assert.equal(triage.data.code, 'not_eligible');
    const dermatology = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_dermatology') });
    assert.equal(dermatology.res.status, 400);
    assert.equal(dermatology.data.code, 'not_eligible');
  });

  it('limita ao preço do plano, trata o mínimo cobrável e recusa o mensal', async () => {
    const above = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_above') });
    assert.equal(above.res.status, 200);
    assert.equal(above.data.amountDue, 0);
    assert.equal(above.data.discountAmount, 14900);

    const min = await preview({ plan: 'annual', token: await tokenFor('pi_upgrade_gbp_min') });
    assert.equal(min.res.status, 200);
    assert.equal(min.data.amountDue, 0);
    assert.equal(min.data.waivedRemainder, 20);

    const monthly = await preview({ plan: 'monthly', token: await tokenFor('pi_upgrade_gbp_ok_3900') });
    assert.equal(monthly.res.status, 404);

    const created = await fetch(server.base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'a@b.uk', upgradeToken: await tokenFor('pi_upgrade_gbp_ok_3900') }),
    });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).subscriptionId.startsWith('sub_upgrade_'), true);
  });
});
