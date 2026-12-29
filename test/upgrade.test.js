import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countryConfig } from '../countries.js';
import { createCheckoutSubscription } from '../subscription.js';
import {
  buildUpgradeCheckoutUrl,
  computeUpgradeDiscount,
  createRedemptionStore,
  createUpgradeFixtureStripe,
  appointmentTypeFromDescription,
  findPaymentIntentByBookingId,
  isConsultationPayment,
  isPlusIncludedConsultation,
  PLUS_UPGRADE_INCLUDED_TYPES,
  publicUpgradeCredit,
  resolveUpgradeCredit,
  signUpgradeToken,
  upgradeTokenFromQuery,
  verifyUpgradeToken,
} from '../upgrade.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pt = countryConfig('pt');
const annual = pt.plans.annual;
const messages = pt.t;
const secret = 'test-upgrade-secret-do-not-use-in-prod';
const FIXTURE_DATE = 'Sun Dec 20 2026 10:00:00 GMT+0000';

function bookingDescription(type) {
  return `Fixture Patient - ${type} - ${FIXTURE_DATE}`;
}

function fixtures(seed) {
  const store = createRedemptionStore({ memoryOnly: true, seed });
  return { store, stripe: createUpgradeFixtureStripe({ store }) };
}

function resolve(pi, extra = {}) {
  const { store, stripe } = extra.fx || fixtures(extra.seed);
  const token = extra.token ?? signUpgradeToken(pi, extra.secret || secret);
  return resolveUpgradeCredit(stripe, {
    token,
    secret: extra.verifySecret !== undefined ? extra.verifySecret : secret,
    plan: extra.plan || annual,
    locale: extra.locale || 'pt-PT',
    country: extra.country || (String(extra.locale || 'pt-PT').toLowerCase().includes('ie') ? 'ie' : String(extra.locale || '').toLowerCase().includes('gb') ? 'uk' : 'pt'),
    messages: extra.messages || messages,
    store,
  });
}

describe('token de upgrade', () => {
  it('assina e verifica o PaymentIntent sem incluir preço', () => {
    const token = signUpgradeToken('pi_upgrade_ok_3900', secret);
    assert.match(token, /^v1\./);
    assert.equal(token.includes('3900'), false);
    assert.equal(token.includes('58'), false);
    const verified = verifyUpgradeToken(token, secret);
    assert.equal(verified.ok, true);
    assert.equal(verified.paymentIntentId, 'pi_upgrade_ok_3900');
    assert.equal(upgradeTokenFromQuery(`plan=annual&utm_source=phonecall&upgrade=${token}`), token);
  });

  it('recusa token adulterado ou com outro segredo', () => {
    const token = signUpgradeToken('pi_upgrade_ok_3900', secret);
    const tampered = token.slice(0, -2) + 'aa';
    assert.equal(verifyUpgradeToken(tampered, secret).ok, false);
    assert.equal(verifyUpgradeToken(token, 'outro-segredo').ok, false);
    const swapped = signUpgradeToken('pi_upgrade_above', secret).split('.');
    const mixed = `${token.split('.')[0]}.${token.split('.')[1]}.${swapped[2]}`;
    assert.equal(verifyUpgradeToken(mixed, secret).ok, false);
  });
});

describe('URL do checkout', () => {
  it('mantém utm_source=phonecall e o parâmetro upgrade', () => {
    const token = signUpgradeToken('pi_upgrade_ok_3900', secret);
    const url = buildUpgradeCheckoutUrl({ token });
    assert.equal(url.startsWith('https://plus.dronline.pt/checkout?'), true);
    assert.match(url, /plan=annual/);
    assert.match(url, /utm_source=phonecall/);
    assert.match(url, /upgrade=/);
    assert.equal(url.includes('promo='), false);
  });
});

