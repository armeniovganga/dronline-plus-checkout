import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countryConfig } from '../countries.js';
import {
  createFixtureStripe, durationCopy, promoCodeFromQuery, publicPromotion, resolvePromotionCode,
  sanitizePromoCode, shouldReusePending, subscriptionDiscounts, PROMO_URL_PARAM, PROMO_URL_PARAMS,
} from '../promo.js';
import { createCheckoutSubscription, subscriptionCheckoutResult } from '../subscription.js';

const pt = countryConfig('pt');
const annual = pt.plans.annual;
const monthly = pt.plans.monthly;
const messages = pt.t;

function resolve(code, plan = annual, extra = {}) {
  return resolvePromotionCode(createFixtureStripe(extra.stripeOpts), {
    code,
    plan,
    priceId: plan.id === 'monthly' ? 'price_pt_monthly_dummy' : 'price_annual_dummy',
    email: extra.email,
    locale: 'pt-PT',
    messages,
  });
}

describe('sanitização do código', () => {
  it('corta espaços e limita o comprimento', () => {
    assert.equal(sanitizePromoCode('  plus20  '), 'plus20');
    assert.equal(sanitizePromoCode('A'.repeat(80)).length, 64);
    assert.equal(sanitizePromoCode(null), '');
  });
});

describe('código promocional no URL', () => {
  it('usa promo como parâmetro principal e aceita os aliases', () => {
    assert.equal(PROMO_URL_PARAM, 'promo');
    assert.deepEqual(PROMO_URL_PARAMS, ['promo', 'prefilled_promo_code', 'coupon']);
    assert.equal(promoCodeFromQuery('plan=annual&utm_source=phonecall&promo=UPGRADEPLUS39'), 'UPGRADEPLUS39');
    assert.equal(promoCodeFromQuery('?prefilled_promo_code=PLUS20'), 'PLUS20');
    assert.equal(promoCodeFromQuery('coupon=EURO2'), 'EURO2');
    assert.equal(promoCodeFromQuery('promo=UPGRADEPLUS39&coupon=PLUS20&prefilled_promo_code=EURO2'), 'UPGRADEPLUS39');
    assert.equal(promoCodeFromQuery('utm_source=phonecall'), '');
    assert.equal(promoCodeFromQuery('promo=%20PLUS20%20'), 'PLUS20');
    assert.equal(promoCodeFromQuery(new URLSearchParams('plan=annual&promo=FIRST')), 'FIRST');
  });
});

