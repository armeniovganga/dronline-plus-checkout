// Arranca uk, pt e ie com chaves de teste falsas e verifica rotas, moeda e língua.
// Não chama a API do Stripe: no UK os Price IDs fictícios dispensam o lookup;
// em pt/ie, sem Price IDs, o montante fica por preencher (vem do Stripe em produção).
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { COUNTRIES, countryFromEnv, formatMoney } from '../countries.js';
import { PLANS } from '../plans.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const kids = [];

function parseConfig(body) {
  const context = { window: {} };
  vm.runInNewContext(body, context);
  return context.window.APP_CONFIG;
}

function start(name, env, port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: {
        ...env,
        PORT: String(port),
        HOST: '127.0.0.1',
        STRIPE_SECRET_KEY: 'sk_test_smoke',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_smoke',
        STRIPE_WEBHOOK_SECRET: '',
        GTM_ID: '',
        GA4_ID: '',
        ALLOW_INDEXING: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    kids.push(child);
    let logs = '';
    const onData = (buf) => {
      logs += buf.toString();
      if (logs.includes('Checkout Plus')) resolve(child);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (buf) => { logs += buf.toString(); });
    child.on('exit', (code) => {
      if (code) reject(new Error(`${name} saiu com ${code}\n${logs}`));
    });
    setTimeout(() => reject(new Error(`${name} não arrancou\n${logs}`)), 8000);
  });
}

async function text(url, opts = {}) {
  const res = await fetch(url, { redirect: 'manual', ...opts });
  const body = await res.text();
  return { res, body };
}

function unitChecks() {
  assert.equal(countryFromEnv({}).id, 'uk');
  assert.equal(countryFromEnv({ COUNTRY: 'UK' }).id, 'uk');
  assert.equal(countryFromEnv({ COUNTRY: 'pt' }).currency, 'eur');
  assert.equal(countryFromEnv({ COUNTRY: 'ie' }).locale, 'en-IE');
  assert.throws(() => countryFromEnv({ COUNTRY: 'fr' }), /uk, pt ou ie/);

  assert.equal(PLANS.annual.amount, 14900);
  assert.equal(PLANS.annual.currency, 'gbp');
  assert.equal(PLANS.annual.description, '12 months of access, paid once. Renews automatically at £149 a year.');
  assert.equal(PLANS.monthly.amount, 1499);
  assert.equal(PLANS.monthly.description, '12 months of access, paid monthly (£179.88 in total). Renews automatically.');
  assert.equal(COUNTRIES.uk.plans, PLANS);

  for (const id of ['pt', 'ie']) {
    for (const plan of Object.values(COUNTRIES[id].plans)) {
      assert.equal(plan.amount, undefined, `${id} ${plan.id} não pode ter montante no código`);
      assert.equal(plan.lookupKey, undefined);
    }
  }
  assert.equal(COUNTRIES.pt.plans.annual.describe(null).includes('€'), false);
  assert.equal(COUNTRIES.ie.plans.monthly.describe(null).includes('£'), false);
  assert.ok(COUNTRIES.pt.plans.annual.describe(14900).includes(formatMoney(14900, 'pt-PT', 'eur')));
  assert.ok(COUNTRIES.ie.plans.monthly.describe(1499).includes(formatMoney(1499 * 12, 'en-IE', 'eur')));
  assert.equal(COUNTRIES.pt.stripeLocale, 'pt');
  assert.notEqual(COUNTRIES.pt.stripeLocale, 'pt-BR');
  assert.doesNotMatch(JSON.stringify(COUNTRIES.pt.clientCopy), /você|usuário|salvar|tela\b|assinatura/i);
  console.log('ok  catálogo e textos');
}

