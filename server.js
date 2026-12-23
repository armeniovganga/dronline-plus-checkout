import express from 'express';
import Stripe from 'stripe';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRY, PLANS, LEGACY_PLAN_IDS, PRODUCT_NAME, ATTRIBUTION_KEYS, annualPriceFromEnv, monthlyPriceFromEnv, offeredPlans, planAllowsPromoCodes, planAllowsUpgradeCredit } from './plans.js';
import { createFixtureStripe, publicPromotion, resolvePromotionCode, sanitizePromoCode } from './promo.js';
import { createCheckoutSubscription } from './subscription.js';
import {
  createRedemptionStore,
  createUpgradeFixtureStripe,
  markPaymentIntentUpgrade,
  publicUpgradeCredit,
  redeemUpgradeCredit,
  resolveUpgradeCredit,
  sanitizeUpgradeToken,
  upgradeFixturesEnabled,
  upgradeMaxAgeDays,
  upgradeSecretFromEnv,
} from './upgrade.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  STRIPE_SECRET_KEY,
  STRIPE_PUBLISHABLE_KEY,
  STRIPE_WEBHOOK_SECRET,
  GTM_ID = '',
  COOKIE_DOMAIN = '',
  PUBLIC_BASE_URL = 'http://localhost:3000',
  PLANS_URL = '', // vazio = página Plus do país (countries.js)
  PAYMENT_METHODS = '', // ex.: card,link — vazio = os do país (countries.js)
  BASE_PATH = '', // ex.: /dronline-plus quando corre numa pasta (preview.gangasdigital.pt/dronline-plus)
  STRIPE_AUTOMATIC_TAX = '', // 'true' liga o automatic_tax do Stripe Tax nas subscrições
  ALLOW_INDEXING = '',
  PORT = 3000,
  HOST, // ex.: 127.0.0.1 quando corre atrás de um proxy no mesmo servidor
  UPGRADE_TOKEN_SECRET = '',
} = process.env;

const PLANS_PAGE = PLANS_URL || COUNTRY.plansUrl;
const METHODS = PAYMENT_METHODS ? PAYMENT_METHODS.split(',').map((s) => s.trim()).filter(Boolean) : COUNTRY.paymentMethods;

if (!STRIPE_SECRET_KEY || !STRIPE_PUBLISHABLE_KEY) {
  console.error('Faltam STRIPE_SECRET_KEY e/ou STRIPE_PUBLISHABLE_KEY no .env');
  process.exit(1);
}
const TEST_MODE = STRIPE_SECRET_KEY.startsWith('sk_test_') || STRIPE_SECRET_KEY.startsWith('rk_test_');
const stripe = new Stripe(STRIPE_SECRET_KEY, { appInfo: { name: 'dronline-plus-checkout' } });
// Só em modo de teste, e só com PROMO_FIXTURES=1: valida códigos locais sem chamar o Stripe.
const PROMO_FIXTURES = TEST_MODE && process.env.PROMO_FIXTURES === '1';
const promoStripe = PROMO_FIXTURES ? createFixtureStripe() : stripe;
const UPGRADE_SECRET = upgradeSecretFromEnv({ UPGRADE_TOKEN_SECRET });
const UPGRADE_MAX_AGE_DAYS = upgradeMaxAgeDays();
const UPGRADE_FIXTURES = upgradeFixturesEnabled(process.env, TEST_MODE);
const MOUNT = '/' + BASE_PATH.replace(/^\/+|\/+$/g, '');
const DATA_DIR = path.join(__dirname, 'data');
const upgradeStore = createRedemptionStore({
  filePath: path.join(DATA_DIR, 'upgrade-redemptions.json'),
  memoryOnly: UPGRADE_FIXTURES,
  seed: UPGRADE_FIXTURES ? { pi_upgrade_redeemed: { status: 'redeemed', subscriptionId: 'sub_fixture_used', at: new Date().toISOString() } } : {},
});
const upgradeStripe = UPGRADE_FIXTURES ? createUpgradeFixtureStripe({
  store: upgradeStore,
  planAmount: PLANS.annual.amount,
}) : stripe;
function upgradeEnabledFor(plan) {
  return planAllowsUpgradeCredit(plan, { UPGRADE_TOKEN_SECRET: UPGRADE_SECRET });
}

