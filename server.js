import express from 'express';
import Stripe from 'stripe';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTRIBUTION_KEYS, LEGACY_PLAN_IDS, PRODUCT_NAME, countryFromEnv, localizePage } from './countries.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  STRIPE_SECRET_KEY,
  STRIPE_PUBLISHABLE_KEY,
  STRIPE_WEBHOOK_SECRET,
  GTM_ID = '',
  GA4_ID: GA4_ID_RAW = '',
  COOKIE_DOMAIN = '',
  PUBLIC_BASE_URL = 'http://localhost:3000',
  PLANS_URL = '',
  HOME_URL = '',
  TERMS_URL = '',
  LEGAL_NAME = '',
  LEGAL_DETAIL = '',
  LOGO_PATH = '',
  SHOW_LEGAL_FOOTER = '',
  BASE_PATH = '', // ex.: /dronline-plus quando corre numa pasta (preview.gangasdigital.pt/dronline-plus)
  STRIPE_PRICE_ANNUAL = '',
  STRIPE_PRICE_MONTHLY = '',
  STRIPE_PRICE_ANUAL = '', // nome antigo, ainda aceite
  STRIPE_PRICE_MENSAL = '', // nome antigo, ainda aceite
  STRIPE_AUTOMATIC_TAX = '', // 'true' liga o automatic_tax do Stripe Tax nas subscrições
  ALLOW_INDEXING = '',
  PORT = 3000,
  HOST, // ex.: 127.0.0.1 quando corre atrás de um proxy no mesmo servidor
} = process.env;

let country;
try {
  country = countryFromEnv();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

function envOr(value, fallback) {
  const v = typeof value === 'string' ? value.trim() : '';
  return v || fallback;
}

const plansUrl = envOr(PLANS_URL, country.plansUrl);
const homeUrl = envOr(HOME_URL, country.homeUrl);
const termsUrl = envOr(TERMS_URL, country.termsUrl);
const logoPath = envOr(LOGO_PATH, country.logo);
const legalName = envOr(LEGAL_NAME, country.legal.name);
const legalDetail = envOr(LEGAL_DETAIL, country.legal.detail);
const showLegalFooter = SHOW_LEGAL_FOOTER === 'true' ? true : SHOW_LEGAL_FOOTER === 'false' ? false : country.showLegalFooter;
const GA4_ID = /^G-[A-Z0-9]+$/.test(GA4_ID_RAW) ? GA4_ID_RAW : '';
if (GA4_ID_RAW && !GA4_ID) console.warn('Aviso: GA4_ID inválido (use G-XXXX), ignorado.');

if (!STRIPE_SECRET_KEY || !STRIPE_PUBLISHABLE_KEY) {
  console.error('Faltam STRIPE_SECRET_KEY e/ou STRIPE_PUBLISHABLE_KEY no .env');
  process.exit(1);
}
const TEST_MODE = STRIPE_SECRET_KEY.startsWith('sk_test_') || STRIPE_SECRET_KEY.startsWith('rk_test_');
const stripe = new Stripe(STRIPE_SECRET_KEY, { appInfo: { name: 'dronline-plus-checkout' } });
const MOUNT = '/' + BASE_PATH.replace(/^\/+|\/+$/g, '');
const DATA_DIR = path.join(__dirname, 'data');

// ---------------------------------------------------------------------------
// Preços: encontra-os pelo lookup_key; em test mode cria-os se não existirem.
// ---------------------------------------------------------------------------
const priceIds = {};
if (STRIPE_PRICE_ANNUAL || STRIPE_PRICE_ANUAL) priceIds.annual = STRIPE_PRICE_ANNUAL || STRIPE_PRICE_ANUAL;
if (STRIPE_PRICE_MONTHLY || STRIPE_PRICE_MENSAL) priceIds.monthly = STRIPE_PRICE_MONTHLY || STRIPE_PRICE_MENSAL;
// Montantes lidos do Stripe (pt/ie). O UK continua a usar os montantes do catálogo.
const stripeAmounts = {};

async function loadStripePriceAmounts() {
  for (const plan of Object.values(country.plans)) {
    const id = priceIds[plan.id];
    if (!id) {
      console.warn(`STRIPE_PRICE em falta para o plano ${plan.id} (${country.id}). Defina STRIPE_PRICE_ANNUAL e STRIPE_PRICE_MONTHLY.`);
      continue;
    }
    try {
      const price = await stripe.prices.retrieve(id);
      if (!price.active || price.unit_amount == null) {
        console.error(`Preço ${id} inativo ou sem montante.`);
        continue;
      }
      if (price.currency !== country.currency) {
        console.error(`Preço ${id} está em ${price.currency}, mas ${country.id} usa ${country.currency}.`);
        continue;
      }
      stripeAmounts[plan.id] = price.unit_amount;
    } catch (err) {
      console.error(`Não foi possível ler o preço ${id}:`, err.message);
    }
  }
}

async function ensurePrices() {
  // Portugal e Irlanda: só Price IDs do .env. Nunca se criam preços nem se gravam montantes no código.
  if (country.priceMode === 'stripe') return loadStripePriceAmounts();

  const plans = Object.values(country.plans).filter((p) => !priceIds[p.id]);
  if (!plans.length) return;
  const { data } = await stripe.prices.list({ lookup_keys: plans.map((p) => p.lookupKey), active: true, limit: 100 });
  for (const price of data) {
    const plan = plans.find((p) => p.lookupKey === price.lookup_key);
    if (plan) priceIds[plan.id] = price.id;
  }
  const missing = plans.filter((p) => !priceIds[p.id]);
  if (!missing.length) return;
  if (!TEST_MODE) throw new Error(`Preços em falta no Stripe: ${missing.map((p) => p.lookupKey).join(', ')}`);

  const existing = await stripe.products.search({ query: `metadata['app']:'dronline-plus-checkout'` });
  const product = existing.data[0] ?? await stripe.products.create({
    name: PRODUCT_NAME,
    metadata: { app: 'dronline-plus-checkout' },
  });
  for (const plan of missing) {
    const price = await stripe.prices.create({
      product: product.id,
      currency: plan.currency,
      unit_amount: plan.amount,
      recurring: { interval: plan.interval },
      lookup_key: plan.lookupKey,
      nickname: plan.name,
    });
    priceIds[plan.id] = price.id;
    console.log(`Preço de teste criado: ${plan.name} -> ${price.id}`);
  }
}

function publicPlan(plan) {
  if (country.priceMode === 'stripe') {
    const amount = Object.hasOwn(stripeAmounts, plan.id) ? stripeAmounts[plan.id] : null;
    return {
      id: plan.id,
      name: plan.name,
      description: plan.describe(amount),
      amount,
      currency: country.currency,
      intervalLabel: plan.intervalLabel,
    };
  }
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    amount: plan.amount,
    currency: plan.currency,
    intervalLabel: plan.intervalLabel,
  };
}

