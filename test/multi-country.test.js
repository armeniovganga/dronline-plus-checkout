import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { describe, test, before, after } from 'node:test';
import Stripe from 'stripe';
import {
  getCountry,
  isPlanOffered,
  resolveCountryId,
} from '../countries.js';

const root = path.resolve(import.meta.dirname, '..');

function childEnv(overrides) {
  const env = { ...process.env, ...overrides };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) delete env[key];
  }
  return env;
}

function runServer(overrides, needle) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: childEnv(overrides),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      done(new Error('timeout waiting for server\n' + out));
    }, 8000);
    function done(err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    }
    function onData(buf) {
      out += buf.toString();
      if (!settled && out.includes(needle)) {
        child.kill('SIGTERM');
        child.once('exit', () => done(null, out));
      }
    }
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      if (!out.includes(needle)) done(new Error(`exit ${code}\n${out}`));
    });
  });
}

describe('country config', { concurrency: 1 }, () => {
  test('host selects the country and production hosts ignore ?country=', () => {
    assert.equal(resolveCountryId('plus.dronline.uk'), 'uk');
    assert.equal(resolveCountryId('www.plus.dronline.uk'), 'uk');
    assert.equal(resolveCountryId('plus.dronline.pt'), 'pt');
    assert.equal(resolveCountryId('www.plus.dronline.pt'), 'pt');
    assert.equal(resolveCountryId('plus.dronline.ie'), 'ie');
    assert.equal(resolveCountryId('www.plus.dronline.ie'), 'ie');
    assert.equal(resolveCountryId('plus.dronline.uk', 'pt'), 'uk');
    assert.equal(resolveCountryId('PLUS.DRONLINE.IE:443'), 'ie');
    assert.equal(resolveCountryId('preview.gangasdigital.pt', 'pt'), 'uk');
    assert.equal(resolveCountryId('pt.localhost'), 'pt');
    assert.equal(resolveCountryId('127.0.0.1', 'ie'), 'ie');
    assert.equal(resolveCountryId('localhost', 'nope'), 'uk');
  });

  test('UK plans, methods and copy stay the current checkout', () => {
    const uk = getCountry('uk');
    assert.equal(uk.plans.annual.amount, 14900);
    assert.equal(uk.plans.annual.currency, 'gbp');
    assert.equal(uk.plans.annual.lookupKey, 'dronline_plus_uk_upfront_v1');
    assert.equal(uk.plans.monthly.amount, 1499);
    assert.equal(uk.plans.monthly.lookupKey, 'dronline_plus_uk_monthly_v1');
    assert.deepEqual(uk.paymentMethods, ['card', 'link']);
    assert.deepEqual(uk.expressCheckout, { applePay: 'auto', googlePay: 'auto', link: 'auto' });
    assert.equal(uk.paymentElementLayout, 'tabs');
    assert.equal(uk.consentRequired, false);
    assert.equal(uk.locale, 'en-GB');
    assert.equal(uk.plansUrl, 'https://dronline.uk/dronlineplus/');
    assert.deepEqual(uk.copy.perks, [
      'GP appointments when you need them (T&Cs apply)',
      'The same GP, every time',
      "Refund within 14 days if you're not happy",
    ]);
    assert.equal(uk.plans.annual.description, '12 months of access, paid once. Renews automatically at £149 a year.');
    assert.equal(uk.plans.monthly.description, '12 months of access, paid monthly (£179.88 in total). Renews automatically.');
  });

  test('PT and IE are annual-only until a monthly price is set', () => {
    for (const id of ['pt', 'ie']) {
      const country = getCountry(id);
      assert.equal(isPlanOffered(country.plans.annual), true);
      assert.equal(isPlanOffered(country.plans.monthly), false);
      assert.equal(country.plans.annual.currency, 'eur');
      assert.equal(country.plans.annual.itemId, 'plus_annual');
    }
    assert.equal(getCountry('pt').plans.annual.amount, 5880);
    assert.equal(getCountry('ie').plans.annual.amount, 15000);
    assert.deepEqual(getCountry('pt').paymentMethods, ['card', 'klarna', 'paypal']);
    assert.equal(getCountry('pt').expressCheckout, null);
    assert.equal(getCountry('pt').consentRequired, true);
    assert.equal(getCountry('pt').locale, 'pt-PT');
    assert.equal(getCountry('pt').stripeLocale, 'pt');
    assert.deepEqual(getCountry('ie').paymentMethods, ['card', 'klarna', 'link', 'amazon_pay']);
    assert.equal(getCountry('ie').expressCheckout.applePay, 'auto');
    assert.equal(getCountry('ie').expressCheckout.link, 'auto');
    assert.equal(getCountry('ie').expressCheckout.amazonPay, 'auto');
    assert.equal(getCountry('ie').expressCheckout.googlePay, 'never');
    assert.equal(getCountry('ie').consentRequired, false);
    assert.equal(getCountry('ie').termsNote, null);
  });

  test('a country without keys is unavailable and does not drop the UK', () => {
    const prev = process.env.STRIPE_SECRET_KEY_PT;
    const prevPk = process.env.STRIPE_PUBLISHABLE_KEY_PT;
    delete process.env.STRIPE_SECRET_KEY_PT;
    delete process.env.STRIPE_PUBLISHABLE_KEY_PT;
    try {
      assert.equal(getCountry('pt').available, false);
      assert.equal(getCountry('pt').plansUrl, 'https://dronline.pt/dronlineplus/');
    } finally {
      if (prev === undefined) delete process.env.STRIPE_SECRET_KEY_PT;
      else process.env.STRIPE_SECRET_KEY_PT = prev;
      if (prevPk === undefined) delete process.env.STRIPE_PUBLISHABLE_KEY_PT;
      else process.env.STRIPE_PUBLISHABLE_KEY_PT = prevPk;
    }
  });
});