// ---------------------------------------------------------------------------
// Preços: encontra-os pelo lookup_key; em test mode cria-os se não existirem.
// ---------------------------------------------------------------------------
const priceIds = {};
const annualPrice = annualPriceFromEnv();
const monthlyPrice = monthlyPriceFromEnv();
if (annualPrice) priceIds.annual = annualPrice;
if (monthlyPrice) priceIds.monthly = monthlyPrice;
// Planos que esta instância oferece. IE/PT mensal só entram com price id no .env.
const ACTIVE_PLANS = offeredPlans(PLANS);
async function ensurePrices() {
  const plans = Object.values(ACTIVE_PLANS).filter((p) => !priceIds[p.id]);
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
        if (meta.upgrade_credit === '1' && meta.upgrade_payment_intent) {
          await redeemUpgradeCredit(upgradeStore, meta.upgrade_payment_intent, subId);
          await markPaymentIntentUpgrade(upgradeStripe, meta.upgrade_payment_intent, 'redeemed', subId);
        }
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
  const plans = Object.fromEntries(Object.values(ACTIVE_PLANS).map((p) => [p.id, {
    id: p.id, name: p.name, description: p.description, amount: p.amount,
    currency: p.currency, intervalLabel: p.intervalLabel,
    promoCodesEnabled: planAllowsPromoCodes(p),
    upgradeCreditEnabled: upgradeEnabledFor(p),
    ...(p.billingNote ? { billingNote: p.billingNote } : {}),
  }]));
  res.type('application/javascript').set('Cache-Control', 'no-store').send(
    `window.APP_CONFIG = ${JSON.stringify({
      stripePublishableKey: STRIPE_PUBLISHABLE_KEY,
      gtmId: GTM_ID,
      cookieDomain: COOKIE_DOMAIN,
      plansUrl: PLANS_PAGE,
      country: COUNTRY.code,
      locale: COUNTRY.locale,
      stripeLocale: COUNTRY.stripeLocale,
      paymentMethods: METHODS,
      requireTermsCheckbox: COUNTRY.requireTermsCheckbox,
      t: COUNTRY.t,
      testMode: TEST_MODE,
      plans,
    })};`,
  );
});

function promoMessages() {
  return COUNTRY.t;
}

async function priceIdFor(plan) {
  if (priceIds[plan.id]) return priceIds[plan.id];
  try { await ensurePrices(); } catch (err) { console.error('ensurePrices:', err.message); }
  return priceIds[plan.id] || '';
}

// Valida um código promocional no Stripe da conta deste país. Não devolve IDs de cupão.
app.post('/api/promo-codes', async (req, res) => {
  const { plan: planId, code, email } = req.body ?? {};
  const plan = has(ACTIVE_PLANS, planId) ? ACTIVE_PLANS[planId] : undefined;
  if (!plan) return res.status(400).json({ error: COUNTRY.t.error_generic });
  if (!planAllowsPromoCodes(plan)) return res.status(404).json({ error: 'Not found.' });
  const priceId = await priceIdFor(plan);
  if (!priceId && !PROMO_FIXTURES) return res.status(503).json({ error: COUNTRY.t.promo_unavailable });
  try {
    const resolved = await resolvePromotionCode(promoStripe, {
      code,
      plan,
      priceId: priceId || `price_fixture_${plan.id}`,
      email,
      locale: COUNTRY.locale,
      messages: promoMessages(),
    });
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });
    res.json(publicPromotion(resolved));
  } catch (err) {
    console.error('Erro a validar código promocional:', err.message);
    res.status(503).json({ error: COUNTRY.t.promo_unavailable });
  }
});

// Pré-visualização do crédito da consulta. O browser só envia o token; o montante sai do PaymentIntent.
app.post('/api/upgrade-credit', async (req, res) => {
  const { plan: planId, token } = req.body ?? {};
  const plan = has(ACTIVE_PLANS, planId) ? ACTIVE_PLANS[planId] : undefined;
  if (!plan) return res.status(400).json({ error: COUNTRY.t.error_generic });
  if (!upgradeEnabledFor(plan)) return res.status(404).json({ error: 'Not found.' });
  try {
    const resolved = await resolveUpgradeCredit(upgradeStripe, {
      token: sanitizeUpgradeToken(token),
      secret: UPGRADE_SECRET,
      plan,
      locale: COUNTRY.locale,
      messages: COUNTRY.t,
      store: upgradeStore,
      maxAgeDays: UPGRADE_MAX_AGE_DAYS,
    });
    if (!resolved.ok) return res.status(400).json({ error: resolved.error, code: resolved.code });
    res.json(publicUpgradeCredit(resolved));
  } catch (err) {
    console.error('Erro a validar crédito da consulta:', err.message);
    res.status(503).json({ error: COUNTRY.t.upgrade_unavailable });
  }
});