async function checkCountry(id, port) {
  const base = `http://127.0.0.1:${port}`;
  const country = COUNTRIES[id];

  const health = await text(base + '/healthz');
  assert.equal(health.res.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true, testMode: true, country: id });
  assert.match(health.res.headers.get('x-robots-tag') || '', /noindex/);

  const cfgRes = await text(base + '/config.js');
  const cfg = parseConfig(cfgRes.body);
  assert.equal(cfg.country, id);
  assert.equal(cfg.locale, country.locale);
  assert.equal(cfg.currency, country.currency);
  assert.equal(cfg.plansUrl, country.plansUrl);
  assert.equal(cfg.ga4Id, '');
  assert.equal(cfg.plans.annual.currency, country.currency);
  assert.equal(cfg.plans.monthly.currency, country.currency);
  if (id === 'uk') {
    assert.equal(cfg.plans.annual.amount, 14900);
    assert.equal(cfg.plans.monthly.amount, 1499);
    assert.equal(cfg.copy, undefined);
    assert.equal(cfg.stripeLocale, 'en-GB');
  } else {
    assert.equal(cfg.plans.annual.amount, null);
    assert.equal(cfg.plans.monthly.amount, null);
    assert.equal(cfg.plans.annual.description.includes('£'), false);
    assert.equal(cfg.plans.annual.description.includes('€'), false);
  }

  const home = await text(base + '/?utm_source=google&plan=annual&gclid=G1');
  assert.equal(home.res.status, 302);
  const homeLoc = home.res.headers.get('location');
  assert.ok(homeLoc.startsWith(country.plansUrl), homeLoc);
  assert.match(homeLoc, /utm_source=google/);
  assert.match(homeLoc, /gclid=G1/);
  assert.doesNotMatch(homeLoc, /plan=/);

  const plus = await text(base + '/plus?fbclid=F1');
  assert.equal(plus.res.status, 302);
  assert.match(plus.res.headers.get('location'), /fbclid=F1/);

  const bad = await text(base + '/checkout?plan=weekly&msclkid=M1');
  assert.equal(bad.res.status, 302);
  const badLoc = bad.res.headers.get('location');
  assert.ok(badLoc.startsWith(country.plansUrl));
  assert.match(badLoc, /msclkid=M1/);
  assert.doesNotMatch(badLoc, /plan=/);

  const anual = await text(base + '/checkout?plan=anual&utm_medium=cpc');
  assert.equal(anual.res.status, 302);
  assert.equal(anual.res.headers.get('location'), '/checkout?plan=annual&utm_medium=cpc');
  const mensal = await text(base + '/checkout?plan=mensal');
  assert.equal(mensal.res.status, 302);
  assert.equal(mensal.res.headers.get('location'), '/checkout?plan=monthly');

  const sucesso = await text(base + '/sucesso?subscription_id=sub_x');
  assert.equal(sucesso.res.status, 302);
  assert.equal(sucesso.res.headers.get('location'), '/success?subscription_id=sub_x');

  const checkoutFile = await readFile(path.join(root, 'public/checkout.html'), 'utf8');
  const successFile = await readFile(path.join(root, 'public/success.html'), 'utf8');
  const checkout = await text(base + '/checkout?plan=annual');
  const success = await text(base + '/success');
  assert.equal(checkout.res.status, 200);
  assert.equal(success.res.status, 200);
  assert.match(checkout.res.headers.get('x-robots-tag') || '', /noindex/);
  assert.match(checkout.body, /noindex/);

  if (id === 'uk') {
    assert.equal(checkout.body, checkoutFile);
    assert.equal(success.body, successFile);
    const rawHtml = await text(base + '/checkout.html');
    assert.equal(rawHtml.res.status, 200);
  } else {
    assert.match(checkout.body, new RegExp(`lang="${country.htmlLang}"`));
    assert.match(success.body, new RegExp(`lang="${country.htmlLang}"`));
    assert.equal(checkout.body.includes('lang="en-GB"'), false);
    assert.ok(checkout.body.includes(country.plansUrl));
    assert.ok(checkout.body.includes(country.termsUrl));
    assert.ok(success.body.includes(country.homeUrl));
    assert.ok(checkout.body.includes(country.legal.name));
    const rawHtml = await text(base + '/checkout.html');
    assert.equal(rawHtml.res.status, 404);
  }

  if (id === 'pt') {
    assert.match(checkout.body, /Consultas de clínica geral quando precisar/);
    assert.match(checkout.body, /O mesmo médico de clínica geral, sempre/);
    assert.match(checkout.body, /Reembolso no prazo de 14 dias se não ficar satisfeito/);
    assert.match(success.body, /Enviámos o recibo e os próximos passos para marcar a sua primeira consulta/);
    assert.match(checkout.body, /Pagar e subscrever/);
    assert.match(checkout.body, /Pagamento Dr\.Online Plus/);
    assert.equal(checkout.body.includes('GP appointments'), false);
    assert.equal(checkout.body.includes('£'), false);
    assert.equal(checkout.body.includes('você'), false);
    assert.match(cfg.copy.consent.more, /informação de saúde/);
    const badPlan = await text(base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'nope', email: 'a@b.c' }),
    });
    assert.equal(badPlan.res.status, 400);
    assert.match(badPlan.body, /Plano inválido/);
    const noPrice = await text(base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'a@b.c' }),
    });
    assert.equal(noPrice.res.status, 503);
    assert.match(noPrice.body, /indisponível/);
  }

  if (id === 'ie') {
    assert.match(checkout.body, /GP appointments when you need them/);
    assert.match(checkout.body, /The same GP, every time/);
    assert.match(success.body, /book your first appointment/);
    assert.match(checkout.body, /Pay and subscribe/);
    assert.equal(checkout.body.includes('£'), false);
    assert.equal(checkout.body.includes('Não encontrámos'), false);
    assert.equal(cfg.stripeLocale, 'en-GB');
    assert.equal(cfg.locale, 'en-IE');
  }

  if (id === 'uk') {
    const badEmail = await text(base + '/api/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'annual', email: 'not-an-email' }),
    });
    assert.equal(badEmail.res.status, 400);
    assert.match(badEmail.body, /Please enter a valid email address/);
  }

  console.log(`ok  ${id}  ${country.locale}  ${country.currency}`);
}

unitChecks();

const ports = { uk: 3411, pt: 3412, ie: 3413 };
try {
  await start('uk', {
    STRIPE_PRICE_ANNUAL: 'price_smoke_annual',
    STRIPE_PRICE_MONTHLY: 'price_smoke_monthly',
    PLANS_URL: '',
  }, ports.uk);
  await start('pt', { COUNTRY: 'pt' }, ports.pt);
  await start('ie', { COUNTRY: 'ie' }, ports.ie);
  await checkCountry('uk', ports.uk);
  await checkCountry('pt', ports.pt);
  await checkCountry('ie', ports.ie);
  console.log('smoke ok');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  for (const child of kids) child.kill('SIGTERM');
}
