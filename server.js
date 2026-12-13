import express from 'express';
import Stripe from 'stripe';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ATTRIBUTION_KEYS,
  COUNTRY_IDS,
  LEGACY_PLAN_IDS,
  PRODUCT_NAME,
  clientConfig,
  countryFromRequest,
  envPriceId,
  getCountry,
  isDevHost,
  isPlanOffered,
  offeredPlans,
} from './countries.js';
import { renderCheckout, renderSuccess } from './pages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function envOr(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

const priceIds = { uk: {}, pt: {}, ie: {} };
const stripeClients = new Map();

function stripeFor(country) {
  if (!country.secretKey) return null;
  let client = stripeClients.get(country.secretKey);
  if (!client) {
    client = new Stripe(country.secretKey, { appInfo: { name: 'dronline-plus-checkout' } });
    stripeClients.set(country.secretKey, client);
  }
  return client;
}

function applyEnvPrices(country) {
  const bucket = priceIds[country.id] || (priceIds[country.id] = {});
  for (const plan of Object.values(country.plans)) {
    const fromEnv = envPriceId(country.id, plan.id);
    if (fromEnv) bucket[plan.id] = fromEnv;
  }
  return bucket;
}

// Preços: lookup_key, e em test mode cria os que faltam. O Reino Unido procura o produto
// exatamente como dantes (metadata app). PT e IE usam também metadata country, para não
// reutilizarem o produto do Reino Unido se alguma vez partilharem conta.
async function ensureCountryPrices(country) {
  const stripe = stripeFor(country);
  if (!stripe) return;
  const bucket = applyEnvPrices(country);
  const plans = Object.values(country.plans).filter((plan) => isPlanOffered(plan) && !bucket[plan.id]);
  if (!plans.length) return;
  const { data } = await stripe.prices.list({ lookup_keys: plans.map((p) => p.lookupKey), active: true, limit: 100 });
  for (const price of data) {
    const plan = plans.find((p) => p.lookupKey === price.lookup_key);
    if (plan) bucket[plan.id] = price.id;
  }
  const missing = plans.filter((p) => !bucket[p.id]);
  if (!missing.length) return;
  if (!country.testMode) {
    const msg = `Preços em falta no Stripe: ${missing.map((p) => p.lookupKey).join(', ')}`;
    throw new Error(country.id === 'uk' ? msg : `${msg} (${country.id})`);
  }

  let product;
  if (country.id === 'uk') {
    const existing = await stripe.products.search({ query: `metadata['app']:'dronline-plus-checkout'` });
    product = existing.data[0] ?? await stripe.products.create({
      name: PRODUCT_NAME,
      metadata: { app: 'dronline-plus-checkout' },
    });
  } else {
    const existing = await stripe.products.search({
      query: `metadata['app']:'dronline-plus-checkout' AND metadata['country']:'${country.id}'`,
    });
    product = existing.data[0] ?? await stripe.products.create({
      name: PRODUCT_NAME,
      metadata: { app: 'dronline-plus-checkout', country: country.id },
    });
  }
  for (const plan of missing) {
    const price = await stripe.prices.create({
      product: product.id,
      currency: plan.currency,
      unit_amount: plan.amount,
      recurring: { interval: plan.interval },
      lookup_key: plan.lookupKey,
      nickname: plan.name,
    });
    bucket[plan.id] = price.id;
    console.log(country.id === 'uk'
      ? `Preço de teste criado: ${plan.name} -> ${price.id}`
      : `Preço de teste criado (${country.id}): ${plan.name} -> ${price.id}`);
  }
}

async function ensureAllPrices() {
  for (const id of COUNTRY_IDS) {
    const country = getCountry(id);
    if (!country.available) continue;
    try {
      await ensureCountryPrices(country);
    } catch (err) {
      const prefix = country.id === 'uk'
        ? 'Não foi possível preparar os preços no Stripe:'
        : `Não foi possível preparar os preços no Stripe (${country.id}):`;
      console.error(prefix, err.message);
    }
  }
}