describe('process start', { concurrency: 1 }, () => {
  const blank = {
    COUNTRY: '',
    STRIPE_SECRET_KEY: '',
    STRIPE_PUBLISHABLE_KEY: '',
    STRIPE_WEBHOOK_SECRET: '',
    STRIPE_SECRET_KEY_UK: '',
    STRIPE_PUBLISHABLE_KEY_UK: '',
    STRIPE_WEBHOOK_SECRET_UK: '',
    STRIPE_SECRET_KEY_PT: '',
    STRIPE_PUBLISHABLE_KEY_PT: '',
    STRIPE_WEBHOOK_SECRET_PT: '',
    STRIPE_SECRET_KEY_IE: '',
    STRIPE_PUBLISHABLE_KEY_IE: '',
    STRIPE_WEBHOOK_SECRET_IE: '',
    STRIPE_PRICE_ANNUAL: '',
    STRIPE_PRICE_MONTHLY: '',
    STRIPE_PRICE_ANNUAL_PT: '',
    STRIPE_PRICE_ANNUAL_IE: '',
  };

  test('refuses to boot with no Stripe keys', async () => {
    const child = spawn(process.execPath, ['server.js'], { cwd: root, env: childEnv(blank), stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (buf) => { err += buf.toString(); });
    const [code] = await once(child, 'exit');
    assert.notEqual(code, 0);
    assert.match(err, /STRIPE_SECRET_KEY/);
  });

  test('boots with only the UK keys and keeps the UK log line', async () => {
    const out = await runServer({
      ...blank,
      STRIPE_SECRET_KEY: 'sk_test_uk_dummy_key_123',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_uk_dummy_key_123',
      STRIPE_PRICE_ANNUAL: 'price_uk_annual',
      STRIPE_PRICE_MONTHLY: 'price_uk_monthly',
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_BASE_URL: 'http://localhost:3000',
    }, 'Checkout Plus a correr em http://localhost:3000 (Stripe TEST)');
    assert.match(out, /Stripe TEST/);
    assert.doesNotMatch(out, /pt:TEST/);
  });

  test('boots with UK and dummy PT/IE keys', async () => {
    const out = await runServer({
      ...blank,
      STRIPE_SECRET_KEY: 'sk_test_uk_dummy_key_123',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_uk_dummy_key_123',
      STRIPE_SECRET_KEY_PT: 'sk_test_pt_dummy_key_123',
      STRIPE_PUBLISHABLE_KEY_PT: 'pk_test_pt_dummy_key_123',
      STRIPE_SECRET_KEY_IE: 'sk_test_ie_dummy_key_123',
      STRIPE_PUBLISHABLE_KEY_IE: 'pk_test_ie_dummy_key_123',
      STRIPE_PRICE_ANNUAL: 'price_uk_annual',
      STRIPE_PRICE_MONTHLY: 'price_uk_monthly',
      STRIPE_PRICE_ANNUAL_PT: 'price_pt_annual',
      STRIPE_PRICE_ANNUAL_IE: 'price_ie_annual',
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_BASE_URL: 'http://localhost:3000',
    }, 'uk:TEST, pt:TEST, ie:TEST');
    assert.match(out, /uk:TEST, pt:TEST, ie:TEST/);
  });
});

describe('http', { concurrency: 1 }, () => {
  let server;
  let port;
  let dataDir;
  const stripe = new Stripe('sk_test_uk_dummy_key_123');

  function req({ method = 'GET', path: reqPath = '/', host = '127.0.0.1', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const r = http.request({
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: { Host: host, ...headers },
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      r.on('error', reject);
      if (body) r.write(body);
      r.end();
    });
  }

  function configFrom(body) {
    return JSON.parse(body.replace(/^window\.APP_CONFIG = /, '').replace(/;$/, ''));
  }

  before(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'dro-plus-'));
    process.env.DATA_DIR = dataDir;
    process.env.BASE_PATH = '';
    process.env.COUNTRY = '';
    process.env.ALLOW_INDEXING = '';
    process.env.GTM_ID = 'GTM-W94XS28Z';
    process.env.COOKIE_DOMAIN = '.dronline.uk';
    process.env.PLANS_URL = '';
    process.env.STRIPE_SECRET_KEY = 'sk_test_uk_dummy_key_123';
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_uk_dummy_key_123';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_uk_test_secret_value';
    process.env.STRIPE_PRICE_ANNUAL = 'price_uk_annual';
    process.env.STRIPE_PRICE_MONTHLY = 'price_uk_monthly';
    process.env.STRIPE_SECRET_KEY_PT = 'sk_test_pt_dummy_key_123';
    process.env.STRIPE_PUBLISHABLE_KEY_PT = 'pk_test_pt_dummy_key_123';
    process.env.STRIPE_WEBHOOK_SECRET_PT = 'whsec_pt_test_secret_value';
    process.env.STRIPE_PRICE_ANNUAL_PT = 'price_pt_annual';
    process.env.STRIPE_SECRET_KEY_IE = 'sk_test_ie_dummy_key_123';
    process.env.STRIPE_PUBLISHABLE_KEY_IE = 'pk_test_ie_dummy_key_123';
    process.env.STRIPE_WEBHOOK_SECRET_IE = 'whsec_ie_test_secret_value';
    process.env.STRIPE_PRICE_ANNUAL_IE = 'price_ie_annual';
    const { buildApp } = await import('../server.js');
    server = buildApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  test('UK entry routes redirect to dronline.uk and keep the query string', async () => {
    const home = await req({ path: '/?utm_source=google&_gl=1abc&fbclid=fb&gclid=g', host: 'plus.dronline.uk' });
    assert.equal(home.status, 302);
    assert.equal(home.headers.location, 'https://dronline.uk/dronlineplus/?utm_source=google&_gl=1abc&fbclid=fb&gclid=g');
    assert.equal(home.headers['x-robots-tag'], 'noindex, nofollow');

    const plus = await req({ path: '/plus?utm_term=a%20b&_gl=z', host: 'www.plus.dronline.uk' });
    assert.equal(plus.status, 302);
    assert.equal(plus.headers.location, 'https://dronline.uk/dronlineplus/?utm_term=a%20b&_gl=z');

    const bare = await req({ path: '/', host: 'plus.dronline.uk' });
    assert.equal(bare.headers.location, 'https://dronline.uk/dronlineplus/');

    const missing = await req({ path: '/checkout?plan=nope&utm_campaign=c&_gl=9', host: 'plus.dronline.uk' });
    assert.equal(missing.status, 302);
    assert.equal(missing.headers.location, 'https://dronline.uk/dronlineplus/?utm_campaign=c&_gl=9');
  });

  test('UK legacy plan slug redirects inside checkout and keeps attribution', async () => {
    const res = await req({ path: '/checkout?plan=anual&utm_source=google&_gl=1abc', host: 'plus.dronline.uk' });
    assert.equal(res.status, 302);
    const url = new URL(res.headers.location, 'https://plus.dronline.uk');
    assert.equal(url.pathname, '/checkout');
    assert.equal(url.searchParams.get('plan'), 'annual');
    assert.equal(url.searchParams.get('utm_source'), 'google');
    assert.equal(url.searchParams.get('_gl'), '1abc');
  });

  test('UK checkout and config match the live payment methods and prices', async () => {
    const page = await req({ path: '/checkout?plan=annual&utm_source=google', host: 'plus.dronline.uk' });
    assert.equal(page.status, 200);
    assert.match(page.body, /lang="en-GB"/);
    assert.match(page.body, /<meta name="robots" content="noindex">/);
    assert.match(page.body, /GP appointments when you need them \(T&amp;Cs apply\)/);
    assert.match(page.body, /The same GP, every time/);
    assert.match(page.body, /Refund within 14 days if you&#39;re not happy|Refund within 14 days if you're not happy/);
    assert.match(page.body, /Pay and subscribe/);
    assert.match(page.body, /id="express-checkout-element"/);
    assert.match(page.body, /https:\/\/dronline\.uk\/wp-content\/uploads\/2026\/12\/Dr\.Online_Plus_UK_Terms_Cyber_Days\.pdf/);
    assert.match(page.body, /By subscribing you agree to the /);
    assert.doesNotMatch(page.body, /id="terms-consent"/);
    assert.doesNotMatch(page.body, /Klarna|PayPal|Pagar e subscrever/);

    const cfgRes = await req({ path: '/config.js?country=pt', host: 'plus.dronline.uk' });
    const cfg = configFrom(cfgRes.body);
    assert.equal(cfg.country, 'uk');
    assert.equal(cfg.locale, 'en-GB');
    assert.equal(cfg.gtmId, 'GTM-W94XS28Z');
    assert.equal(cfg.cookieDomain, '.dronline.uk');
    assert.equal(cfg.plansUrl, 'https://dronline.uk/dronlineplus/');
    assert.deepEqual(cfg.paymentMethods, ['card', 'link']);
    assert.deepEqual(cfg.expressCheckout, { applePay: 'auto', googlePay: 'auto', link: 'auto' });
    assert.equal(cfg.paymentElementLayout, 'tabs');
    assert.equal(cfg.consentRequired, false);
    assert.equal(cfg.plans.annual.amount, 14900);
    assert.equal(cfg.plans.annual.currency, 'gbp');
    assert.equal(cfg.plans.annual.itemId, 'plus_annual');
    assert.equal(cfg.plans.monthly.amount, 1499);
    assert.equal(cfg.stripePublishableKey, 'pk_test_uk_dummy_key_123');
    assert.doesNotMatch(cfgRes.body, /sk_test_|whsec_|price_uk/);
  });

  test('UK success page keeps the English confirmation copy', async () => {
    const page = await req({ path: '/success', host: 'plus.dronline.uk' });
    assert.match(page.body, /lang="en-GB"/);
    assert.match(page.body, /Welcome to Dr\.Online Plus/);
    assert.match(page.body, /We've emailed your receipt and the next steps to book your first appointment\./);
    assert.match(page.body, /href="https:\/\/dronline\.uk\/"/);
    assert.match(page.body, /href="https:\/\/dronline\.uk\/dronlineplus\/#pricing"/);
  });

  test('localhost defaults to the UK and ?country= switches only there', async () => {
    const uk = configFrom((await req({ path: '/config.js' })).body);
    assert.equal(uk.country, 'uk');
    const pt = configFrom((await req({ path: '/config.js?country=pt' })).body);
    assert.equal(pt.country, 'pt');
    assert.equal(pt.locale, 'pt-PT');
    assert.equal(pt.plans.annual.amount, 5880);
    const page = await req({ path: '/checkout?plan=annual&country=pt' });
    assert.match(page.body, /config\.js\?country=pt/);
    assert.match(page.body, /lang="pt-PT"/);
    const ieOnUkHost = configFrom((await req({ path: '/config.js?country=ie', host: 'plus.dronline.uk' })).body);
    assert.equal(ieOnUkHost.country, 'uk');
  });

  test('PT checkout renders Portuguese annual pricing config and the consent checkbox', async () => {
    const page = await req({ path: '/checkout?plan=annual&utm_source=meta', host: 'plus.dronline.pt' });
    assert.equal(page.status, 200);
    assert.match(page.body, /config\.js\?country=pt/);
    assert.match(page.body, /lang="pt-PT"/);
    assert.match(page.body, /<meta name="robots" content="noindex">/);
    assert.match(page.body, /Pagar e subscrever/);
    assert.match(page.body, /Dados de pagamento/);
    assert.match(page.body, /Consultas de medicina geral sempre que precisar/);
    assert.match(page.body, /id="terms-consent"/);
    assert.match(page.body, /Li e aceito os /);
    assert.match(page.body, /https:\/\/dronline\.pt\/wp-content\/uploads\/2026\/11\/Dr\.Online_Plus_PT_Terms_of_Use\.pdf/);
    assert.match(page.body, /https:\/\/dronline\.pt\/terms/);
    assert.match(page.body, /https:\/\/dronline\.pt\/privacy-policy/);
    assert.match(page.body, /I have read and accept the /);
    assert.doesNotMatch(page.body, /id="express-checkout-element"/);
    assert.equal(page.headers['x-robots-tag'], 'noindex, nofollow');

    const cfg = configFrom((await req({ path: '/config.js', host: 'www.plus.dronline.pt' })).body);
    assert.equal(cfg.country, 'pt');
    assert.equal(cfg.currency || cfg.plans.annual.currency, 'eur');
    assert.equal(cfg.plans.annual.amount, 5880);
    assert.equal(cfg.plans.annual.itemId, 'plus_annual');
    assert.equal(cfg.plans.annual.priceNote, '4,90 € / mês, faturado anualmente');
    assert.equal(cfg.plans.monthly, undefined);
    assert.deepEqual(cfg.paymentMethods, ['card', 'klarna', 'paypal']);
    assert.equal(cfg.expressCheckout, null);
    assert.equal(cfg.consentRequired, true);
    assert.equal(cfg.stripeLocale, 'pt');
    assert.equal(cfg.gtmId, 'GTM-W94XS28Z');
    assert.equal(cfg.stripePublishableKey, 'pk_test_pt_dummy_key_123');
    assert.equal(
      new Intl.NumberFormat(cfg.locale, { style: 'currency', currency: 'EUR' }).format(cfg.plans.annual.amount / 100).replace(/\u00a0/g, ' '),
      '58,80 €',
    );
  });

  test('PT and IE entry routes redirect to their plans pages with the query string', async () => {
    const pt = await req({ path: '/?utm_source=google&_gl=1abc&fbclid=fb', host: 'plus.dronline.pt' });
    assert.equal(pt.status, 302);
    assert.equal(pt.headers.location, 'https://dronline.pt/dronlineplus/?utm_source=google&_gl=1abc&fbclid=fb');

    const ptMonthly = await req({ path: '/checkout?plan=monthly&utm_medium=cpc&_gl=keep', host: 'plus.dronline.pt' });
    assert.equal(ptMonthly.status, 302);
    assert.equal(ptMonthly.headers.location, 'https://dronline.pt/dronlineplus/?utm_medium=cpc&_gl=keep');

    const ie = await req({ path: '/plus?gclid=abc&_gl=1', host: 'www.plus.dronline.ie' });
    assert.equal(ie.status, 302);
    assert.equal(ie.headers.location, 'https://dronline.ie/dronlineplus/?gclid=abc&_gl=1');

    const ieBad = await req({ path: '/checkout?_gl=zz&utm_source=google', host: 'plus.dronline.ie' });
    assert.equal(ieBad.headers.location, 'https://dronline.ie/dronlineplus/?_gl=zz&utm_source=google');
  });

  test('IE checkout is English, annual, with Klarna and express wallets, and no terms checkbox', async () => {
    const page = await req({ path: '/checkout?plan=annual', host: 'plus.dronline.ie' });
    assert.equal(page.status, 200);
    assert.match(page.body, /lang="en-IE"/);
    assert.match(page.body, /Pay and subscribe/);
    assert.match(page.body, /id="express-checkout-element"/);
    assert.doesNotMatch(page.body, /id="terms-consent"/);
    assert.doesNotMatch(page.body, /By subscribing you agree/);
    assert.match(page.body, /<meta name="robots" content="noindex">/);

    const cfg = configFrom((await req({ path: '/config.js', host: 'plus.dronline.ie' })).body);
    assert.equal(cfg.country, 'ie');
    assert.equal(cfg.locale, 'en-IE');
    assert.equal(cfg.plans.annual.amount, 15000);
    assert.equal(cfg.plans.annual.currency, 'eur');
    assert.equal(cfg.plans.annual.itemId, 'plus_annual');
    assert.equal(cfg.plans.annual.priceNote, '€12.50 / month, billed annually');
    assert.equal(cfg.plans.monthly, undefined);
    assert.deepEqual(cfg.paymentMethods, ['card', 'klarna', 'link', 'amazon_pay']);
    assert.equal(cfg.expressCheckout.applePay, 'auto');
    assert.equal(cfg.expressCheckout.link, 'auto');
    assert.equal(cfg.expressCheckout.amazonPay, 'auto');
    assert.equal(cfg.expressCheckout.googlePay, 'never');
    assert.equal(cfg.consentRequired, false);
    assert.equal(cfg.gtmId, 'GTM-W94XS28Z');
    assert.equal(
      new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(150),
      '€150.00',
    );
  });

  test('PT without keys redirects checkout, including a valid plan', async () => {
    const secret = process.env.STRIPE_SECRET_KEY_PT;
    const publishable = process.env.STRIPE_PUBLISHABLE_KEY_PT;
    delete process.env.STRIPE_SECRET_KEY_PT;
    delete process.env.STRIPE_PUBLISHABLE_KEY_PT;
    try {
      const res = await req({ path: '/checkout?plan=annual&utm_source=google&_gl=1', host: 'plus.dronline.pt' });
      assert.equal(res.status, 302);
      assert.equal(res.headers.location, 'https://dronline.pt/dronlineplus/?utm_source=google&_gl=1');
      const uk = await req({ path: '/checkout?plan=annual', host: 'plus.dronline.uk' });
      assert.equal(uk.status, 200);
    } finally {
      process.env.STRIPE_SECRET_KEY_PT = secret;
      process.env.STRIPE_PUBLISHABLE_KEY_PT = publishable;
    }
  });

  test('subscription API validates in the country language before calling Stripe', async () => {
    const uk = await req({
      method: 'POST',
      path: '/api/subscriptions',
      host: 'plus.dronline.uk',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'not-an-email' }),
    });
    assert.equal(uk.status, 400);
    assert.equal(JSON.parse(uk.body).error, 'Please enter a valid email address.');

    const ptPlan = await req({
      method: 'POST',
      path: '/api/subscriptions',
      host: 'plus.dronline.pt',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', email: 'ana@example.com' }),
    });
    assert.equal(ptPlan.status, 400);
    assert.equal(JSON.parse(ptPlan.body).error, 'Plano inválido.');

    const ptConsent = await req({
      method: 'POST',
      path: '/api/subscriptions',
      host: 'plus.dronline.pt',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'ana@example.com', name: 'Ana' }),
    });
    assert.equal(ptConsent.status, 400);
    assert.equal(JSON.parse(ptConsent.body).error, 'Aceite os termos para continuar.');
  });

  test('invoice.paid keeps the Stripe event id and stores the CAPI id separately', async () => {
    const payload = JSON.stringify({
      id: 'evt_test_invoice_1',
      object: 'event',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_test_1',
          object: 'invoice',
          amount_paid: 14900,
          currency: 'gbp',
          billing_reason: 'subscription_create',
          parent: {
            subscription_details: {
              subscription: 'sub_test_1',
              metadata: { plan: 'annual', country: 'uk', utm_source: 'google' },
            },
          },
        },
      },
    });
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({
      payload,
      secret: process.env.STRIPE_WEBHOOK_SECRET,
    });
    const res = await req({
      method: 'POST',
      path: '/webhooks/stripe',
      host: 'plus.dronline.uk',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
      body: payload,
    });
    assert.equal(res.status, 200, res.body);
    const lines = (await readFile(path.join(dataDir, 'stripe-events.jsonl'), 'utf8')).trim().split('\n');
    const record = JSON.parse(lines.at(-1));
    assert.equal(record.event_id, 'evt_test_invoice_1');
    assert.equal(record.capi_event_id, 'purchase_in_test_1');
    assert.equal(record.transaction_id, 'in_test_1');
    assert.equal(record.currency, 'GBP');
    assert.equal(record.country, 'uk');
    assert.notEqual(record.event_id, record.capi_event_id);

    const wrongHost = await req({
      method: 'POST',
      path: '/webhooks/stripe',
      host: 'plus.dronline.pt',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
      body: payload,
    });
    assert.equal(wrongHost.status, 400);
  });
});