describe('elegibilidade e desconto', () => {
  it('aceita um token válido e desconta o valor da consulta', async () => {
    const result = await resolve('pi_upgrade_ok_3900');
    assert.equal(result.ok, true);
    assert.equal(result.creditAmount, 3900);
    assert.equal(result.discountAmount, 3900);
    assert.equal(result.amountDue, 1980);
    const pub = publicUpgradeCredit(result);
    assert.equal(pub.paymentIntentId, undefined);
    assert.equal(pub.amountDue, 1980);
    assert.match(pub.durationMessage, /primeiro pagamento/);
    assert.match(pub.durationMessage, /58,80/);
  });

  it('recusa token adulterado', async () => {
    const token = signUpgradeToken('pi_upgrade_ok_3900', secret);
    const result = await resolve('pi_upgrade_ok_3900', { token: token.slice(0, -1) + 'x' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid');
  });

  it('aceita consulta com mais de 10 dias', async () => {
    const result = await resolve('pi_upgrade_expired');
    assert.equal(result.ok, true);
    assert.equal(result.discountAmount, 3900);
    assert.equal(result.amountDue, 1980);
  });

  it('recusa pagamento reembolsado na totalidade', async () => {
    const result = await resolve('pi_upgrade_refunded');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'refunded');
  });

  it('num reembolso parcial credita só o valor líquido', async () => {
    const result = await resolve('pi_upgrade_partial');
    assert.equal(result.ok, true);
    assert.equal(result.paidAmount, 2900);
    assert.equal(result.amountDue, 2980);
  });

  it('recusa consulta já utilizada', async () => {
    const result = await resolve('pi_upgrade_redeemed', {
      seed: { pi_upgrade_redeemed: { status: 'redeemed' } },
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'redeemed');
  });

  it('limita o crédito ao preço do plano anual', async () => {
    const result = await resolve('pi_upgrade_above');
    assert.equal(result.ok, true);
    assert.equal(result.creditAmount, 5880);
    assert.equal(result.discountAmount, 5880);
    assert.equal(result.amountDue, 0);
  });

  it('se o resto ficar abaixo do mínimo cobrável, o total fica a 0', async () => {
    const result = await resolve('pi_upgrade_min');
    assert.equal(result.ok, true);
    assert.equal(result.creditAmount, 5840);
    assert.equal(result.waivedRemainder, 40);
    assert.equal(result.amountDue, 0);
    assert.equal(result.discountAmount, 5880);
    const edge = computeUpgradeDiscount(5880, 5831, 'eur');
    assert.equal(edge.amountDue, 0);
    const ok = computeUpgradeDiscount(5880, 5380, 'eur');
    assert.equal(ok.amountDue, 500);
  });

  it('desliga a funcionalidade quando o segredo falta', async () => {
    const result = await resolve('pi_upgrade_ok_3900', { verifySecret: '' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'disabled');
  });

  it('desconta a consulta no anual da Irlanda e recusa GBP', async () => {
    const ie = countryConfig('ie');
    const ok = await resolve('pi_upgrade_ie_ok_3900', { plan: ie.plans.annual, locale: 'en-IE', messages: ie.t, country: 'ie' });
    assert.equal(ok.ok, true);
    assert.equal(ok.amountDue, 11100);
    assert.equal(ok.discountAmount, 3900);
    assert.match(ok.durationMessage, /€150/);
    const gbp = await resolve('pi_upgrade_gbp_ok_3900', { plan: ie.plans.annual, locale: 'en-IE', messages: ie.t });
    assert.equal(gbp.ok, false);
    assert.equal(gbp.code, 'currency');
  });

  it('desconta a consulta no anual do Reino Unido e recusa EUR', async () => {
    const uk = countryConfig('uk');
    const ok = await resolve('pi_upgrade_gbp_ok_3900', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(ok.ok, true);
    assert.equal(ok.amountDue, 11000);
    assert.equal(ok.discountAmount, 3900);
    assert.match(ok.durationMessage, /£149/);
    const eur = await resolve('pi_upgrade_ok_3900', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(eur.ok, false);
    assert.equal(eur.code, 'currency');
    const capped = await resolve('pi_upgrade_gbp_above', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(capped.ok, true);
    assert.equal(capped.amountDue, 0);
    assert.equal(capped.discountAmount, 14900);
  });

  it('aceita consultas UK de online booking com bookingIds e source=online_booking', async () => {
    const uk = countryConfig('uk');
    const gp45 = await resolve('pi_upgrade_gbp_online_4500', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(gp45.ok, true);
    assert.equal(gp45.creditAmount, 4500);
    assert.equal(gp45.discountAmount, 4500);
    assert.equal(gp45.amountDue, 10400);
    const gp49 = await resolve('pi_upgrade_gbp_online_4900', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(gp49.ok, true);
    assert.equal(gp49.creditAmount, 4900);
    assert.equal(gp49.amountDue, 10000);
    const sourceOnly = await resolve('pi_upgrade_gbp_online_source_only', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(sourceOnly.ok, true);
    assert.equal(sourceOnly.discountAmount, 4500);
  });

  it('recusa encomendas da loja, payment links Semble e faturas de subscrição Plus', async () => {
    const uk = countryConfig('uk');
    const shop = await resolve('pi_upgrade_shop_order', { plan: annual, locale: 'en-IE', messages: countryConfig('ie').t });
    assert.equal(shop.ok, false);
    assert.equal(shop.code, 'not_consultation');
    const ukShop = await resolve('pi_upgrade_gbp_shop_order', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(ukShop.ok, false);
    assert.equal(ukShop.code, 'not_consultation');
    const other = await resolve('pi_upgrade_not_consult');
    assert.equal(other.ok, false);
    assert.equal(other.code, 'not_consultation');
    const paymentLink = await resolve('pi_upgrade_payment_link', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(paymentLink.ok, false);
    assert.equal(paymentLink.code, 'not_consultation');
    const subscription = await resolve('pi_upgrade_subscription', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(subscription.ok, false);
    assert.equal(subscription.code, 'not_consultation');
    const renewal = await resolve('pi_upgrade_subscription_update', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t });
    assert.equal(renewal.ok, false);
    assert.equal(renewal.code, 'not_consultation');
  });

  it('aceita consultas incluídas a 0 € em PT, IE e UK', async () => {
    const ptUrgent = await resolve('pi_upgrade_pt_urgente');
    assert.equal(ptUrgent.ok, true);
    assert.equal(ptUrgent.discountAmount, 3900);
    const ptBaixa = await resolve('pi_upgrade_pt_baixa');
    assert.equal(ptBaixa.ok, true);
    const ie = countryConfig('ie');
    const ieGp = await resolve('pi_upgrade_ie_ok_3900', { plan: ie.plans.annual, locale: 'en-IE', messages: ie.t, country: 'ie' });
    assert.equal(ieGp.ok, true);
    const ieSick = await resolve('pi_upgrade_ie_sick_leave', { plan: ie.plans.annual, locale: 'en-IE', messages: ie.t, country: 'ie' });
    assert.equal(ieSick.ok, true);
    const uk = countryConfig('uk');
    const ukFollowUp = await resolve('pi_upgrade_gbp_online_4900', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t, country: 'uk' });
    assert.equal(ukFollowUp.ok, true);
    assert.equal(ukFollowUp.discountAmount, 4900);
    const ukSick = await resolve('pi_upgrade_gbp_sick_note', { plan: uk.plans.annual, locale: 'en-GB', messages: uk.t, country: 'uk' });
    assert.equal(ukSick.ok, true);
  });

  it('recusa especialidades fora do Plus e o checkout segue sem crédito', async () => {
    const ie = countryConfig('ie');
    const uk = countryConfig('uk');
    const rejected = [
      ['pi_upgrade_pt_weight_loss', annual, 'pt-PT', messages],
      ['pi_upgrade_pt_specialty', annual, 'pt-PT', messages],
      ['pi_upgrade_pt_psychology', annual, 'pt-PT', messages],
      ['pi_upgrade_pt_nutrition', annual, 'pt-PT', messages],
      ['pi_upgrade_pt_psychiatry', annual, 'pt-PT', messages],
      ['pi_upgrade_pt_pediatrics', annual, 'pt-PT', messages, 'pt'],
      ['pi_upgrade_pt_menopause', annual, 'pt-PT', messages, 'pt'],
      ['pi_upgrade_pt_missing_type', annual, 'pt-PT', messages, 'pt'],
      ['pi_upgrade_ie_adhd', ie.plans.annual, 'en-IE', ie.t, 'ie'],
      ['pi_upgrade_ie_dermatology', ie.plans.annual, 'en-IE', ie.t, 'ie'],
      ['pi_upgrade_ie_psychiatry', ie.plans.annual, 'en-IE', ie.t, 'ie'],
      ['pi_upgrade_ie_psychiatry_followup', ie.plans.annual, 'en-IE', ie.t, 'ie'],
      ['pi_upgrade_gbp_children', uk.plans.annual, 'en-GB', uk.t, 'uk'],
      ['pi_upgrade_gbp_children_triage', uk.plans.annual, 'en-GB', uk.t, 'uk'],
      ['pi_upgrade_gbp_dermatology', uk.plans.annual, 'en-GB', uk.t, 'uk'],
    ];
    for (const [pi, plan, locale, t, country] of rejected) {
      const result = await resolve(pi, { plan, locale, messages: t, country });
      assert.equal(result.ok, false, pi);
      assert.equal(result.code, 'not_eligible', pi);
      assert.match(result.error, /medicina geral|GP consultations included/);
    }
    const endo = await resolve('pi_upgrade_pt_specialty');
    assert.equal(endo.ok, false);
    const weight = await resolve('pi_upgrade_pt_weight_loss');
    assert.equal(weight.paidAmount, undefined);
    assert.equal((await resolve('pi_upgrade_pt_specialty')).code, 'not_eligible');
    assert.equal((await resolve('pi_upgrade_pt_pediatrics')).code, 'not_eligible');
    assert.equal((await resolve('pi_upgrade_pt_menopause')).code, 'not_eligible');
    assert.equal((await resolve('pi_upgrade_pt_weight_loss')).code, 'not_eligible');
  });
});

describe('reconhecimento de consulta', () => {
  it('aceita o metadata clássico e o online booking UK', () => {
    assert.equal(isConsultationPayment({
      metadata: { bookingId: 'bk_widget', bookingDate: '2026-12-20', paymentAmount: '49', patient: 'fixture' },
    }), true);
    assert.equal(isConsultationPayment({
      metadata: { source: 'online_booking', bookingIds: 'bk_uk_online_4500', domain: 'https://app.semble.io' },
    }), true);
    assert.equal(isConsultationPayment({ metadata: { source: 'online_booking' } }), true);
    assert.equal(isConsultationPayment({ metadata: { bookingIds: 'bk_only_plural' } }), true);
  });

  it('recusa loja, payment link, checkout Plus e PaymentIntent de fatura', () => {
    assert.equal(isConsultationPayment({
      metadata: { form_id: 'shop_form', form_name: 'Order from DrOnline' },
    }), false);
    assert.equal(isConsultationPayment({
      metadata: { source: 'payment_link', invoice_id: 'inv_semble' },
    }), false);
    assert.equal(isConsultationPayment({
      metadata: { source: 'checkout-plus', bookingId: 'should_not_count' },
    }), false);
    assert.equal(isConsultationPayment({
      invoice: 'in_plus_annual',
      metadata: { bookingId: 'bk_copied', source: 'online_booking', bookingIds: 'bk_copied' },
    }), false);
    assert.equal(isConsultationPayment({ metadata: { source: 'other' } }), false);
    assert.equal(isConsultationPayment({ metadata: {} }), false);
  });
});

describe('consultas Plus elegíveis para o crédito', () => {
  it('lê o tipo na description real Nome - Tipo - Data', () => {
    assert.equal(
      appointmentTypeFromDescription('Fixture Patient - Consulta Clínica Geral / Check Up (Adultos) - Sun Dec 20 2026 10:00:00 GMT+0000'),
      'Consulta Clínica Geral / Check Up (Adultos)',
    );
    assert.equal(
      appointmentTypeFromDescription('Fixture Patient - General GP Video Appointment  - Sun Dec 27 2026 16:00:00 GMT+0000'),
      'General GP Video Appointment',
    );
  });

  it('aceita cada tipo oficial e as variantes Stripe de PT, IE e UK', () => {
    for (const [country, market] of Object.entries(PLUS_UPGRADE_INCLUDED_TYPES)) {
      for (const name of [...market.types, ...market.aliases]) {
        assert.equal(
          isPlusIncludedConsultation({ description: bookingDescription(name) }, null, country),
          true,
          `${country}: ${name}`,
        );
        assert.equal(
          isPlusIncludedConsultation({ description: bookingDescription(name.toUpperCase()) }, null, country),
          true,
          `${country} upper: ${name}`,
        );
      }
    }
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('Consulta Clínica Geral / Check Up (Adultos)') }, null, 'pt'), true);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('  consulta clinica geral / check up (adultos)  ') }, null, 'pt'), true);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('Follow up GP appointment - 15 mins') }, null, 'uk'), true);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('Sick note video appointment') }, null, 'uk'), true);
    assert.equal(isPlusIncludedConsultation({ description: 'A - Acute Medicine Prescription Video Appointment- 10 mins - 2026-12-22T21:30:00.000Z' }, null, 'uk'), true);
    assert.equal(isPlusIncludedConsultation({ description: 'A - Self Referral Video Appointment - 10 minutes - 2026-12-17T14:10:00.000Z' }, null, 'uk'), true);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('General GP Video Appointment (loyalty discount)') }, null, 'uk'), true);
    assert.equal(isPlusIncludedConsultation({ description: 'Given - Ruzsits - Online Doctor Consultation (GP) - Sun Dec 20 2026 10:00:00 GMT+0000' }, null, 'ie'), true);
  });

  it('recusa especialidades, pediatria, tipos de outro país e descriptions sem tipo', () => {
    const rejected = [
      ['pt', 'Consulta Inicial de Perda de Peso'],
      ['pt', 'Endocrinologia'],
      ['pt', 'Consulta de Pediatria'],
      ['pt', 'Consulta da Menopausa'],
      ['pt', 'Consulta da Dor'],
      ['pt', 'Consulta da Pele'],
      ['pt', 'Consulta de Hipertensão'],
      ['pt', 'Consulta do Viajante'],
      ['pt', 'Psiquiatria'],
      ['pt', 'Psicologia Clínica Adultos'],
      ['pt', 'Online Doctor Consultation (GP)'],
      ['ie', 'Psychiatry Video Consultation - Follow Up'],
      ['ie', 'ADHD Assessment/Treatment for Adults – Consultation 3 of 3'],
      ['ie', 'Dermatology Video Consultation (GP)'],
      ['ie', 'Pediatric Video Consultation (GP)'],
      ['ie', 'Self Referral'],
      ['uk', "Children's Online Consultation"],
      ['uk', "Children's Online Triage Consultation"],
      ['uk', 'Dermatology GP Appointment'],
      ['uk', 'General GP Appointment (Patchs)'],
    ];
    for (const [country, name] of rejected) {
      assert.equal(isPlusIncludedConsultation({ description: bookingDescription(name) }, null, country), false, `${country}: ${name}`);
    }
    assert.equal(isPlusIncludedConsultation({ metadata: { bookingId: 'bk' } }, null, 'pt'), false);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('Consulta Clínica Geral / Check Up (Adultos)') }, null, 'ie'), false);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('Medical Letter') }, null, 'uk'), false);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription("General GP appointment (Way's Pharmacy)") }, null, 'uk'), false);
    assert.equal(isPlusIncludedConsultation({ description: bookingDescription('General GP Appointment (Totum)') }, null, 'uk'), false);
  });
});

