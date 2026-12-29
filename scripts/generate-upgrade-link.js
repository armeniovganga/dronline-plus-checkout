#!/usr/bin/env node
// Gera links de checkout com crédito automático da consulta (?upgrade=).
// O token é HMAC-SHA256 (v1) e só leva o PaymentIntent id — nunca o preço, email ou nome.
//
// Um link:
//   UPGRADE_TOKEN_SECRET=... STRIPE_SECRET_KEY=sk_... \
//     node scripts/generate-upgrade-link.js --pi pi_xxx
//   UPGRADE_TOKEN_SECRET=... STRIPE_SECRET_KEY=sk_... \
//     node scripts/generate-upgrade-link.js --booking-id BOOKING_ID
//
// Lote (um id por linha, ou CSV com colunas pi / payment_intent / bookingId / booking_id):
//   node scripts/generate-upgrade-link.js --batch ids.txt
//   node scripts/generate-upgrade-link.js --batch -   < ids.txt
//
// Por omissão o URL segue COUNTRY (pt / ie / uk):
//   https://plus.dronline.pt/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
//   https://plus.dronline.ie/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
//   https://plus.dronline.uk/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
//
// Sem bookingId nem PaymentIntent na folha do call-center: obter o pi_ no Dashboard
// Stripe da conta desse país (Pagamentos → o pagamento da consulta → ID do PaymentIntent)
// ou pesquisar metadata.bookingId / metadata.bookingIds. Não imprime o segredo. Cada país usa o seu
// UPGRADE_TOKEN_SECRET e a sua STRIPE_SECRET_KEY.

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Stripe from 'stripe';
import {
  buildUpgradeCheckoutUrl,
  createUpgradeFixtureStripe,
  DEFAULT_UPGRADE_CHECKOUT_BASE,
  DEFAULT_UPGRADE_UTM_SOURCE,
  isConsultationPayment,
  isPlusIncludedConsultation,
  marketFromUpgradeContext,
  resolvePaymentIntentId,
  signUpgradeToken,
  upgradeCheckoutBaseForCountry,
  upgradeFixturesEnabled,
  upgradeSecretFromEnv,
} from '../upgrade.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function usage(exitCode = 1) {
  const text = `Uso:
  node scripts/generate-upgrade-link.js --pi pi_xxx
  node scripts/generate-upgrade-link.js --booking-id BOOKING_ID
  node scripts/generate-upgrade-link.js --batch ids.txt
  node scripts/generate-upgrade-link.js --batch -

Opções:
  --pi ID              PaymentIntent da consulta (pi_...)
  --booking-id ID      metadata.bookingId ou metadata.bookingIds no Stripe deste país
  --batch FICHEIRO     lote; '-' lê stdin
  --base URL           omissão: PUBLIC_BASE_URL, senão o checkout de COUNTRY (${DEFAULT_UPGRADE_CHECKOUT_BASE} se COUNTRY estiver vazio)
  --plan annual        omissão: annual
  --utm-source VALOR   omissão: ${DEFAULT_UPGRADE_UTM_SOURCE}
  --json               uma linha JSON por link (url, pi)
  --fixtures           só em teste: não chama o Stripe

Variáveis: UPGRADE_TOKEN_SECRET (obrigatória). STRIPE_SECRET_KEY se usar --booking-id ou --batch com bookingId.
`;
  process.stderr.write(text);
  process.exit(exitCode);
}

function parseArgs(argv) {
  const out = { json: false, fixtures: false, batch: '', pi: '', bookingId: '', base: '', plan: 'annual', utmSource: DEFAULT_UPGRADE_UTM_SOURCE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--help' || a === '-h') usage(0);
    else if (a === '--json') out.json = true;
    else if (a === '--fixtures') out.fixtures = true;
    else if (a === '--pi') out.pi = next() || '';
    else if (a === '--booking-id') out.bookingId = next() || '';
    else if (a === '--batch') out.batch = next() || '';
    else if (a === '--base') out.base = next() || '';
    else if (a === '--plan') out.plan = next() || 'annual';
    else if (a === '--utm-source') out.utmSource = next() ?? DEFAULT_UPGRADE_UTM_SOURCE;
    else usage();
  }
  return out;
}

