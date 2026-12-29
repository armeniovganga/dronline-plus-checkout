import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appointmentTypeFromDescription,
  evaluatePlusUpgradeType,
  isConsultationPayment,
  isPlusIncludedConsultation,
  resolveUpgradeCredit,
  signUpgradeToken,
  createRedemptionStore,
} from '../upgrade.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const csvPath = path.join(root, 'test/fixtures/upgrade-type-variants.csv');
const FIXTURE_DATE = 'Sun Dec 20 2026 10:00:00 GMT+0000';
const secret = 'test-upgrade-secret-do-not-use-in-prod';

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift();
  return rows.filter((cols) => cols.some(Boolean)).map((cols) => {
    const item = {};
    header.forEach((key, i) => { item[key] = cols[i] || ''; });
    return item;
  });
}

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

function isUkPartner(type) {
  return /\((?:patchs|way'?s pharmacy|totum)\)/i.test(type)
    || /\b(patchs|way'?s pharmacy|totum)\b/i.test(type);
}

// Decisões do product owner, independentes do matcher.
export function expectedUpgradeAccept(row) {
  const type = row.type_string;
  const n = normalize(type);
  if (row.source_format === 'other_description') return false;
  if (row.market === 'UK' && isUkPartner(type)) return false;
  if (row.market === 'UK' && n === 'medical letter') return false;
  if (row.market === 'IE' && n === 'same day video consultation') return false;
  if (n.includes('psicotecn')) return false;
  if (n.includes('referenciacao')) return false;
  if (row.market === 'IE' && row.source_format === 'old_store_order' && (type === 'Sick Note' || type === 'NEW Sick Leave')) {
    return true;
  }
  return row.classification === 'eligible';
}

function paymentFromRow(row, index) {
  const market = row.market.toLowerCase();
  const currency = market === 'uk' ? 'gbp' : 'eur';
  if (row.source_format === 'old_store_order') {
    const host = market === 'uk' ? 'Dr.Online UK' : `DrOnline.${market}`;
    return {
      id: `pi_csv_${index}`,
      status: 'succeeded',
      currency,
      amount: 3900,
      amount_received: 3900,
      invoice: null,
      description: `Order ${1000 + index} from ${host}`,
      metadata: {
        order_id: String(1000 + index),
        partner: 'PaymentPlugins',
        [`product_${index + 1}`]: `${row.type_string} x 1`,
      },
    };
  }
  if (row.source_format === 'booking_description') {
    return {
      id: `pi_csv_${index}`,
      status: 'succeeded',
      currency,
      amount: 3900,
      amount_received: 3900,
      invoice: null,
      description: `Fixture Patient - ${row.type_string} - ${FIXTURE_DATE}`,
      metadata: {
        bookingId: `bk_csv_${index}`,
        bookingDate: '2026-12-20',
        paymentAmount: '39',
        patient: 'fixture',
      },
    };
  }
  return {
    id: `pi_csv_${index}`,
    status: 'succeeded',
    currency,
    amount: 3900,
    amount_received: 3900,
    invoice: null,
    description: row.type_string.startsWith('(sem descrição)') ? '' : row.type_string,
    metadata: {},
  };
}

function acceptedByCode(paymentIntent, market) {
  return isConsultationPayment(paymentIntent) && isPlusIncludedConsultation(paymentIntent, null, market);
}

const variants = parseCsv(readFileSync(csvPath, 'utf8'));

describe('parser robusto da description', () => {
  it('lê o tipo a partir do fim quando o nome ou o tipo têm " - "', () => {
    assert.equal(
      appointmentTypeFromDescription('Given - Ruzsits - Online Doctor Consultation (GP) - Sun Dec 20 2026 10:00:00 GMT+0000'),
      'Ruzsits - Online Doctor Consultation (GP)',
    );
    assert.equal(
      appointmentTypeFromDescription('Fixture Patient - Psychiatry Video Consultation - Follow Up - Sun Dec 20 2026 10:00:00 GMT+0000'),
      'Psychiatry Video Consultation - Follow Up',
    );
    assert.equal(
      appointmentTypeFromDescription('Fixture Patient - General GP Video Appointment - 15 minutes - 2026-03-05T10:00:00.000Z'),
      'General GP Video Appointment',
    );
    assert.equal(
      appointmentTypeFromDescription('Fixture Patient - General GP Appointment 30 Mins (Patchs) - Sun Dec 20 2026 10:00:00 GMT+0000'),
      'General GP Appointment (Patchs)',
    );
  });
});

describe('variants.csv: uma asserção por linha', () => {
  it(`tem as ${variants.length} linhas da análise 2026`, () => {
    assert.equal(variants.length, 337);
  });

  for (const [index, row] of variants.entries()) {
    const title = `${row.market} ${row.source_format} ${row.type_string}`.slice(0, 180);
    it(title, () => {
      const paymentIntent = paymentFromRow(row, index);
      const market = row.market.toLowerCase();
      const expected = expectedUpgradeAccept(row);
      assert.equal(
        acceptedByCode(paymentIntent, market),
        expected,
        `${title} expected ${expected ? 'accept' : 'refuse'}`,
      );
    });
  }
});

describe('casos reais recusados pelo product owner', () => {
  const rejected = [
    ['pt', 'Endocrinologia', 5500],
    ['pt', 'Consulta de Pediatria', 5500],
    ['pt', 'Consulta da Menopausa', 7600],
    ['pt', 'Consulta Inicial de Perda de Peso', 5900],
    ['ie', 'Psychiatry Video Consultation - Follow Up', 25000],
    ['ie', 'ADHD Assessment/Treatment for Adults – Consultation 3 of 3', 39000],
    ['ie', 'Dermatology Video Consultation (GP)', 5500],
    ['uk', "Children's Online Triage Consultation", 5300],
    ['uk', 'General GP Appointment (Patchs)', 4500],
    ['uk', 'Medical Letter', 5500],
  ];

  for (const [market, type, amount] of rejected) {
    it(`recusa ${market} ${type} ${amount}`, () => {
      const paymentIntent = {
        id: 'pi_real_reject',
        description: `Fixture Patient - ${type} - ${FIXTURE_DATE}`,
        metadata: { bookingId: 'bk_real', patient: 'fixture', paymentAmount: String(amount / 100) },
      };
      assert.equal(isConsultationPayment(paymentIntent), true);
      assert.equal(isPlusIncludedConsultation(paymentIntent, null, market), false);
      const evaluation = evaluatePlusUpgradeType(paymentIntent, null, market);
      assert.equal(evaluation.ok, false);
    });
  }
});

describe('loja antiga e encomendas com vários produtos', () => {
  it('aceita um produto elegível da loja antiga', () => {
    const paymentIntent = {
      description: 'Order 674392 from DrOnline.pt',
      metadata: { product_346506: 'Atestado Médico Carta de Condução x 1', order_id: '674392' },
    };
    assert.equal(isConsultationPayment(paymentIntent), true);
    assert.equal(isPlusIncludedConsultation(paymentIntent, null, 'pt'), true);
  });

  it('recusa encomenda com vários produtos porque o metadata não traz o valor da linha', () => {
    const paymentIntent = {
      description: 'Order 1 from DrOnline.ie',
      metadata: {
        product_1: 'Online Doctor Consultation (GP) x 1',
        product_2: 'Sick certificate addon x 1',
      },
    };
    const evaluation = evaluatePlusUpgradeType(paymentIntent, null, 'ie');
    assert.equal(evaluation.ok, false);
    assert.equal(evaluation.reason, 'old_store_multi_product');
  });
});

describe('log de recusa sem dados pessoais', () => {
  it('regista mercado, PaymentIntent, tipo e motivo, sem nome nem segredo', async () => {
    const lines = [];
    const original = console.info;
    console.info = (line) => { lines.push(String(line)); };
    try {
      const paymentIntent = {
        id: 'pi_upgrade_pt_specialty',
        object: 'payment_intent',
        status: 'succeeded',
        currency: 'eur',
        amount: 5500,
        amount_received: 5500,
        invoice: null,
        latest_charge: null,
        description: 'Maria Silva - Endocrinologia - Sun Dec 20 2026 10:00:00 GMT+0000',
        metadata: { bookingId: 'bk_pt_specialty', patient: 'Maria Silva', paymentAmount: '55' },
      };
      const stripe = {
        paymentIntents: {
          async retrieve() { return paymentIntent; },
        },
      };
      const result = await resolveUpgradeCredit(stripe, {
        token: signUpgradeToken('pi_upgrade_pt_specialty', secret),
        secret,
        plan: { amount: 5880, currency: 'eur' },
        locale: 'pt-PT',
        country: 'pt',
        store: createRedemptionStore({ memoryOnly: true }),
      });
      assert.equal(result.ok, false);
      assert.equal(result.code, 'not_eligible');
      const logged = lines.map((line) => JSON.parse(line)).find((row) => row.event === 'upgrade_credit_refused');
      assert.ok(logged);
      assert.equal(logged.market, 'pt');
      assert.equal(logged.paymentIntentId, 'pi_upgrade_pt_specialty');
      assert.equal(logged.parsedLabel, 'Endocrinologia');
      assert.equal(logged.reason, 'not_eligible');
      const blob = JSON.stringify(logged);
      assert.equal(blob.includes('Maria Silva'), false);
      assert.equal(blob.includes(secret), false);
      assert.equal(blob.includes('patient'), false);
    } finally {
      console.info = original;
    }
  });
});
