// Crédito automático da consulta no checkout anual (PT, IE e UK).
// O browser só envia o token assinado (?upgrade=). O servidor verifica o HMAC,
// lê o PaymentIntent no Stripe da conta deste país e calcula o desconto a partir do valor recebido.
// O token não leva preço, email nem outros dados pessoais. Cada instância usa o seu UPGRADE_TOKEN_SECRET.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { minChargeAmount } from './promo.js';

export const UPGRADE_URL_PARAM = 'upgrade';
export const TOKEN_VERSION = 'v1';
export const UPGRADE_TOKEN_MAX_LENGTH = 512;
export const REDEEMED_META_KEY = 'plus_upgrade_status';
export const SUBSCRIPTION_META_KEY = 'plus_upgrade_subscription';
export const REDEEMED_META_VALUE = 'redeemed';
export const RESERVED_META_VALUE = 'reserved';

const PI_RE = /^pi_[A-Za-z0-9_]+$/;

export function upgradeSecretFromEnv(env = process.env) {
  return String(env.UPGRADE_TOKEN_SECRET || '').trim();
}

export function upgradeFixturesEnabled(env = process.env, testMode = false) {
  return Boolean(testMode) && env.UPGRADE_FIXTURES === '1';
}

// A flag é por plano (como promoCodesEnabled). Sem UPGRADE_TOKEN_SECRET a funcionalidade fica desligada.
export function planAllowsUpgradeCredit(plan, env = process.env) {
  return Boolean(plan?.upgradeCreditEnabled) && Boolean(upgradeSecretFromEnv(env));
}

export function sanitizeUpgradeToken(input) {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, UPGRADE_TOKEN_MAX_LENGTH);
}

export function upgradeTokenFromQuery(input) {
  const params = input instanceof URLSearchParams
    ? input
    : new URLSearchParams(typeof input === 'string' ? input.replace(/^\?/, '') : '');
  return sanitizeUpgradeToken(params.get(UPGRADE_URL_PARAM) || '');
}

function macFor(paymentIntentId, secret) {
  return createHmac('sha256', secret).update(`${TOKEN_VERSION}.${paymentIntentId}`).digest();
}

export function signUpgradeToken(paymentIntentId, secret) {
  const id = String(paymentIntentId || '').trim();
  if (!PI_RE.test(id)) throw new Error('PaymentIntent inválido.');
  if (!secret) throw new Error('UPGRADE_TOKEN_SECRET em falta.');
  return `${TOKEN_VERSION}.${Buffer.from(id, 'utf8').toString('base64url')}.${macFor(id, secret).toString('base64url')}`;
}

export function verifyUpgradeToken(token, secret) {
  const raw = sanitizeUpgradeToken(token);
  if (!secret || !raw) return { ok: false, code: 'invalid' };
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return { ok: false, code: 'invalid' };
  let paymentIntentId = '';
  let given;
  try {
    paymentIntentId = Buffer.from(parts[1], 'base64url').toString('utf8');
    given = Buffer.from(parts[2], 'base64url');
  } catch {
    return { ok: false, code: 'invalid' };
  }
  if (!PI_RE.test(paymentIntentId)) return { ok: false, code: 'invalid' };
  const expected = macFor(paymentIntentId, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, code: 'invalid' };
  }
  return { ok: true, paymentIntentId };
}

function fail(error, code) {
  return { ok: false, error, code };
}

function metaValue(meta, key) {
  const v = meta?.[key];
  return typeof v === 'string' ? v.trim() : '';
}

const NON_CONSULTATION_SOURCES = new Set(['checkout-plus', 'payment_link']);

function addBookingIds(target, raw) {
  const value = String(raw || '').trim();
  if (!value) return;
  if (value.startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        for (const item of parsed) addBookingIds(target, item);
        return;
      }
    } catch {
      // Continua com o valor em texto (id único ou lista).
    }
  }
  for (const part of value.split(/[,\s]+/)) {
    const id = part.trim();
    if (id) target.add(id);
  }
}

// PT/IE e o widget UK usam bookingId. O online booking UK usa bookingIds (plural).
export function bookingIdsFromPaymentIntent(paymentIntent) {
  const ids = new Set();
  const meta = paymentIntent?.metadata || {};
  addBookingIds(ids, metaValue(meta, 'bookingId'));
  addBookingIds(ids, metaValue(meta, 'bookingIds'));
  return [...ids];
}

export function paymentIntentHasBookingId(paymentIntent, bookingId) {
  const id = String(bookingId || '').trim();
  return Boolean(id) && bookingIdsFromPaymentIntent(paymentIntent).includes(id);
}

export function isConsultationPayment(paymentIntent) {
  if (!paymentIntent || typeof paymentIntent !== 'object') return false;
  if (paymentIntent.invoice) return false;
  const meta = paymentIntent.metadata || {};
  const source = metaValue(meta, 'source');
  if (NON_CONSULTATION_SOURCES.has(source)) return false;
  // Consultas: bookingId (PT/IE/widget UK), bookingIds e source=online_booking (UK),
  // ou os campos clássicos bookingDate / paymentAmount / patient.
  return Boolean(
    bookingIdsFromPaymentIntent(paymentIntent).length
    || source === 'online_booking'
    || metaValue(meta, 'paymentAmount')
    || metaValue(meta, 'bookingDate')
    || metaValue(meta, 'patient'),
  );
}

// O Stripe das consultas PT/IE/UK não grava a especialidade no metadata.
// O tipo vai na description: "Nome - Tipo de consulta - Data".
const CONSULTATION_TYPE_META_KEYS = [
  'appointmentType', 'appointment_type', 'consultationType', 'consultation_type',
  'specialty', 'speciality', 'service', 'product', 'appointment', 'consultation',
];