describe('lookup por bookingId', () => {
  it('encontra o PaymentIntent da consulta', async () => {
    const stripe = createUpgradeFixtureStripe();
    const pi = await findPaymentIntentByBookingId(stripe, 'bk_ok_3900');
    assert.equal(pi.id, 'pi_upgrade_ok_3900');
  });

  it('encontra a consulta UK pelo bookingIds do online booking', async () => {
    const stripe = createUpgradeFixtureStripe();
    const pi = await findPaymentIntentByBookingId(stripe, 'bk_uk_online_4500');
    assert.equal(pi.id, 'pi_upgrade_gbp_online_4500');
    const followUp = await findPaymentIntentByBookingId(stripe, 'bk_uk_online_4900');
    assert.equal(followUp.id, 'pi_upgrade_gbp_online_4900');
  });
});

describe('subscrição com crédito da consulta', () => {
  it('cria invoice item negativo e não aceita montante do browser', async () => {
    const { store, stripe } = fixtures();
    const token = signUpgradeToken('pi_upgrade_ok_3900', secret);
    const created = await createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      name: 'Ana Silva',
      attribution: { utm_source: 'phonecall' },
      termsAcceptedAt: '2026-12-22T00:00:00.000Z',
      promoEnabled: true,
      paymentMethods: pt.paymentMethods,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      upgradeToken: token,
      upgradeEnabled: true,
      upgradeSecret: secret,
      upgradeStore: store,
      upgradeStripe: stripe,
    });
    assert.equal(created.clientSecret.startsWith('pi_upgrade_secret_'), true);
    assert.equal(stripe._fixture.invoiceItems[0].amount, -3900);
    assert.equal(stripe._fixture.invoiceItems[0].currency, 'eur');
    const reserved = await store.get('pi_upgrade_ok_3900');
    assert.equal(reserved.status, 'reserved');
  });

  it('não aplica o crédito de uma consulta de especialidade', async () => {
    const { store, stripe } = fixtures();
    await assert.rejects(() => createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      paymentMethods: pt.paymentMethods,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      upgradeToken: signUpgradeToken('pi_upgrade_pt_weight_loss', secret),
      upgradeEnabled: true,
      upgradeSecret: secret,
      upgradeStore: store,
      upgradeStripe: stripe,
    }), /medicina geral/);
    assert.equal(stripe._fixture.invoiceItems.length, 0);
  });

  it('não acumula crédito com código promocional', async () => {
    const { store, stripe } = fixtures();
    await assert.rejects(() => createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      promoCode: 'PLUS20',
      promoEnabled: true,
      paymentMethods: pt.paymentMethods,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      upgradeToken: signUpgradeToken('pi_upgrade_ok_3900', secret),
      upgradeEnabled: true,
      upgradeSecret: secret,
      upgradeStore: store,
      upgradeStripe: stripe,
    }), /não pode ser combinado/);
  });

  it('na segunda utilização o mesmo PaymentIntent é recusado depois de redeemed', async () => {
    const { store, stripe } = fixtures();
    await store.set('pi_upgrade_ok_3900', { status: 'redeemed' });
    await assert.rejects(() => createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      paymentMethods: pt.paymentMethods,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      upgradeToken: signUpgradeToken('pi_upgrade_ok_3900', secret),
      upgradeEnabled: true,
      upgradeSecret: secret,
      upgradeStore: store,
      upgradeStripe: stripe,
    }), /já foi utilizado/);
  });
});