function msg(key) {
  return country.errors[key];
}

function cleanAttribution(input = {}) {
  const out = {};
  for (const key of ATTRIBUTION_KEYS) {
    const v = input[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 490); // limite de 500 chars do Stripe
  }
  return out;
}

async function logEvent(record) {
  await mkdir(DATA_DIR, { recursive: true });
  await appendFile(path.join(DATA_DIR, 'stripe-events.jsonl'), JSON.stringify(record) + '\n');
}

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  if (ALLOW_INDEXING !== 'true') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// ---------------------------------------------------------------------------
// Webhook (precisa do corpo em bruto para validar a assinatura) — antes do json()
// ---------------------------------------------------------------------------
app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!STRIPE_WEBHOOK_SECRET) return res.status(500).send('STRIPE_WEBHOOK_SECRET em falta');
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET);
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
          plan: sub.metadata?.plan, attribution: cleanAttribution(sub.metadata),
        });
        break;
      }
      case 'invoice.paid': {
        const inv = event.data.object;
        const subId = inv.parent?.subscription_details?.subscription ?? inv.subscription ?? null;
        const meta = inv.parent?.subscription_details?.metadata ?? {};
        await logEvent({
          type: event.type, event_id: event.id, at: new Date().toISOString(),
          transaction_id: inv.id, event_id: `purchase_${inv.id}`, subscription_id: subId, billing_reason: inv.billing_reason,
          value: inv.amount_paid / 100, currency: inv.currency.toUpperCase(),
          plan: meta.plan, attribution: cleanAttribution(meta),
        });
        // Próximo passo possível: enviar aqui a conversão pelo servidor
        // (GA4 Measurement Protocol / Meta Conversions API), com o mesmo transaction_id
        // como event_id, para deduplicar com o evento do browser.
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

// Configuração pública para o browser (sem segredos).
app.get('/config.js', (_req, res) => {
  const plans = Object.fromEntries(Object.values(country.plans).map((p) => [p.id, publicPlan(p)]));
  const config = {
    stripePublishableKey: STRIPE_PUBLISHABLE_KEY,
    gtmId: GTM_ID,
    ga4Id: GA4_ID,
    cookieDomain: COOKIE_DOMAIN,
    plansUrl,
    testMode: TEST_MODE,
    country: country.id,
    locale: country.locale,
    stripeLocale: country.stripeLocale,
    currency: country.currency,
    plans,
  };
  // O UK não leva o dicionário: o HTML e o JS já estão em inglês e ficam iguais.
  if (country.clientCopy) config.copy = country.clientCopy;
  res.type('application/javascript').set('Cache-Control', 'no-store').send(
    `window.APP_CONFIG = ${JSON.stringify(config)};`,
  );
});

// 1) Cria o Customer e a Subscription (incompleta até o pagamento ser confirmado).
app.post('/api/subscriptions', async (req, res) => {
  const { plan: planId, email, name, attribution } = req.body ?? {};
  const plan = has(country.plans, planId) ? country.plans[planId] : undefined;
  if (!plan) return res.status(400).json({ error: msg('invalidPlan') });
  if (!priceIds[plan.id]) {
    try { await ensurePrices(); } catch (err) { console.error('ensurePrices:', err.message); }
    if (!priceIds[plan.id]) return res.status(503).json({ error: msg('unavailable') });
  }
  if (country.priceMode === 'stripe' && !Object.hasOwn(stripeAmounts, plan.id)) {
    try { await ensurePrices(); } catch (err) { console.error('ensurePrices:', err.message); }
    if (!Object.hasOwn(stripeAmounts, plan.id)) return res.status(503).json({ error: msg('unavailable') });
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: msg('badEmail') });
  }
  const attr = cleanAttribution(attribution);
  // O metadata do UK fica igual ao de hoje. pt/ie acrescentam o país para a reconciliação.
  const countryMeta = country.id === 'uk' ? {} : { country: country.id };
  try {
    const customer = await stripe.customers.create({
      email: email.trim(),
      name: typeof name === 'string' ? name.trim().slice(0, 200) || undefined : undefined,
      metadata: { source: 'checkout-plus', ...countryMeta },
    });
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: priceIds[plan.id] }],
      payment_behavior: 'default_incomplete',
      // Mesmos métodos que o checkout de produção do Stripe UK: cartão (inclui Apple Pay / Google Pay) e Link.
      payment_settings: { payment_method_types: ['card', 'link'], save_default_payment_method: 'on_subscription' },
      ...(STRIPE_AUTOMATIC_TAX === 'true' ? { automatic_tax: { enabled: true } } : {}),
      metadata: { plan: plan.id, source: 'checkout-plus', ...countryMeta, ...attr },
      expand: ['latest_invoice.confirmation_secret'],
    });
    const clientSecret = subscription.latest_invoice?.confirmation_secret?.client_secret;
    if (!clientSecret) throw new Error('Subscrição sem confirmation_secret');
    res.json({ subscriptionId: subscription.id, clientSecret });
  } catch (err) {
    console.error('Erro a criar subscrição:', err.message);
    res.status(500).json({ error: msg('startFailed') });
  }
});