function cleanAttribution(input = {}) {
  const out = {};
  for (const key of ATTRIBUTION_KEYS) {
    const v = input[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 490);
  }
  return out;
}

function dataDir() {
  return process.env.DATA_DIR || path.join(__dirname, 'data');
}

async function logEvent(record) {
  await mkdir(dataDir(), { recursive: true });
  await appendFile(path.join(dataDir(), 'stripe-events.jsonl'), JSON.stringify(record) + '\n');
}

function queryValue(value) {
  if (Array.isArray(value)) return value[0];
  return typeof value === 'string' ? value : '';
}

function countryFromReq(req) {
  return countryFromRequest(req.hostname, queryValue(req.query?.country));
}

const has = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);
const rawQuery = (req) => req.originalUrl.split('?').slice(1).join('?');
const paramName = (pair) => { try { return decodeURIComponent(pair.split('=')[0]); } catch { return pair.split('=')[0]; } };
function withQuery(base, pairs) {
  const qs = pairs.filter(Boolean).join('&');
  return qs ? base + (base.includes('?') ? '&' : '?') + qs : base;
}

function redirectPairs(req) {
  // 'plan' é um parâmetro nosso. Em dev, 'country' também (não segue para o site de planos).
  const dropCountry = isDevHost(req.hostname);
  return rawQuery(req).split('&').filter((p) => {
    if (!p) return false;
    const name = paramName(p);
    if (name === 'plan') return false;
    if (dropCountry && name === 'country') return false;
    return true;
  });
}

function redirectToPlans(req, res, country) {
  res.redirect(302, withQuery(country.plansUrl, redirectPairs(req)));
}

