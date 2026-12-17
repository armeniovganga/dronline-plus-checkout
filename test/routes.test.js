import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, it, before, after } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let portCursor = 21000 + (process.pid % 200) * 20;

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
    assert.deepEqual(cfg.paymentMethods, ['card', 'link', 'klarna', 'paypal']);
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
    assert.equal(cfg.plans.annual.description, '12 meses de acesso, pagos de uma vez. Renova automaticamente a 58,80 € por ano.');
  });

  it('aceita o slug antigo mensal', async () => {
    const res = await fetch(server.base + '/checkout?plan=mensal&utm_campaign=plus', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/checkout?plan=monthly&utm_campaign=plus');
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
    assert.equal(cfg.plans.annual.description, '12 months of cover, paid once. Renews automatically at €150 a year.');
    assert.equal(cfg.plans.annual.billingNote, undefined);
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
  });
});