// 2) Página de sucesso: confirma no Stripe que a fatura foi paga e devolve os dados
//    para o dataLayer (sem dados pessoais).
app.get('/api/subscriptions/:id/confirmation', async (req, res) => {
  if (!/^sub_[A-Za-z0-9]+$/.test(req.params.id)) return res.status(400).json({ error: msg('badId') });
  try {
    const sub = await stripe.subscriptions.retrieve(req.params.id, { expand: ['latest_invoice'] });
    if (sub.metadata?.source !== 'checkout-plus') return res.status(404).json({ error: msg('notFound') });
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
    if (err?.statusCode === 404) return res.status(404).json({ error: msg('notFound') });
    console.error('Erro a confirmar subscrição:', err.message);
    res.status(500).json({ error: msg('confirmFailed') });
  }
});

// Páginas
// A página de planos vive em dronline.uk/dronlineplus; aqui só existem /checkout e /success.
// Quem chega sem plano válido volta para lá, com a query string intacta (utm_*, gclid, fbclid, msclkid, _gl, ...).
const mountPrefix = MOUNT === '/' ? '' : MOUNT;
const has = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);
const rawQuery = (req) => req.originalUrl.split('?').slice(1).join('?'); // sem re-codificar nada
const paramName = (pair) => { try { return decodeURIComponent(pair.split('=')[0]); } catch { return pair.split('=')[0]; } };
function withQuery(base, pairs) {
  const qs = pairs.filter(Boolean).join('&');
  return qs ? base + (base.includes('?') ? '&' : '?') + qs : base;
}
function redirectToPlans(req, res) {
  // 'plan' é um parâmetro nosso; o resto passa tal e qual.
  const pairs = rawQuery(req).split('&').filter((p) => p && paramName(p) !== 'plan');
  res.redirect(302, withQuery(plansUrl, pairs));
}
// O ficheiro em public/ é o HTML do UK. Com COUNTRY=uk e sem overrides, envia-se tal e qual.
function ukPageIsStatic() {
  if (country.id !== 'uk') return false;
  if (showLegalFooter) return false;
  if ((LOGO_PATH || '').trim() || (TERMS_URL || '').trim() || (HOME_URL || '').trim()) return false;
  return true;
}
const templateCache = new Map();
async function sendPage(file, res) {
  if (ukPageIsStatic()) return res.sendFile(path.join(__dirname, 'public', file));
  if (!templateCache.has(file)) {
    templateCache.set(file, await readFile(path.join(__dirname, 'public', file), 'utf8'));
  }
  const html = localizePage(templateCache.get(file), {
    country, plansUrl, homeUrl, termsUrl, logoPath,
    showLegalFooter: showLegalFooter && Boolean(legalName || legalDetail),
    legalName, legalDetail,
  });
  res.type('html').set('Cache-Control', 'no-store').send(html);
}
app.get('/', redirectToPlans);
app.get('/plus', redirectToPlans);
app.get('/checkout', (req, res) => {
  const plan = req.query.plan;
  if (has(country.plans, plan)) return sendPage('checkout.html', res);
  if (has(LEGACY_PLAN_IDS, plan)) { // ?plan=anual -> ?plan=annual (mantém os restantes parâmetros)
    const pairs = rawQuery(req).split('&').filter(Boolean).map((p) => (paramName(p) === 'plan' ? 'plan=' + LEGACY_PLAN_IDS[plan] : p));
    return res.redirect(302, withQuery(mountPrefix + '/checkout', pairs));
  }
  return redirectToPlans(req, res);
});
app.get('/success', (_req, res) => sendPage('success.html', res));
app.get('/sucesso', (req, res) => res.redirect(302, withQuery(mountPrefix + '/success', rawQuery(req).split('&'))));
app.get('/healthz', (_req, res) => res.json({ ok: true, testMode: TEST_MODE, country: country.id }));
// pt/ie: não servir o HTML inglês que está em public/ (as rotas /checkout e /success já o localizam).
app.use((req, res, next) => {
  if (country.id !== 'uk' && /\.html$/i.test(req.path)) return res.status(404).type('text').send('Not found');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

try {
  await ensurePrices();
} catch (err) {
  console.error('Não foi possível preparar os preços no Stripe:', err.message);
}
const root = express();
root.disable('x-powered-by');
root.use(MOUNT, app);
// Alguns proxies (ex.: Passenger com base_uri) retiram o prefixo antes de chegar à app.
if (MOUNT !== '/') root.use('/', app);
root.listen(PORT, HOST, () => {
  console.log(`Checkout Plus (${country.id}) a correr em ${PUBLIC_BASE_URL}${MOUNT === '/' ? '' : MOUNT} (Stripe ${TEST_MODE ? 'TEST' : 'LIVE'})`);
  if (!STRIPE_WEBHOOK_SECRET) console.warn('Aviso: STRIPE_WEBHOOK_SECRET vazio, o webhook vai rejeitar eventos.');
  if (!GTM_ID) console.warn('Aviso: GTM_ID vazio, o GTM não é carregado (o dataLayer continua a funcionar).');
});