export function buildApp() {
  const basePath = process.env.BASE_PATH || '';
  const mount = '/' + basePath.replace(/^\/+|\/+$/g, '');
  const mountPrefix = mount === '/' ? '' : mount;
  const allowIndexing = process.env.ALLOW_INDEXING === 'true';

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    if (!allowIndexing) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
    const country = countryFromReq(req);
    if (!country.available) return res.status(404).send('País indisponível');
    if (!country.webhookSecret) return res.status(500).send('STRIPE_WEBHOOK_SECRET em falta');
    const stripe = stripeFor(country);
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], country.webhookSecret);
    } catch (err) {
      console.warn('Webhook com assinatura inválida:', err.message);
      return res.status(400).send('Assinatura inválida');
    }

    try {
      switch (event.type) {
        case 'customer.subscription.created': {
          const sub = event.data.object;
          await logEvent({
            type: event.type, event_id: event.id, at: new Date().toISOString(),
            subscription_id: sub.id, customer: sub.customer, status: sub.status,
            plan: sub.metadata?.plan,
            country: sub.metadata?.country || country.id,
            attribution: cleanAttribution(sub.metadata),
          });
          break;
        }
        case 'invoice.paid': {
          const inv = event.data.object;
          const subId = inv.parent?.subscription_details?.subscription ?? inv.subscription ?? null;
          const meta = inv.parent?.subscription_details?.metadata ?? {};
          // event_id fica o id Stripe (evt_…). O id de deduplicação da CAPI, igual ao
          // event_id que o browser envia no complete_payment, vai em capi_event_id.
          await logEvent({
            type: event.type,
            event_id: event.id,
            capi_event_id: `purchase_${inv.id}`,
            at: new Date().toISOString(),
            transaction_id: inv.id,
            subscription_id: subId,
            billing_reason: inv.billing_reason,
            value: inv.amount_paid / 100,
            currency: inv.currency.toUpperCase(),
            plan: meta.plan,
            country: meta.country || country.id,
            attribution: cleanAttribution(meta),
          });
          // Próximo passo possível: enviar aqui a conversão pelo servidor
          // (GA4 Measurement Protocol / Meta Conversions API), com capi_event_id
          // igual ao event_id do browser, para deduplicar.
          break;
        }
        default:
          break;
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Erro a processar webhook', event.type, err);
      res.status(500).send('Erro');
    }
  });

  app.use(express.json({ limit: '20kb' }));

  app.get('/config.js', (req, res) => {
    const country = countryFromReq(req);
    res.type('application/javascript').set('Cache-Control', 'no-store').set('Vary', 'Host').send(
      `window.APP_CONFIG = ${JSON.stringify(clientConfig(country))};`,
    );
  });

  app.post('/api/subscriptions', async (req, res) => {
    const country = countryFromReq(req);
    const copy = country.copy.errors;
    if (!country.available) return res.status(503).json({ error: copy.unavailable });
    const { plan: planId, email, name, attribution, termsAccepted } = req.body ?? {};
    const offered = offeredPlans(country);
    const plan = has(offered, planId) ? offered[planId] : undefined;
    if (!plan) return res.status(400).json({ error: copy.invalidPlan });
    const bucket = applyEnvPrices(country);
    if (!bucket[plan.id]) {
      try { await ensureCountryPrices(country); } catch (err) { console.error('ensurePrices:', err.message); }
      if (!bucket[plan.id]) return res.status(503).json({ error: copy.unavailable });
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: copy.invalidEmail });
    }
    if (country.consentRequired && termsAccepted !== true) {
      return res.status(400).json({ error: copy.consentRequired });
    }
    const attr = cleanAttribution(attribution);
    try {
      const stripe = stripeFor(country);
      const customer = await stripe.customers.create({
        email: email.trim(),
        name: typeof name === 'string' ? name.trim().slice(0, 200) || undefined : undefined,
        metadata: { source: 'checkout-plus', country: country.id },
      });
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: bucket[plan.id] }],
        payment_behavior: 'default_incomplete',
        // Allowlist por país, o mesmo mecanismo do checkout UK (cartão + Link).
        // PT: cartão, Klarna, PayPal. IE: cartão, Klarna, Link e Amazon Pay.
        payment_settings: {
          payment_method_types: [...country.paymentMethods],
          save_default_payment_method: country.saveDefaultPaymentMethod,
        },
        ...(country.automaticTax ? { automatic_tax: { enabled: true } } : {}),
        metadata: { plan: plan.id, source: 'checkout-plus', ...attr, country: country.id },
        expand: ['latest_invoice.confirmation_secret'],
      });
      const clientSecret = subscription.latest_invoice?.confirmation_secret?.client_secret;
      if (!clientSecret) throw new Error('Subscrição sem confirmation_secret');
      res.json({ subscriptionId: subscription.id, clientSecret });
    } catch (err) {
      console.error('Erro a criar subscrição:', err.message);
      res.status(500).json({ error: copy.startFailed });
    }
  });

  app.get('/api/subscriptions/:id/confirmation', async (req, res) => {
    const country = countryFromReq(req);
    const copy = country.copy.errors;
    if (!country.available) return res.status(503).json({ error: copy.unavailable });
    if (!/^sub_[A-Za-z0-9]+$/.test(req.params.id)) return res.status(400).json({ error: copy.invalidId });
    try {
      const stripe = stripeFor(country);
      const sub = await stripe.subscriptions.retrieve(req.params.id, { expand: ['latest_invoice'] });
      if (sub.metadata?.source !== 'checkout-plus') return res.status(404).json({ error: copy.notFound });
      const inv = sub.latest_invoice;
      const plan = country.plans[sub.metadata.plan] ?? country.plans[LEGACY_PLAN_IDS[sub.metadata.plan]];
      const paid = inv?.status === 'paid' && ['active', 'trialing'].includes(sub.status);
      if (!paid) return res.json({ status: sub.status === 'incomplete' ? 'processing' : sub.status });
      res.json({
        status: 'paid',
        transaction_id: inv.id,
        subscription_id: sub.id,
        value: inv.amount_paid / 100,
        currency: inv.currency.toUpperCase(),
        plan: { id: plan?.id ?? sub.metadata.plan, name: plan?.name ?? PRODUCT_NAME },
      });
    } catch (err) {
      if (err?.statusCode === 404) return res.status(404).json({ error: copy.notFound });
      console.error('Erro a confirmar subscrição:', err.message);
      res.status(500).json({ error: copy.confirmFailed });
    }
  });

  function sendHtml(res, html) {
    res.type('html').set('Vary', 'Host').send(html);
  }

  app.get('/', (req, res) => redirectToPlans(req, res, countryFromReq(req)));
  app.get('/plus', (req, res) => redirectToPlans(req, res, countryFromReq(req)));
  app.get('/checkout', (req, res) => {
    const country = countryFromReq(req);
    if (!country.available) return redirectToPlans(req, res, country);
    const offered = offeredPlans(country);
    const plan = queryValue(req.query.plan);
    if (has(offered, plan)) return sendHtml(res, renderCheckout(country));
    if (has(LEGACY_PLAN_IDS, plan) && has(offered, LEGACY_PLAN_IDS[plan])) {
      const pairs = rawQuery(req).split('&').filter(Boolean).map((p) => (
        paramName(p) === 'plan' ? 'plan=' + LEGACY_PLAN_IDS[plan] : p
      ));
      return res.redirect(302, withQuery(mountPrefix + '/checkout', pairs));
    }
    return redirectToPlans(req, res, country);
  });
  app.get('/success', (req, res) => sendHtml(res, renderSuccess(countryFromReq(req))));
  app.get('/sucesso', (req, res) => res.redirect(302, withQuery(mountPrefix + '/success', rawQuery(req).split('&'))));
  app.get('/healthz', (req, res) => {
    const country = countryFromReq(req);
    res.json({ ok: true, testMode: country.testMode, country: country.id, available: country.available });
  });
  app.use(express.static(path.join(__dirname, 'public'), { index: false }));

  const root = express();
  root.disable('x-powered-by');
  root.use(mount, app);
  if (mount !== '/') root.use('/', app);
  return root;
}