function parseBatchLine(line, header) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (header) {
    const cols = trimmed.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    const row = {};
    header.forEach((key, i) => { row[key] = cols[i] || ''; });
    return {
      pi: row.pi || row.payment_intent || row.paymentIntent || row.payment_intent_id || '',
      bookingId: row.bookingId || row.booking_id || row.booking || '',
    };
  }
  if (trimmed.includes(',')) {
    const [a, b] = trimmed.split(',').map((s) => s.trim());
    if (a.startsWith('pi_')) return { pi: a, bookingId: b || '' };
    if (b?.startsWith('pi_')) return { pi: b, bookingId: a };
    return { pi: '', bookingId: a };
  }
  if (trimmed.startsWith('pi_')) return { pi: trimmed, bookingId: '' };
  return { pi: '', bookingId: trimmed };
}

async function readBatch(source) {
  const raw = source === '-' ? await readStdin() : await readFile(source, 'utf8');
  const lines = raw.split(/\r?\n/);
  let header = null;
  const rows = [];
  for (const line of lines) {
    if (!header && /booking|payment_intent|(^|,)pi(,|$)/i.test(line) && !line.trim().startsWith('pi_')) {
      header = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      continue;
    }
    const row = parseBatchLine(line, header);
    if (row) rows.push(row);
  }
  return rows;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

function printLink({ url, pi, json }) {
  if (json) process.stdout.write(JSON.stringify({ url, pi }) + '\n');
  else process.stdout.write(url + '\n');
}

const args = parseArgs(process.argv.slice(2));
if (!args.pi && !args.bookingId && !args.batch) usage();

const secret = upgradeSecretFromEnv();
if (!secret) {
  console.error('Falta UPGRADE_TOKEN_SECRET no ambiente ou no .env.');
  process.exit(1);
}

const fixtures = args.fixtures || upgradeFixturesEnabled(process.env, String(process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test_'));
let stripe = null;
if (fixtures) stripe = createUpgradeFixtureStripe();
else if (args.bookingId || args.batch || args.pi) {
  if (!process.env.STRIPE_SECRET_KEY && (args.bookingId || args.batch)) {
    console.error('Para resolver bookingId é preciso STRIPE_SECRET_KEY da conta Stripe deste país.');
    process.exit(1);
  }
  if (process.env.STRIPE_SECRET_KEY) {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { appInfo: { name: 'dronline-plus-checkout-upgrade-links' } });
  }
}

async function assertPlusGpConsultation(paymentIntentId) {
  if (!stripe?.paymentIntents?.retrieve) return;
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
  const charge = paymentIntent?.latest_charge && typeof paymentIntent.latest_charge === 'object'
    ? paymentIntent.latest_charge
    : null;
  const market = marketFromUpgradeContext({
    country: process.env.COUNTRY || 'pt',
    currency: paymentIntent?.currency,
  });
  if (!isConsultationPayment(paymentIntent, charge) || !isPlusIncludedConsultation(paymentIntent, charge, market)) {
    const err = new Error('Este PaymentIntent não é uma consulta incluída a 0 € no Dr.Online Plus deste país.');
    err.code = 'not_eligible';
    throw err;
  }
}

async function linkFor(row) {
  const pi = await resolvePaymentIntentId(stripe, { paymentIntentId: row.pi, bookingId: row.bookingId });
  await assertPlusGpConsultation(pi);
  const token = signUpgradeToken(pi, secret);
  const url = buildUpgradeCheckoutUrl({
    token,
    baseUrl: args.base || process.env.PUBLIC_BASE_URL || upgradeCheckoutBaseForCountry(process.env.COUNTRY),
    plan: args.plan,
    utmSource: args.utmSource,
  });
  return { url, pi };
}

try {
  if (args.batch) {
    const rows = await readBatch(args.batch);
    if (!rows.length) {
      console.error('O lote está vazio.');
      process.exit(1);
    }
    for (const row of rows) {
      const link = await linkFor(row);
      printLink({ ...link, json: args.json });
    }
  } else {
    const link = await linkFor({ pi: args.pi, bookingId: args.bookingId });
    printLink({ ...link, json: args.json });
  }
} catch (err) {
  console.error(err.message || 'Não foi possível gerar o link.');
  process.exit(1);
}