// Consultas a 0 € no Dr.Online Plus. O crédito ?upgrade= só aceita estes tipos,
// depois de normalizar acentos, maiúsculas e espaços. `types` são os nomes oficiais
// das páginas de benefícios; `aliases` são variantes vistas nas descriptions do Stripe.
// A comparação é exacta: "Dermatology Video Consultation (GP)" não entra por causa de "(GP)".
export const PLUS_UPGRADE_INCLUDED_TYPES = {
  pt: {
    source: 'https://dronline.pt/dronlineplus/beneficios/',
    types: [
      'Consulta Baixa Médica (Certificado Incapacidade Temporária)',
      'Consulta Médica Urgente (adultos)',
      'Consulta Clínica Geral / Check Up (adultos)',
      'Consulta da Pílula e Métodos Contraceptivos',
      'Consulta das Alergias',
      'Consulta de Infeção Urinária',
      'Gripe, Covid-19 e Infeções Respiratórias',
      'Consulta de Queda de Cabelo',
      'Consulta de Sexologia',
      'Requisição de Exames e Análises Clínicas',
      'Atestado de Doença',
      'Atestado Profissional',
      'Atestado Médico de Carta de Condução',
      'Atestado de Licença de Caça ou Porte de Arma',
      'Atestado de Renovação de Carta de Navegar',
      'Atestado de Mergulho',
      'Consulta de Renovação de Tratamento Médico',
    ],
    aliases: [
      'Baixa Médica Online (Certificado de Incapacidade Temporária)',
      'Atestado Médico Carta de Condução',
      'Renovação de Tratamento Médico',
    ],
  },
  ie: {
    source: 'https://dronline.ie/en/dronlineplus/benefits/',
    types: [
      'Online Doctor Consultation (GP)',
      'Allergy Consultation',
      'Influenza, COVID-19 and Respiratory Infections',
      'Medical Erectile Dysfunction Video Consultation',
      'Migraine Video Consultation',
      'Pain Video Consultation',
      'Sick Leave',
      'Treatment refill',
      'Diabetes Video Consultation',
      'Hypertension Video Consultation',
    ],
    aliases: [],
  },
  uk: {
    source: 'https://dronline.uk/dronlineplus/benefits/',
    types: [
      'Online GP Appointment',
      'Sick Note Video Consultation',
      'Disability Access Support Letter',
      'Travel With Medication Letter',
      'Self-Certification Sickness Certificate',
      'Dr.Online Self Referral Service',
      'Self Referral Video Consultation',
      'Medicine Treatment Video Appointment',
    ],
    aliases: [
      'General GP Video Appointment',
      'Follow up GP appointment',
      'Sick Note Video Appointment',
      'Self Referral Video Appointment',
      'Acute Medicine Treatment Video Appointment',
      'Acute Medicine Prescription Video Appointment',
      'Medical Letter',
    ],
  },
};

export function normalizeConsultationText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function includedTypeSet(country) {
  const market = PLUS_UPGRADE_INCLUDED_TYPES[String(country || '').toLowerCase()];
  if (!market) return null;
  return new Set([...market.types, ...market.aliases].map((name) => normalizeConsultationText(name)));
}

export function marketFromUpgradeContext({ country, locale, currency } = {}) {
  const code = String(country || '').toLowerCase();
  if (code === 'pt' || code === 'ie' || code === 'uk') return code;
  const loc = String(locale || '').toLowerCase();
  if (loc.startsWith('pt')) return 'pt';
  if (loc.includes('ie')) return 'ie';
  if (loc.includes('gb') || loc.endsWith('uk')) return 'uk';
  if (String(currency || '').toLowerCase() === 'gbp') return 'uk';
  return '';
}

export function appointmentTypeFromDescription(description) {
  const raw = String(description || '').trim();
  if (!raw) return '';
  const parts = raw.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
  let type = raw;
  if (parts.length >= 3) type = parts[1];
  else if (parts.length === 2) type = parts[0].length <= 80 ? parts[1] : parts[0];
  return type.replace(/\s*[-–]?\s*\d+\s*(mins?|minutes?)\s*$/i, '').trim();
}

function consultationTypeCandidates(paymentIntent, charge) {
  const meta = paymentIntent?.metadata || {};
  const values = [];
  for (const key of CONSULTATION_TYPE_META_KEYS) {
    const value = metaValue(meta, key);
    if (value) values.push(value);
  }
  const fromPayment = appointmentTypeFromDescription(paymentIntent?.description);
  if (fromPayment) values.push(fromPayment);
  const fromCharge = appointmentTypeFromDescription(charge?.description);
  if (fromCharge) values.push(fromCharge);
  return values;
}

export function consultationTypeLabel(paymentIntent, charge) {
  return consultationTypeCandidates(paymentIntent, charge)[0] || '';
}

export function isPlusIncludedConsultation(paymentIntent, charge, country) {
  const allowed = includedTypeSet(country);
  if (!allowed) return false;
  const type = consultationTypeLabel(paymentIntent, charge);
  if (!type) return false;
  return allowed.has(normalizeConsultationText(type));
}

// Mantém o nome antigo; a elegibilidade passou a ser a lista 0 € de cada país.
export function isPlusGpConsultation(paymentIntent, charge, country) {
  return isPlusIncludedConsultation(paymentIntent, charge, country);
}

export const DEFAULT_UPGRADE_CHECKOUT_BASE = 'https://plus.dronline.pt';
export const DEFAULT_UPGRADE_UTM_SOURCE = 'phonecall';
export const UPGRADE_CHECKOUT_BASES = {
  pt: 'https://plus.dronline.pt',
  ie: 'https://plus.dronline.ie',
  uk: 'https://plus.dronline.uk',
};