// 1) Cria o Customer e a Subscription (incompleta até o pagamento ser confirmado).
app.post('/api/subscriptions', async (req, res) => {
  const { plan: planId, email, name, attribution, terms, promoCode, upgradeToken } = req.body ?? {};
  const plan = has(ACTIVE_PLANS, planId) ? ACTIVE_PLANS[planId] : undefined;
  if (!plan) return res.status(400).json({ error: 'Invalid plan.' });
  if (COUNTRY.requireTermsCheckbox && terms !== true) return res.status(400).json({ error: COUNTRY.t.terms_required });
  const priceId = await priceIdFor(plan);
  if (!priceId && !UPGRADE_FIXTURES) return res.status(503).json({ error: 'Checkout is unavailable right now. Please try again shortly.' });
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const submittedPromo = sanitizePromoCode(promoCode);
  const submittedUpgrade = sanitizeUpgradeToken(upgradeToken);
  if (submittedPromo && !planAllowsPromoCodes(plan)) {
    return res.status(400).json({ error: COUNTRY.t.promo_invalid });
  }
  if (submittedUpgrade && !upgradeEnabledFor(plan)) {
    return res.status(400).json({ error: COUNTRY.t.upgrade_invalid });
  }
  if (submittedPromo && submittedUpgrade) {
    return res.status(400).json({ error: COUNTRY.t.upgrade_no_stack });
  }
  const attr = cleanAttribution(attribution);
  const billingStripe = UPGRADE_FIXTURES && submittedUpgrade ? upgradeStripe : stripe;
  try {
    const created = await createCheckoutSubscription({
      stripe: billingStripe,
      plan,
      priceId: priceId || `price_fixture_${plan.id}`,
      email,
      name,
      attribution: attr,
      termsAcceptedAt: COUNTRY.requireTermsCheckbox ? new Date().toISOString() : '',
      promoCode: planAllowsPromoCodes(plan) ? submittedPromo : '',
      promoEnabled: planAllowsPromoCodes(plan),
      paymentMethods: METHODS,
      automaticTax: STRIPE_AUTOMATIC_TAX === 'true',
      country: COUNTRY.code,
      locale: COUNTRY.locale,
      messages: promoMessages(),
      fixturesStripe: PROMO_FIXTURES ? promoStripe : null,
      upgradeToken: upgradeEnabledFor(plan) ? submittedUpgrade : '',
      upgradeEnabled: upgradeEnabledFor(plan),
      upgradeSecret: UPGRADE_SECRET,
      upgradeStore,
      upgradeStripe,
      upgradeMaxAgeDays: UPGRADE_MAX_AGE_DAYS,
    });
    res.json({
      subscriptionId: created.subscriptionId,
      clientSecret: created.clientSecret,
      mode: created.mode,
      complete: created.complete,
    });
  } catch (err) {
    if (err?.statusCode === 400) return res.status(400).json({ error: err.message });
    console.error('Erro a criar subscrição:', err.message);
    res.status(500).json({ error: 'We couldn\'t start the payment. Please try again.' });
  }
});