describe('CLI de links', () => {
  function run(args, env = {}) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, ['scripts/generate-upgrade-link.js', ...args], {
        cwd: root,
        env: { ...process.env, UPGRADE_TOKEN_SECRET: secret, STRIPE_SECRET_KEY: 'sk_test_dummy', UPGRADE_FIXTURES: '1', ...env },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (b) => { stdout += b; });
      child.stderr.on('data', (b) => { stderr += b; });
      child.on('exit', (code) => resolve({ code, stdout, stderr }));
    });
  }

  it('gera um URL a partir do PaymentIntent, com utm_source=phonecall', async () => {
    const { code, stdout, stderr } = await run(['--pi', 'pi_upgrade_ok_3900', '--fixtures']);
    assert.equal(code, 0, stderr);
    assert.match(stdout.trim(), /^https:\/\/plus\.dronline\.pt\/checkout\?plan=annual&utm_source=phonecall&upgrade=v1\./);
    assert.equal(stdout.includes(secret), false);
  });

  it('gera um URL a partir do bookingId', async () => {
    const { code, stdout, stderr } = await run(['--booking-id', 'bk_ok_3900', '--fixtures', '--json']);
    assert.equal(code, 0, stderr);
    const row = JSON.parse(stdout);
    assert.equal(row.pi, 'pi_upgrade_ok_3900');
    assert.match(row.url, /upgrade=v1\./);
  });

  it('recusa gerar link para uma consulta fora do Plus', async () => {
    const { code, stderr } = await run(['--pi', 'pi_upgrade_pt_weight_loss', '--fixtures']);
    assert.equal(code, 1);
    assert.match(stderr, /incluída a 0 €/);
  });

  it('gera um URL UK a partir do bookingIds do online booking', async () => {
    const { code, stdout, stderr } = await run(
      ['--booking-id', 'bk_uk_online_4500', '--fixtures', '--json'],
      { COUNTRY: 'uk', PUBLIC_BASE_URL: '' },
    );
    assert.equal(code, 0, stderr);
    const row = JSON.parse(stdout);
    assert.equal(row.pi, 'pi_upgrade_gbp_online_4500');
    assert.match(row.url, /^https:\/\/plus\.dronline\.uk\/checkout\?plan=annual&utm_source=phonecall&upgrade=v1\./);
  });

  it('usa o checkout da Irlanda e do Reino Unido quando COUNTRY o indica', async () => {
    const ie = await run(['--pi', 'pi_upgrade_ie_ok_3900', '--fixtures'], { COUNTRY: 'ie', PUBLIC_BASE_URL: '' });
    assert.equal(ie.code, 0, ie.stderr);
    assert.match(ie.stdout.trim(), /^https:\/\/plus\.dronline\.ie\/checkout\?plan=annual&utm_source=phonecall&upgrade=v1\./);
    const uk = await run(['--pi', 'pi_upgrade_gbp_ok_3900', '--fixtures'], { COUNTRY: 'uk', PUBLIC_BASE_URL: '' });
    assert.equal(uk.code, 0, uk.stderr);
    assert.match(uk.stdout.trim(), /^https:\/\/plus\.dronline\.uk\/checkout\?plan=annual&utm_source=phonecall&upgrade=v1\./);
  });
});