export function upgradeCheckoutBaseForCountry(country) {
  const code = String(country || '').toLowerCase();
  return UPGRADE_CHECKOUT_BASES[code] || DEFAULT_UPGRADE_CHECKOUT_BASE;
}

export function buildUpgradeCheckoutUrl({
  token,
  baseUrl = DEFAULT_UPGRADE_CHECKOUT_BASE,
  plan = 'annual',
  utmSource = DEFAULT_UPGRADE_UTM_SOURCE,
} = {}) {
  const base = String(baseUrl || DEFAULT_UPGRADE_CHECKOUT_BASE).replace(/\/+$/, '');
  const url = new URL('/checkout', base.endsWith('/checkout') ? base.replace(/\/checkout$/, '') : `${base}/`);
  url.searchParams.set('plan', plan || 'annual');
  if (utmSource) url.searchParams.set('utm_source', utmSource);
  url.searchParams.set(UPGRADE_URL_PARAM, token);
  return url.href;
}

function escapeSearchValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function findPaymentIntentByBookingId(stripe, bookingId) {
  const id = String(bookingId || '').trim();
  if (!id) {
    const err = new Error('bookingId em falta.');
    err.code = 'missing_booking_id';
    throw err;
  }
  let matches = [];
  if (stripe.paymentIntents.search) {
    const escaped = escapeSearchValue(id);
    const [bySingular, byPlural] = await Promise.all([
      stripe.paymentIntents.search({
        query: `metadata['bookingId']:'${escaped}'`,
        limit: 20,
      }),
      stripe.paymentIntents.search({
        query: `metadata['bookingIds']:'${escaped}'`,
        limit: 20,
      }),
    ]);
    const seen = new Set();
    for (const pi of [...(bySingular.data || []), ...(byPlural.data || [])]) {
      if (!pi?.id || seen.has(pi.id)) continue;
      seen.add(pi.id);
      matches.push(pi);
    }
    matches = matches.filter((pi) => paymentIntentHasBookingId(pi, id));
    // bookingIds pode trazer vários ids; a Search API só faz igualdade exacta.
    if (!matches.length && stripe.paymentIntents.list) {
      const found = await stripe.paymentIntents.list({ limit: 100 });
      matches = (found.data || []).filter((pi) => paymentIntentHasBookingId(pi, id));
    }
  } else if (stripe.paymentIntents.list) {
    const found = await stripe.paymentIntents.list({ limit: 100 });
    matches = (found.data || []).filter((pi) => paymentIntentHasBookingId(pi, id));
  }
  const succeeded = matches.filter((pi) => pi.status === 'succeeded');
  const pool = succeeded.length ? succeeded : matches;
  if (!pool.length) {
    const err = new Error('Não foi encontrado um PaymentIntent com esse bookingId.');
    err.code = 'booking_not_found';
    throw err;
  }
  if (pool.length > 1) {
    const err = new Error('Há mais do que um PaymentIntent com esse bookingId. Use o PaymentIntent id.');
    err.code = 'booking_ambiguous';
    throw err;
  }
  return pool[0];
}

export async function resolvePaymentIntentId(stripe, { paymentIntentId, bookingId } = {}) {
  const pi = String(paymentIntentId || '').trim();
  if (pi) {
    if (!PI_RE.test(pi)) {
      const err = new Error('PaymentIntent inválido.');
      err.code = 'invalid_pi';
      throw err;
    }
    return pi;
  }
  const found = await findPaymentIntentByBookingId(stripe, bookingId);
  return found.id;
}

export function paidAtSeconds(paymentIntent, charge) {
  if (charge?.created) return Number(charge.created);
  if (paymentIntent?.created) return Number(paymentIntent.created);
  return 0;
}

export function netAmountPaid(paymentIntent, charge) {
  const received = Number(paymentIntent?.amount_received ?? paymentIntent?.amount ?? 0);
  const refunded = Number(charge?.amount_refunded ?? 0);
  return Math.max(0, received - refunded);
}

export function refundState(paymentIntent, charge) {
  const received = Number(paymentIntent?.amount_received ?? paymentIntent?.amount ?? 0);
  const refunded = Number(charge?.amount_refunded ?? 0);
  if (charge?.refunded || (received > 0 && refunded >= received)) return 'full';
  if (refunded > 0) return 'partial';
  return 'none';
}

// Desconto = valor líquido da consulta, limitado ao preço do plano.
// Se o resto ficar entre 1 cêntimo e o mínimo cobrável do Stripe, o primeiro
// pagamento fica a 0 (o mesmo tratamento de fatura a zero já usado no checkout).
export function computeUpgradeDiscount(planAmount, paidAmount, currency) {
  const creditAmount = Math.min(Math.max(0, planAmount), Math.max(0, paidAmount));
  let amountDue = Math.max(0, planAmount - creditAmount);
  let waivedRemainder = 0;
  const minCharge = minChargeAmount(currency);
  if (amountDue > 0 && amountDue < minCharge) {
    waivedRemainder = amountDue;
    amountDue = 0;
  }
  return {
    creditAmount,
    discountAmount: planAmount - amountDue,
    amountDue,
    waivedRemainder,
    originalAmount: planAmount,
  };
}

function formatMoney(cents, currency, locale) {
  return new Intl.NumberFormat(locale || 'pt-PT', { style: 'currency', currency: String(currency).toUpperCase() }).format(cents / 100);
}

export function upgradeDurationMessage(plan, locale) {
  const price = formatMoney(plan.amount, plan.currency, locale);
  if (String(locale || '').startsWith('pt')) {
    return `O crédito aplica-se apenas ao primeiro pagamento. Depois, a renovação é de ${price} por ano.`;
  }
  return `The credit applies to the first payment only. After that, renewal is ${price} a year.`;
}