// 2) Página de sucesso: confirma no Stripe que a fatura foi paga e devolve os dados
//    para o dataLayer (sem dados pessoais).
app.get('/api/subscriptions/:id/confirmation', async (req, res) => {
  if (!/^sub_[A-Za-z0-9]+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid ID.' });
  try {
    const sub = await stripe.subscriptions.retrieve(req.params.id, { expand: ['latest_invoice'] });
    if (sub.metadata?.source !== 'checkout-plus') return res.status(404).json({ error: 'Not found.' });
    const inv = sub.latest_invoice;
    const plan = PLANS[sub.metadata.plan] ?? PLANS[LEGACY_PLAN_IDS[sub.metadata.plan]];
    const paid = inv?.status === 'paid' && ['active', 'trialing'].includes(sub.status);
    if (!paid) return res.json({ status: sub.status === 'incomplete' ? 'processing' : sub.status });
    if (sub.metadata?.upgrade_credit === '1' && sub.metadata?.upgrade_payment_intent) {
      await redeemUpgradeCredit(upgradeStore, sub.metadata.upgrade_payment_intent, sub.id);
      await markPaymentIntentUpgrade(upgradeStripe, sub.metadata.upgrade_payment_intent, 'redeemed', sub.id);
    }
    res.json({
      status: 'paid',
      transaction_id: inv.id,
      subscription_id: sub.id,
      value: inv.amount_paid / 100,
      currency: inv.currency.toUpperCase(),
      plan: { id: plan?.id ?? sub.metadata.plan, name: plan?.name ?? PRODUCT_NAME },
    });
  } catch (err) {
    if (err?.statusCode === 404) return res.status(404).json({ error: 'Not found.' });
    console.error('Erro a confirmar subscrição:', err.message);
    res.status(500).json({ error: 'We couldn\'t confirm the payment.' });
  }
});

// Páginas
// A página de planos vive em dronline.uk/dronlineplus; aqui só existem /checkout e /success.
// Quem chega sem plano válido volta para lá, com a query string intacta (utm_*, gclid, fbclid, msclkid, _gl, ...).
// As páginas são modelos com {{chave}}: textos do país (countries.js → t) e alguns valores fixos.
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TEMPLATE_VARS = {
  ...COUNTRY.t,
  lang: COUNTRY.lang,
  plans_url: PLANS_PAGE,
  plans_url_anchor: PLANS_PAGE + (COUNTRY.plansAnchor || ''),
  site_url: COUNTRY.siteUrl,
  terms_url: COUNTRY.termsUrl,
};
const rendered = {};
async function renderPage(file) {
  if (!rendered[file]) {
    const tpl = await readFile(path.join(__dirname, 'public', file), 'utf8');
    rendered[file] = tpl.replace(/\{\{(\w+)\}\}/g, (m, key) => (Object.hasOwn(TEMPLATE_VARS, key) ? escapeHtml(TEMPLATE_VARS[key]) : m));
  }
  return rendered[file];
}
const page = (file) => async (_req, res, next) => {
  try { res.type('html').send(await renderPage(file)); } catch (err) { next(err); }
};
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
  res.redirect(302, withQuery(PLANS_PAGE, pairs));
}
app.get('/', redirectToPlans);
app.get('/plus', redirectToPlans);
app.get('/checkout', (req, res, next) => {
  const plan = req.query.plan;
  if (has(ACTIVE_PLANS, plan)) return page('checkout.html')(req, res, next);
  if (has(LEGACY_PLAN_IDS, plan)) { // ?plan=anual -> ?plan=annual (mantém os restantes parâmetros)
    const target = LEGACY_PLAN_IDS[plan];
    // Sem o price id, o mensal de IE/PT não existe: volta à página Plus, como ?plan=monthly.
    if (!has(ACTIVE_PLANS, target)) return redirectToPlans(req, res);
    const pairs = rawQuery(req).split('&').filter(Boolean).map((p) => (paramName(p) === 'plan' ? 'plan=' + target : p));
    return res.redirect(302, withQuery(mountPrefix + '/checkout', pairs));
  }
  return redirectToPlans(req, res);
});
app.get('/success', page('success.html'));
app.get('/sucesso', (req, res) => res.redirect(302, withQuery(mountPrefix + '/success', rawQuery(req).split('&'))));
app.get('/healthz', (_req, res) => res.json({ ok: true, testMode: TEST_MODE, country: COUNTRY.code }));
// Os .html são modelos: só se servem pelas rotas acima, já com os textos do país.
app.use((req, res, next) => (req.path.endsWith('.html') ? res.status(404).end() : next()));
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
  console.log(`Checkout Plus a correr em ${PUBLIC_BASE_URL}${MOUNT === '/' ? '' : MOUNT} (Stripe ${TEST_MODE ? 'TEST' : 'LIVE'})`);
  if (!STRIPE_WEBHOOK_SECRET) console.warn('Aviso: STRIPE_WEBHOOK_SECRET vazio, o webhook vai rejeitar eventos.');
  if (!GTM_ID) console.warn('Aviso: GTM_ID vazio, o GTM não é carregado (o dataLayer continua a funcionar).');
});