export async function start() {
  if (!COUNTRY_IDS.some((id) => getCountry(id).available)) {
    console.error('Faltam STRIPE_SECRET_KEY e/ou STRIPE_PUBLISHABLE_KEY no .env');
    process.exit(1);
  }
  const root = buildApp();
  await ensureAllPrices();
  const port = envOr('PORT', 3000);
  const host = process.env.HOST || undefined;
  const publicBase = envOr('PUBLIC_BASE_URL', 'http://localhost:3000');
  const basePath = process.env.BASE_PATH || '';
  const mount = '/' + basePath.replace(/^\/+|\/+$/g, '');
  const enabled = COUNTRY_IDS.filter((id) => getCountry(id).available);
  root.listen(port, host, () => {
    const where = `${publicBase}${mount === '/' ? '' : mount}`;
    if (enabled.length === 1 && enabled[0] === 'uk') {
      const uk = getCountry('uk');
      console.log(`Checkout Plus a correr em ${where} (Stripe ${uk.testMode ? 'TEST' : 'LIVE'})`);
    } else {
      const summary = enabled.map((id) => `${id}:${getCountry(id).testMode ? 'TEST' : 'LIVE'}`).join(', ');
      console.log(`Checkout Plus a correr em ${where} (${summary})`);
    }
    for (const id of enabled) {
      const country = getCountry(id);
      if (!country.webhookSecret) {
        console.warn(id === 'uk'
          ? 'Aviso: STRIPE_WEBHOOK_SECRET vazio, o webhook vai rejeitar eventos.'
          : `Aviso: STRIPE_WEBHOOK_SECRET_${id.toUpperCase()} vazio, o webhook de ${id} vai rejeitar eventos.`);
      }
    }
    if (!process.env.GTM_ID) console.warn('Aviso: GTM_ID vazio, o GTM não é carregado (o dataLayer continua a funcionar).');
  });
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = fileURLToPath(import.meta.url);
if (entry === self || entry === path.resolve(path.dirname(self), 'app.js')) {
  start();
}