export function publicUpgradeCredit(result) {
  if (!result?.ok) return null;
  return {
    discountAmount: result.discountAmount,
    creditAmount: result.creditAmount,
    amountDue: result.amountDue,
    originalAmount: result.originalAmount,
    currency: result.currency,
    durationMessage: result.durationMessage,
    waivedRemainder: result.waivedRemainder || 0,
  };
}

async function loadCharge(stripe, paymentIntent) {
  const latest = paymentIntent?.latest_charge;
  if (latest && typeof latest === 'object') return latest;
  const chargeId = typeof latest === 'string' ? latest : '';
  if (chargeId && stripe.charges?.retrieve) {
    try { return await stripe.charges.retrieve(chargeId); } catch { return null; }
  }
  return null;
}

export function createRedemptionStore({ filePath, memoryOnly = false, seed = {} } = {}) {
  const memory = new Map(Object.entries(seed));
  const locks = new Map();

  async function readAll() {
    if (memoryOnly || !filePath) return Object.fromEntries(memory);
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      if (err?.code === 'ENOENT') return Object.fromEntries(memory);
      throw err;
    }
  }

  async function writeAll(data) {
    for (const [k, v] of Object.entries(data)) memory.set(k, v);
    if (memoryOnly || !filePath) return;
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  }

  async function withLock(id, fn) {
    const prev = locks.get(id) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    locks.set(id, prev.then(() => current));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(id) === current) locks.delete(id);
    }
  }

  return {
    withLock,
    async get(paymentIntentId) {
      const all = await readAll();
      return all[paymentIntentId] || memory.get(paymentIntentId) || null;
    },
    async set(paymentIntentId, record) {
      const all = await readAll();
      all[paymentIntentId] = record;
      await writeAll(all);
      return record;
    },
    async clear(paymentIntentId) {
      const all = await readAll();
      delete all[paymentIntentId];
      memory.delete(paymentIntentId);
      await writeAll(all);
    },
  };
}

function metadataRedeemed(paymentIntent) {
  return metaValue(paymentIntent?.metadata, REDEEMED_META_KEY) === REDEEMED_META_VALUE;
}

export async function inspectUpgradePayment(stripe, paymentIntentId) {
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
  const charge = await loadCharge(stripe, paymentIntent);
  return { paymentIntent, charge };
}

export async function resolveUpgradeCredit(stripe, {
  token,
  secret,
  plan,
  locale,
  country,
  messages,
  store,
  allowReserved = true,
} = {}) {
  const t = messages || {};
  const invalid = t.upgrade_invalid || 'Este link de crédito da consulta não é válido.';
  if (!secret) return fail(t.upgrade_unavailable || invalid, 'disabled');
  const verified = verifyUpgradeToken(token, secret);
  if (!verified.ok) return fail(invalid, 'invalid');
  if (!plan) return fail(invalid, 'invalid');

  let paymentIntent;
  let charge;
  try {
    ({ paymentIntent, charge } = await inspectUpgradePayment(stripe, verified.paymentIntentId));
  } catch {
    return fail(invalid, 'invalid');
  }

  if (!paymentIntent || paymentIntent.status !== 'succeeded') {
    return fail(t.upgrade_unpaid || invalid, 'unpaid');
  }
  if (String(paymentIntent.currency || '').toLowerCase() !== String(plan.currency || '').toLowerCase()) {
    return fail(invalid, 'currency');
  }
  if (!isConsultationPayment(paymentIntent)) {
    return fail(t.upgrade_not_consultation || invalid, 'not_consultation');
  }
  const market = marketFromUpgradeContext({ country, locale, currency: plan.currency });
  if (!isPlusIncludedConsultation(paymentIntent, charge, market)) {
    return fail(t.upgrade_not_eligible || invalid, 'not_eligible');
  }

  const refunds = refundState(paymentIntent, charge);
  const paidAmount = netAmountPaid(paymentIntent, charge);
  if (refunds === 'full' || paidAmount <= 0) {
    return fail(t.upgrade_refunded || invalid, 'refunded');
  }

  const local = store ? await store.get(verified.paymentIntentId) : null;
  if (metadataRedeemed(paymentIntent) || local?.status === 'redeemed') {
    return fail(t.upgrade_used || invalid, 'redeemed');
  }
  if (!allowReserved && local?.status === 'reserved') {
    return fail(t.upgrade_used || invalid, 'reserved');
  }

  const amounts = computeUpgradeDiscount(plan.amount, paidAmount, plan.currency);
  return {
    ok: true,
    paymentIntentId: verified.paymentIntentId,
    // Última subscrição que usou este crédito (sobrevive à perda do ficheiro local).
    reservedSubscriptionId: metaValue(paymentIntent.metadata, SUBSCRIPTION_META_KEY),
    paidAmount,
    refunds,
    ...amounts,
    currency: plan.currency,
    durationMessage: upgradeDurationMessage(plan, locale),
  };
}

export async function markPaymentIntentUpgrade(stripe, paymentIntentId, status, subscriptionId) {
  if (!stripe?.paymentIntents?.update) return;
  const metadata = { [REDEEMED_META_KEY]: status };
  if (subscriptionId) metadata[SUBSCRIPTION_META_KEY] = subscriptionId;
  try {
    await stripe.paymentIntents.update(paymentIntentId, { metadata });
  } catch {
    // A reserva local continua a valer mesmo que o metadata falhe.
  }
}

export async function reserveUpgradeCredit(store, paymentIntentId, subscriptionId = '') {
  return store.set(paymentIntentId, {
    status: 'reserved',
    subscriptionId: subscriptionId || '',
    at: new Date().toISOString(),
  });
}

export async function redeemUpgradeCredit(store, paymentIntentId, subscriptionId = '') {
  return store.set(paymentIntentId, {
    status: 'redeemed',
    subscriptionId: subscriptionId || '',
    at: new Date().toISOString(),
  });
}