describe('validação de promotion codes', () => {
  it('aceita percent_off no anual', async () => {
    const result = await resolve('PLUS20');
    assert.equal(result.ok, true);
    assert.equal(result.discountAmount, 1176);
    assert.equal(result.amountDue, 4704);
    assert.equal(result.duration, 'once');
    assert.match(result.durationMessage, /primeiro pagamento/);
    const pub = publicPromotion(result);
    assert.equal(pub.id, undefined);
    assert.deepEqual(subscriptionDiscounts(result), [{ promotion_code: 'promo_fixture_plus20' }]);
  });

  it('aceita amount_off em EUR no anual da Irlanda', async () => {
    const ie = countryConfig('ie');
    const result = await resolvePromotionCode(createFixtureStripe(), {
      code: 'EURO2',
      plan: ie.plans.annual,
      priceId: 'price_ie_annual_dummy',
      locale: 'en-IE',
      messages: ie.t,
    });
    assert.equal(result.ok, true);
    assert.equal(result.amountOff, 200);
    assert.equal(result.discountAmount, 200);
    assert.equal(result.amountDue, 14800);
    assert.equal(result.originalAmount, 15000);
    assert.match(result.durationMessage, /renewals/);
  });

  it('aceita percent_off e amount_off em GBP no anual do Reino Unido', async () => {
    const uk = countryConfig('uk');
    const pct = await resolvePromotionCode(createFixtureStripe(), {
      code: 'PLUS20',
      plan: uk.plans.annual,
      priceId: 'price_uk_annual_dummy',
      locale: 'en-GB',
      messages: uk.t,
    });
    assert.equal(pct.ok, true);
    assert.equal(pct.discountAmount, 2980);
    assert.equal(pct.amountDue, 11920);
    assert.match(pct.durationMessage, /first payment only/);
    assert.match(pct.durationMessage, /£149/);

    const gbp = await resolvePromotionCode(createFixtureStripe(), {
      code: 'GBPONLY',
      plan: uk.plans.annual,
      priceId: 'price_uk_annual_dummy',
      locale: 'en-GB',
      messages: uk.t,
    });
    assert.equal(gbp.ok, true);
    assert.equal(gbp.amountOff, 500);
    assert.equal(gbp.amountDue, 14400);

    const eur = await resolvePromotionCode(createFixtureStripe(), {
      code: 'EURO2',
      plan: uk.plans.annual,
      priceId: 'price_uk_annual_dummy',
      locale: 'en-GB',
      messages: uk.t,
    });
    assert.equal(eur.ok, false);
    assert.equal(eur.code, 'currency');
  });

  it('aceita amount_off em EUR no mensal', async () => {
    const result = await resolve('EURO2', monthly);
    assert.equal(result.ok, true);
    assert.equal(result.amountOff, 200);
    assert.equal(result.amountDue, 290);
    assert.equal(result.duration, 'forever');
  });

  it('recusa inválido, inativo e expirado', async () => {
    assert.equal((await resolve('NOPE')).ok, false);
    assert.equal((await resolve('INACTIVE')).code, 'inactive');
    assert.equal((await resolve('EXPIRED')).code, 'expired');
  });

  it('recusa amount_off noutra moeda e produto não elegível', async () => {
    assert.equal((await resolve('GBPONLY')).code, 'currency');
    assert.equal((await resolve('ANNUALONLY', monthly)).code, 'product');
    assert.equal((await resolve('ANNUALONLY', annual)).ok, true);
  });

  it('recusa abaixo do mínimo de encomenda', async () => {
    assert.equal((await resolve('MIN50', monthly)).code, 'minimum_amount');
    assert.equal((await resolve('MIN50', annual)).ok, true);
  });

  it('trata first_time_transaction com e sem email', async () => {
    const pending = await resolve('FIRST');
    assert.equal(pending.ok, true);
    assert.equal(pending.firstTimePending, true);
    const fresh = await resolve('FIRST', annual, { email: 'novo@exemplo.pt' });
    assert.equal(fresh.ok, true);
    assert.equal(fresh.firstTimeChecked, true);
    const used = await resolve('FIRST', annual, {
      email: 'usado@exemplo.pt',
      stripeOpts: { historyEmails: ['usado@exemplo.pt'] },
    });
    assert.equal(used.ok, false);
    assert.equal(used.code, 'first_time');
  });
});

describe('textos de duração', () => {
  it('distingue once, repeating e forever e indica o preço de renovação', () => {
    const once = durationCopy({ duration: 'once', plan: annual, locale: 'pt-PT' });
    const repeating = durationCopy({ duration: 'repeating', durationInMonths: 3, plan: monthly, locale: 'pt-PT' });
    const forever = durationCopy({ duration: 'forever', plan: annual, locale: 'pt-PT' });
    assert.match(once, /primeiro pagamento/);
    assert.match(once, /58,80/);
    assert.match(repeating, /3 meses/);
    assert.match(repeating, /4,90/);
    assert.match(forever, /renovações/);
    assert.doesNotMatch(forever, /primeiro pagamento/);
  });

  it('usa inglês e o preço anual da Irlanda e do Reino Unido', () => {
    const ieOnce = durationCopy({ duration: 'once', plan: countryConfig('ie').plans.annual, locale: 'en-IE' });
    assert.match(ieOnce, /first payment only/);
    assert.match(ieOnce, /€150/);
    const ukOnce = durationCopy({ duration: 'once', plan: countryConfig('uk').plans.annual, locale: 'en-GB' });
    assert.match(ukOnce, /first payment only/);
    assert.match(ukOnce, /£149/);
  });
});

describe('subscrição pendente', () => {
  it('não reutiliza se o email ou o código mudarem', () => {
    const pending = { email: 'a@b.pt', promoCode: 'PLUS20' };
    assert.equal(shouldReusePending(pending, 'a@b.pt', 'PLUS20'), true);
    assert.equal(shouldReusePending(pending, 'a@b.pt', ''), false);
    assert.equal(shouldReusePending(pending, 'a@b.pt', 'EURO2'), false);
    assert.equal(shouldReusePending(pending, 'outro@b.pt', 'PLUS20'), false);
  });
});