describe('uso único do crédito', () => {
  const PI = 'pi_upgrade_ok_3900';
  function setup() {
    const { store, stripe } = fixtures();
    const subscribe = (email, overrides = {}) => createCheckoutSubscription({
      stripe, plan: annual, priceId: 'price_x', email, name: 'x', attribution: {},
      paymentMethods: ['card'], country: 'pt', locale: 'pt-PT', messages,
      upgradeToken: signUpgradeToken(PI, secret), upgradeEnabled: true, upgradeSecret: secret,
      upgradeStore: store, upgradeStripe: stripe, ...overrides,
    });
    return { store, stripe, subscribe, subs: stripe._fixture.subscriptions };
  }

  it('recusa um segundo crédito se a subscrição anterior já foi paga e o webhook ainda não chegou', async () => {
    const { stripe, subscribe, subs } = setup();
    const first = await subscribe('a@x.pt');
    Object.assign(subs.get(first.subscriptionId), { status: 'active', latest_invoice: { status: 'paid' } });
    await assert.rejects(subscribe('b@x.pt'), { code: 'redeemed', statusCode: 400 });
    assert.equal(subs.size, 1);
    assert.equal(stripe._fixture.invoiceItems.length, 1);
    assert.equal(subs.get(first.subscriptionId).status, 'active');
  });

  it('também recusa se o ficheiro local se perder (usa o metadata do PaymentIntent)', async () => {
    const { subscribe, subs } = setup();
    const first = await subscribe('a@x.pt');
    subs.get(first.subscriptionId).status = 'active';
    await assert.rejects(
      subscribe('b@x.pt', { upgradeStore: createRedemptionStore({ memoryOnly: true }) }),
      { code: 'redeemed' },
    );
  });

  it('em pedidos simultâneos só uma subscrição fica por pagar', async () => {
    const { stripe, subscribe, subs } = setup();
    const create = stripe.subscriptions.create;
    stripe.subscriptions.create = async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return create(payload);
    };
    await Promise.all([subscribe('a@x.pt'), subscribe('b@x.pt')]);
    assert.deepEqual([...subs.values()].map((s) => s.status).sort(), ['canceled', 'incomplete']);
  });

  it('se o pagamento anterior não foi feito, cancela-o e deixa tentar outra vez', async () => {
    const { subscribe, subs } = setup();
    const first = await subscribe('a@x.pt');
    const second = await subscribe('b@x.pt');
    assert.equal(subs.get(first.subscriptionId).status, 'canceled');
    assert.equal(subs.get(second.subscriptionId).status, 'incomplete');
  });

  it('se não conseguir confirmar a subscrição anterior, não dá o crédito', async () => {
    const { stripe, subscribe, subs } = setup();
    await subscribe('a@x.pt');
    stripe.subscriptions.retrieve = async () => { throw new Error('timeout'); };
    await assert.rejects(subscribe('b@x.pt'), { code: 'upgrade_unavailable' });
    assert.equal(subs.size, 1);
  });
});