const FIXTURE_GP_DESCRIPTION_PT = 'Fixture Patient - Consulta Clínica Geral / Check Up (Adultos) - Sun Dec 20 2026 10:00:00 GMT+0000';
const FIXTURE_GP_DESCRIPTION_IE = 'Fixture Patient - Online Doctor Consultation (GP) - Sun Dec 20 2026 10:00:00 GMT+0000';
const FIXTURE_GP_DESCRIPTION_UK = 'Fixture Patient - General GP Video Appointment - Sun Dec 20 2026 10:00:00 GMT+0000';

function fixtureIntent(id, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id,
    object: 'payment_intent',
    status: 'succeeded',
    currency: 'eur',
    amount: extra.amount ?? 3900,
    amount_received: extra.amount_received ?? extra.amount ?? 3900,
    created: extra.created ?? now - 3600,
    invoice: extra.invoice ?? null,
    latest_charge: extra.latest_charge ?? `ch_${id}`,
    description: extra.description ?? FIXTURE_GP_DESCRIPTION_PT,
    metadata: extra.metadata ?? { bookingId: 'bk_fixture', paymentAmount: String((extra.amount ?? 3900) / 100) },
    ...extra.pi,
  };
}

function fixtureCharge(intent, extra = {}) {
  return {
    id: typeof intent.latest_charge === 'string' ? intent.latest_charge : `ch_${intent.id}`,
    object: 'charge',
    paid: true,
    status: 'succeeded',
    amount: intent.amount,
    amount_refunded: extra.amount_refunded ?? 0,
    refunded: Boolean(extra.refunded),
    currency: intent.currency,
    created: intent.created,
    payment_intent: intent.id,
    description: intent.description || '',
  };
}