describe('resultado da subscrição e 100% off', () => {
  it('usa o client secret de pagamento quando existe', () => {
    const result = subscriptionCheckoutResult({
      id: 'sub_pay',
      status: 'incomplete',
      latest_invoice: { confirmation_secret: { client_secret: 'pi_secret' }, amount_due: 4704, status: 'open' },
    });
    assert.equal(result.mode, 'payment');
    assert.equal(result.clientSecret, 'pi_secret');
    assert.equal(result.complete, false);
  });

  it('usa setup intent quando não há pagamento hoje', () => {
    const result = subscriptionCheckoutResult({
      id: 'sub_setup',
      status: 'incomplete',
      latest_invoice: { confirmation_secret: null, amount_due: 0, status: 'paid' },
      pending_setup_intent: { client_secret: 'seti_secret' },
    });
    assert.equal(result.mode, 'setup');
    assert.equal(result.clientSecret, 'seti_secret');
  });

  it('marca complete quando a fatura a 0 já activou a subscrição', () => {
    const result = subscriptionCheckoutResult({
      id: 'sub_free',
      status: 'active',
      latest_invoice: { confirmation_secret: null, amount_due: 0, amount_paid: 0, status: 'paid' },
      pending_setup_intent: null,
    });
    assert.equal(result.complete, true);
    assert.equal(result.clientSecret, null);
    assert.equal(result.mode, 'none');
  });
});

describe('revalidação no servidor ao criar a subscrição', () => {
  it('resolve o código outra vez e envia discounts: [{ promotion_code }]', async () => {
    const calls = [];
    const fixtures = createFixtureStripe();
    const stripe = {
      customers: {
        async create(payload) { calls.push(['customer', payload]); return { id: 'cus_1' }; },
      },
      subscriptions: {
        async create(payload) {
          calls.push(['subscription', payload]);
          return {
            id: 'sub_1',
            status: 'incomplete',
            latest_invoice: { confirmation_secret: { client_secret: 'pi_abc' }, amount_due: 4704, status: 'open' },
          };
        },
      },
    };
    const created = await createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      name: 'Ana Silva',
      attribution: {},
      termsAcceptedAt: '2026-12-22T00:00:00.000Z',
      promoCode: 'PLUS20',
      promoEnabled: true,
      paymentMethods: pt.paymentMethods,
      automaticTax: false,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      fixturesStripe: fixtures,
    });
    assert.equal(created.clientSecret, 'pi_abc');
    const subCall = calls.find((c) => c[0] === 'subscription')[1];
    assert.deepEqual(subCall.discounts, [{ promotion_code: 'promo_fixture_plus20' }]);
    assert.equal(subCall.metadata.promo_code, 'PLUS20');
    assert.equal(subCall.coupon, undefined);
    assert.equal(subCall.promotion_code, undefined);
  });

  it('recusa um código que deixou de ser válido e ignora montantes do cliente', async () => {
    const stripe = {
      customers: { async create() { throw new Error('não deve criar customer'); } },
      subscriptions: { async create() { throw new Error('não deve criar subscription'); } },
    };
    await assert.rejects(() => createCheckoutSubscription({
      stripe,
      plan: annual,
      priceId: 'price_annual_dummy',
      email: 'ana@exemplo.pt',
      promoCode: 'EXPIRED',
      promoEnabled: true,
      paymentMethods: pt.paymentMethods,
      country: 'pt',
      locale: 'pt-PT',
      messages,
      fixturesStripe: createFixtureStripe(),
    }), /não é válido/);
  });

  it('não aplica código quando a flag do país está desligada', async () => {
    const calls = [];
    const stripe = {
      customers: { async create() { return { id: 'cus_uk' }; } },
      subscriptions: {
        async create(payload) {
          calls.push(payload);
          return {
            id: 'sub_uk',
            status: 'incomplete',
            latest_invoice: { confirmation_secret: { client_secret: 'pi_uk' }, amount_due: 14900, status: 'open' },
          };
        },
      },
    };
    await createCheckoutSubscription({
      stripe,
      plan: countryConfig('uk').plans.annual,
      priceId: 'price_uk',
      email: 'a@b.uk',
      promoCode: 'PLUS20',
      promoEnabled: false,
      paymentMethods: ['card', 'link'],
      country: 'uk',
      locale: 'en-GB',
      messages: countryConfig('uk').t,
    });
    assert.equal(calls[0].discounts, undefined);
  });
});