export function upgradeFixtureCatalog(now = Math.floor(Date.now() / 1000)) {
  const day = 24 * 60 * 60;
  const intents = {
    pi_upgrade_ok_3900: fixtureIntent('pi_upgrade_ok_3900', {
      amount: 3900,
      created: now - 3600,
      metadata: { bookingId: 'bk_ok_3900', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_expired: fixtureIntent('pi_upgrade_expired', {
      amount: 3900, created: now - (11 * day),
      metadata: { bookingId: 'bk_expired', bookingDate: '2026-12-01', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_refunded: fixtureIntent('pi_upgrade_refunded', {
      amount: 3900, created: now - 3600,
      metadata: { bookingId: 'bk_refunded', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_partial: fixtureIntent('pi_upgrade_partial', {
      amount: 3900, created: now - 3600,
      metadata: { bookingId: 'bk_partial', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_redeemed: fixtureIntent('pi_upgrade_redeemed', {
      amount: 3900,
      created: now - 3600,
      metadata: { bookingId: 'bk_used', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture', [REDEEMED_META_KEY]: REDEEMED_META_VALUE },
    }),
    pi_upgrade_above: fixtureIntent('pi_upgrade_above', {
      amount: 7000, created: now - 3600,
      metadata: { bookingId: 'bk_above', bookingDate: '2026-12-20', paymentAmount: '70', patient: 'fixture' },
    }),
    pi_upgrade_min: fixtureIntent('pi_upgrade_min', {
      amount: 5840, created: now - 3600,
      metadata: { bookingId: 'bk_min', bookingDate: '2026-12-20', paymentAmount: '58.40', patient: 'fixture' },
    }),
    pi_upgrade_gbp: fixtureIntent('pi_upgrade_gbp', { amount: 3900, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' } }),
    pi_upgrade_unpaid: fixtureIntent('pi_upgrade_unpaid', { amount: 3900, created: now - 3600, pi: { status: 'requires_payment_method', amount_received: 0 } }),
    pi_upgrade_not_consult: fixtureIntent('pi_upgrade_not_consult', {
      amount: 3900,
      created: now - 3600,
      metadata: { source: 'other' },
    }),
    pi_upgrade_gbp_online_4500: fixtureIntent('pi_upgrade_gbp_online_4500', {
      amount: 4500, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_online_4500', domain: 'https://app.semble.io' },
    }),
    pi_upgrade_gbp_online_4900: fixtureIntent('pi_upgrade_gbp_online_4900', {
      amount: 4900, created: now - 3600, description: 'Fixture Patient - Follow up GP appointment - 15 mins - Sun Dec 20 2026 10:00:00 GMT+0000', pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_online_4900', domain: 'https://app.semble.io', storeCardDetails: 'true' },
    }),
    pi_upgrade_gbp_online_source_only: fixtureIntent('pi_upgrade_gbp_online_source_only', {
      amount: 4500, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { source: 'online_booking' },
    }),
    pi_upgrade_shop_order: fixtureIntent('pi_upgrade_shop_order', {
      amount: 2500, created: now - 3600,
      metadata: { form_id: 'shop_form', form_name: 'Order from DrOnline', payment_id: 'pay_shop' },
    }),
    pi_upgrade_gbp_shop_order: fixtureIntent('pi_upgrade_gbp_shop_order', {
      amount: 2500, created: now - 3600, pi: { currency: 'gbp' },
      metadata: { form_id: 'shop_form', form_name: 'Order from DrOnline', payment_id: 'pay_shop' },
    }),
    pi_upgrade_payment_link: fixtureIntent('pi_upgrade_payment_link', {
      amount: 9905, created: now - 3600, pi: { currency: 'gbp' },
      metadata: { source: 'payment_link', domain: 'https://app.semble.io', invoice_id: 'inv_semble' },
    }),
    pi_upgrade_subscription: fixtureIntent('pi_upgrade_subscription', {
      amount: 14900, created: now - 3600, pi: { currency: 'gbp', invoice: 'in_plus_annual' },
      metadata: { source: 'checkout-plus', plan: 'annual' },
    }),
    pi_upgrade_subscription_update: fixtureIntent('pi_upgrade_subscription_update', {
      amount: 2900, created: now - 3600, pi: { currency: 'gbp' },
      metadata: {},
    }),
    pi_upgrade_ie_ok_3900: fixtureIntent('pi_upgrade_ie_ok_3900', {
      amount: 3900, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_IE,
      metadata: { bookingId: 'bk_ie_ok_3900', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_ie_expired: fixtureIntent('pi_upgrade_ie_expired', {
      amount: 3900, created: now - (11 * day), description: FIXTURE_GP_DESCRIPTION_IE,
      metadata: { bookingId: 'bk_ie_expired', bookingDate: '2026-12-01', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_ie_above: fixtureIntent('pi_upgrade_ie_above', {
      amount: 16000, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_IE,
      metadata: { bookingId: 'bk_ie_above', bookingDate: '2026-12-20', paymentAmount: '160', patient: 'fixture' },
    }),
    pi_upgrade_ie_min: fixtureIntent('pi_upgrade_ie_min', {
      amount: 14960, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_IE,
      metadata: { bookingId: 'bk_ie_min', bookingDate: '2026-12-20', paymentAmount: '149.60', patient: 'fixture' },
    }),
    pi_upgrade_gbp_ok_3900: fixtureIntent('pi_upgrade_gbp_ok_3900', {
      amount: 3900, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_ok_3900', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_gbp_expired: fixtureIntent('pi_upgrade_gbp_expired', {
      amount: 3900, created: now - (11 * day), description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_expired', bookingDate: '2026-12-01', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_gbp_refunded: fixtureIntent('pi_upgrade_gbp_refunded', {
      amount: 3900, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_refunded', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_gbp_redeemed: fixtureIntent('pi_upgrade_gbp_redeemed', {
      amount: 3900, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_used', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture', [REDEEMED_META_KEY]: REDEEMED_META_VALUE },
    }),
    pi_upgrade_gbp_above: fixtureIntent('pi_upgrade_gbp_above', {
      amount: 16000, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_above', bookingDate: '2026-12-20', paymentAmount: '160', patient: 'fixture' },
    }),
    pi_upgrade_gbp_min: fixtureIntent('pi_upgrade_gbp_min', {
      amount: 14880, created: now - 3600, description: FIXTURE_GP_DESCRIPTION_UK, pi: { currency: 'gbp' },
      metadata: { bookingId: 'bk_gbp_min', bookingDate: '2026-12-20', paymentAmount: '148.80', patient: 'fixture' },
    }),
    pi_upgrade_pt_urgente: fixtureIntent('pi_upgrade_pt_urgente', {
      amount: 3900, created: now - 3600,
      description: 'Fixture Patient - Consulta Médica Urgente (Adultos) - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_urgente', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_pt_weight_loss: fixtureIntent('pi_upgrade_pt_weight_loss', {
      amount: 5900, created: now - 3600,
      description: 'Fixture Patient - Consulta Inicial de Perda de Peso - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_weight', bookingDate: '2026-12-20', paymentAmount: '59', patient: 'fixture', landing_path: '/produto/consulta-inicial-de-perda-de-peso/' },
    }),
    pi_upgrade_pt_specialty: fixtureIntent('pi_upgrade_pt_specialty', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Endocrinologia - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_specialty', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_pt_psychology: fixtureIntent('pi_upgrade_pt_psychology', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Psicologia Clínica Adultos - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_psych', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_pt_nutrition: fixtureIntent('pi_upgrade_pt_nutrition', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Consulta de Nutrição - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_nutrition', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_pt_psychiatry: fixtureIntent('pi_upgrade_pt_psychiatry', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Psiquiatria - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_psychiatry', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_pt_pediatrics: fixtureIntent('pi_upgrade_pt_pediatrics', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Consulta de Pediatria - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_pediatrics', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_pt_menopause: fixtureIntent('pi_upgrade_pt_menopause', {
      amount: 7600, created: now - 3600,
      description: 'Fixture Patient - Consulta da Menopausa - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_menopause', bookingDate: '2026-12-20', paymentAmount: '76', patient: 'fixture' },
    }),
    pi_upgrade_pt_baixa: fixtureIntent('pi_upgrade_pt_baixa', {
      amount: 3900, created: now - 3600,
      description: 'Fixture Patient - Baixa Médica Online (Certificado de Incapacidade Temporária) - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_pt_baixa', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_pt_missing_type: fixtureIntent('pi_upgrade_pt_missing_type', {
      amount: 3900, created: now - 3600, description: '',
      metadata: { bookingId: 'bk_pt_missing', bookingDate: '2026-12-20', paymentAmount: '39', patient: 'fixture' },
    }),
    pi_upgrade_ie_adhd: fixtureIntent('pi_upgrade_ie_adhd', {
      amount: 39000, created: now - 3600,
      description: 'Fixture Patient - ADHD Assessment/Treatment for Adults – Consultation 3 of 3 - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_ie_adhd', bookingDate: '2026-12-20', paymentAmount: '390', patient: 'fixture' },
    }),
    pi_upgrade_ie_dermatology: fixtureIntent('pi_upgrade_ie_dermatology', {
      amount: 5500, created: now - 3600,
      description: 'Fixture Patient - Dermatology Video Consultation (GP) - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_ie_derm', bookingDate: '2026-12-20', paymentAmount: '55', patient: 'fixture' },
    }),
    pi_upgrade_ie_psychiatry: fixtureIntent('pi_upgrade_ie_psychiatry', {
      amount: 32000, created: now - 3600,
      description: 'Fixture Patient - Psychiatry Video Consultation - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_ie_psychiatry', bookingDate: '2026-12-20', paymentAmount: '320', patient: 'fixture' },
    }),
    pi_upgrade_ie_psychiatry_followup: fixtureIntent('pi_upgrade_ie_psychiatry_followup', {
      amount: 25000, created: now - 3600,
      description: 'Fixture Patient - Psychiatry Video Consultation - Follow Up - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_ie_psych_fu', bookingDate: '2026-12-20', paymentAmount: '250', patient: 'fixture' },
    }),
    pi_upgrade_ie_sick_leave: fixtureIntent('pi_upgrade_ie_sick_leave', {
      amount: 4500, created: now - 3600,
      description: 'Fixture Patient - Sick Leave - Sun Dec 20 2026 10:00:00 GMT+0000',
      metadata: { bookingId: 'bk_ie_sick', bookingDate: '2026-12-20', paymentAmount: '45', patient: 'fixture' },
    }),
    pi_upgrade_gbp_children: fixtureIntent('pi_upgrade_gbp_children', {
      amount: 5900, created: now - 3600, description: "Fixture Patient - Children's Online Consultation - Sun Dec 20 2026 10:00:00 GMT+0000", pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_children', domain: 'https://app.semble.io' },
    }),
    pi_upgrade_gbp_children_triage: fixtureIntent('pi_upgrade_gbp_children_triage', {
      amount: 5300, created: now - 3600, description: "Fixture Patient - Children's Online Triage Consultation - Sun Dec 20 2026 10:00:00 GMT+0000", pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_triage', domain: 'https://app.semble.io' },
    }),
    pi_upgrade_gbp_sick_note: fixtureIntent('pi_upgrade_gbp_sick_note', {
      amount: 4900, created: now - 3600, description: 'Fixture Patient - Sick Note Video Appointment - Sun Dec 20 2026 10:00:00 GMT+0000', pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_sick', domain: 'https://app.semble.io' },
    }),
    pi_upgrade_gbp_dermatology: fixtureIntent('pi_upgrade_gbp_dermatology', {
      amount: 5900, created: now - 3600, description: 'Fixture Patient - Dermatology GP Appointment - Sun Dec 20 2026 10:00:00 GMT+0000', pi: { currency: 'gbp' },
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_derm', domain: 'https://app.semble.io' },
    }),
  };
  const charges = {
    ch_pi_upgrade_ok_3900: fixtureCharge(intents.pi_upgrade_ok_3900),
    ch_pi_upgrade_expired: fixtureCharge(intents.pi_upgrade_expired),
    ch_pi_upgrade_refunded: fixtureCharge(intents.pi_upgrade_refunded, { amount_refunded: 3900, refunded: true }),
    ch_pi_upgrade_partial: fixtureCharge(intents.pi_upgrade_partial, { amount_refunded: 1000, refunded: false }),
    ch_pi_upgrade_redeemed: fixtureCharge(intents.pi_upgrade_redeemed),
    ch_pi_upgrade_above: fixtureCharge(intents.pi_upgrade_above),
    ch_pi_upgrade_min: fixtureCharge(intents.pi_upgrade_min),
    ch_pi_upgrade_gbp: fixtureCharge(intents.pi_upgrade_gbp),
    ch_pi_upgrade_unpaid: fixtureCharge(intents.pi_upgrade_unpaid),
    ch_pi_upgrade_not_consult: fixtureCharge(intents.pi_upgrade_not_consult),
    ch_pi_upgrade_gbp_online_4500: fixtureCharge(intents.pi_upgrade_gbp_online_4500),
    ch_pi_upgrade_gbp_online_4900: fixtureCharge(intents.pi_upgrade_gbp_online_4900),
    ch_pi_upgrade_gbp_online_source_only: fixtureCharge(intents.pi_upgrade_gbp_online_source_only),
    ch_pi_upgrade_shop_order: fixtureCharge(intents.pi_upgrade_shop_order),
    ch_pi_upgrade_gbp_shop_order: fixtureCharge(intents.pi_upgrade_gbp_shop_order),
    ch_pi_upgrade_payment_link: fixtureCharge(intents.pi_upgrade_payment_link),
    ch_pi_upgrade_subscription: fixtureCharge(intents.pi_upgrade_subscription),
    ch_pi_upgrade_subscription_update: fixtureCharge(intents.pi_upgrade_subscription_update),
    ch_pi_upgrade_ie_ok_3900: fixtureCharge(intents.pi_upgrade_ie_ok_3900),
    ch_pi_upgrade_ie_expired: fixtureCharge(intents.pi_upgrade_ie_expired),
    ch_pi_upgrade_ie_above: fixtureCharge(intents.pi_upgrade_ie_above),
    ch_pi_upgrade_ie_min: fixtureCharge(intents.pi_upgrade_ie_min),
    ch_pi_upgrade_gbp_ok_3900: fixtureCharge(intents.pi_upgrade_gbp_ok_3900),
    ch_pi_upgrade_gbp_expired: fixtureCharge(intents.pi_upgrade_gbp_expired),
    ch_pi_upgrade_gbp_refunded: fixtureCharge(intents.pi_upgrade_gbp_refunded, { amount_refunded: 3900, refunded: true }),
    ch_pi_upgrade_gbp_redeemed: fixtureCharge(intents.pi_upgrade_gbp_redeemed),
    ch_pi_upgrade_gbp_above: fixtureCharge(intents.pi_upgrade_gbp_above),
    ch_pi_upgrade_gbp_min: fixtureCharge(intents.pi_upgrade_gbp_min),
    ch_pi_upgrade_pt_urgente: fixtureCharge(intents.pi_upgrade_pt_urgente),
    ch_pi_upgrade_pt_weight_loss: fixtureCharge(intents.pi_upgrade_pt_weight_loss),
    ch_pi_upgrade_pt_specialty: fixtureCharge(intents.pi_upgrade_pt_specialty),
    ch_pi_upgrade_pt_psychology: fixtureCharge(intents.pi_upgrade_pt_psychology),
    ch_pi_upgrade_pt_nutrition: fixtureCharge(intents.pi_upgrade_pt_nutrition),
    ch_pi_upgrade_pt_psychiatry: fixtureCharge(intents.pi_upgrade_pt_psychiatry),
    ch_pi_upgrade_pt_pediatrics: fixtureCharge(intents.pi_upgrade_pt_pediatrics),
    ch_pi_upgrade_pt_menopause: fixtureCharge(intents.pi_upgrade_pt_menopause),
    ch_pi_upgrade_pt_baixa: fixtureCharge(intents.pi_upgrade_pt_baixa),
    ch_pi_upgrade_pt_missing_type: fixtureCharge(intents.pi_upgrade_pt_missing_type),
    ch_pi_upgrade_ie_adhd: fixtureCharge(intents.pi_upgrade_ie_adhd),
    ch_pi_upgrade_ie_dermatology: fixtureCharge(intents.pi_upgrade_ie_dermatology),
    ch_pi_upgrade_ie_psychiatry: fixtureCharge(intents.pi_upgrade_ie_psychiatry),
    ch_pi_upgrade_ie_psychiatry_followup: fixtureCharge(intents.pi_upgrade_ie_psychiatry_followup),
    ch_pi_upgrade_ie_sick_leave: fixtureCharge(intents.pi_upgrade_ie_sick_leave),
    ch_pi_upgrade_gbp_children: fixtureCharge(intents.pi_upgrade_gbp_children),
    ch_pi_upgrade_gbp_children_triage: fixtureCharge(intents.pi_upgrade_gbp_children_triage),
    ch_pi_upgrade_gbp_sick_note: fixtureCharge(intents.pi_upgrade_gbp_sick_note),
    ch_pi_upgrade_gbp_dermatology: fixtureCharge(intents.pi_upgrade_gbp_dermatology),
  };
  return { intents, charges };
}

export function createUpgradeFixtureStripe({ catalog = upgradeFixtureCatalog(), store, planAmount = 5880 } = {}) {
  const customers = [];
  const invoiceItems = [];
  const subscriptions = new Map();
  let seq = 1;

  const stripe = {
    paymentIntents: {
      async retrieve(id) {
        const found = catalog.intents[id];
        if (!found) {
          const err = new Error('No such payment_intent');
          err.statusCode = 404;
          throw err;
        }
        const local = store ? await store.get(id) : null;
        const metadata = { ...found.metadata };
        if (local?.status === 'redeemed') metadata[REDEEMED_META_KEY] = REDEEMED_META_VALUE;
        if (local?.status === 'reserved') metadata[REDEEMED_META_KEY] = RESERVED_META_VALUE;
        return { ...found, metadata, latest_charge: catalog.charges[found.latest_charge] || found.latest_charge };
      },
      async update(id, payload) {
        const found = catalog.intents[id];
        if (!found) {
          const err = new Error('No such payment_intent');
          err.statusCode = 404;
          throw err;
        }
        found.metadata = { ...found.metadata, ...(payload.metadata || {}) };
        return found;
      },
      async search({ query } = {}) {
        const m = String(query || '').match(/metadata\['(bookingIds?)'\]:'([^']*)'/);
        const key = m ? m[1] : '';
        const bookingId = m ? m[2] : '';
        const data = Object.values(catalog.intents).filter((pi) => {
          if (!bookingId) return false;
          if (key === 'bookingIds') return paymentIntentHasBookingId(pi, bookingId) && Boolean(pi.metadata?.bookingIds);
          return (pi.metadata?.bookingId || '') === bookingId;
        });
        return { data };
      },
      async list() {
        return { data: Object.values(catalog.intents) };
      },
    },
    charges: {
      async retrieve(id) {
        const found = catalog.charges[id];
        if (!found) {
          const err = new Error('No such charge');
          err.statusCode = 404;
          throw err;
        }
        return found;
      },
    },
    customers: {
      async create(payload) {
        const customer = { id: `cus_upgrade_${seq++}`, ...payload };
        customers.push(customer);
        return customer;
      },
    },
    invoiceItems: {
      async create(payload) {
        const item = { id: `ii_upgrade_${seq++}`, ...payload };
        invoiceItems.push(item);
        return item;
      },
    },
    subscriptions: {
      async create(payload) {
        const credit = invoiceItems.filter((item) => item.customer === payload.customer).reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const amountDue = Math.max(0, planAmount + credit);
        const sub = {
          id: `sub_upgrade_${seq++}`,
          status: amountDue === 0 ? 'active' : 'incomplete',
          customer: payload.customer,
          metadata: payload.metadata || {},
          latest_invoice: amountDue === 0
            ? { confirmation_secret: null, amount_due: 0, amount_paid: 0, status: 'paid' }
            : { confirmation_secret: { client_secret: `pi_upgrade_secret_${seq}` }, amount_due: amountDue, status: 'open' },
          pending_setup_intent: amountDue === 0 ? { client_secret: `seti_upgrade_${seq}` } : null,
        };
        subscriptions.set(sub.id, sub);
        return sub;
      },
      async retrieve(id) {
        const sub = subscriptions.get(id);
        if (!sub) {
          const err = new Error('No such subscription');
          err.statusCode = 404;
          throw err;
        }
        return sub;
      },
      async cancel(id) {
        const sub = subscriptions.get(id);
        if (sub) sub.status = 'canceled';
        return sub || { id, status: 'canceled' };
      },
    },
    _fixture: { customers, invoiceItems, subscriptions },
  };
  return stripe;
}
