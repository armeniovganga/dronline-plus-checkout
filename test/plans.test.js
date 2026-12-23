import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { countryConfig } from '../countries.js';
import { annualPriceFromEnv, monthlyPriceFromEnv, offeredPlans, planAllowsPromoCodes, planAllowsUpgradeCredit, planIsOffered } from '../plans.js';

const uk = countryConfig('uk');
const ie = countryConfig('ie');
const pt = countryConfig('pt');

const checkoutJs = readFileSync(new URL('../public/js/checkout.js', import.meta.url), 'utf8');
const trackingJs = readFileSync(new URL('../public/js/tracking.js', import.meta.url), 'utf8');
const successJs = readFileSync(new URL('../public/js/success.js', import.meta.url), 'utf8');

function ecommerce(plan) {
  return {
    currency: plan.currency.toUpperCase(),
    value: plan.amount / 100,
    item_id: 'plus_' + plan.id,
  };
}

describe('planos UK', () => {
  it('mantém anual e mensal, métodos e textos', () => {
    assert.equal(uk.plans.annual.amount, 14900);
    assert.equal(uk.plans.annual.currency, 'gbp');
    assert.equal(uk.plans.annual.interval, 'year');
    assert.equal(uk.plans.annual.description, '12 months of access + 2 extra free months. Renews automatically at £149 a year.');
    assert.equal(uk.plans.monthly.amount, 1499);
    assert.equal(uk.plans.monthly.currency, 'gbp');
    assert.equal(uk.plans.monthly.interval, 'month');
    assert.equal(uk.plans.monthly.requiresPriceEnv, undefined);
    assert.deepEqual(uk.paymentMethods, ['card', 'link']);
    assert.equal(uk.requireTermsCheckbox, false);
    assert.equal(planAllowsPromoCodes(uk.plans.annual), true);
    assert.equal(planAllowsPromoCodes(uk.plans.monthly), false);
    assert.equal(planAllowsPromoCodes(ie.plans.annual), true);
    assert.equal(planAllowsPromoCodes(ie.plans.monthly), false);
    assert.equal(uk.plans.annual.upgradeCreditEnabled, true);
    assert.equal(uk.plans.monthly.upgradeCreditEnabled, undefined);
    assert.equal(planAllowsUpgradeCredit(uk.plans.annual, { UPGRADE_TOKEN_SECRET: 'x' }), true);
    assert.equal(planAllowsUpgradeCredit(uk.plans.monthly, { UPGRADE_TOKEN_SECRET: 'x' }), false);
    assert.equal(uk.t.promo_label, 'Promotion code');
    assert.equal(uk.t.promo_apply, 'Apply');
    assert.equal(uk.t.promo_remove, 'Remove');
  });

  it('oferece o mensal mesmo sem STRIPE_PRICE_MONTHLY', () => {
    const offered = offeredPlans(uk.plans, {});
    assert.deepEqual(Object.keys(offered), ['annual', 'monthly']);
  });
});

describe('plano mensal da Irlanda', () => {
  it('é €15/mês em EUR, sem alterar o anual de €150', () => {
    assert.equal(ie.plans.annual.amount, 15000);
    assert.equal(ie.plans.annual.currency, 'eur');
    assert.equal(ie.plans.annual.interval, 'year');
    assert.equal(ie.plans.annual.description, '12 months of cover + 2 extra free months. Renews automatically at €150 a year.');
    assert.equal(ie.plans.monthly.amount, 1500);
    assert.equal(ie.plans.monthly.currency, 'eur');
    assert.equal(ie.plans.monthly.interval, 'month');
    assert.equal(ie.plans.monthly.intervalLabel, 'month');
    assert.equal(ie.plans.monthly.requiresPriceEnv, true);
    assert.match(ie.plans.monthly.name, /monthly/i);
    assert.match(ie.plans.monthly.description, /€15/);
    assert.match(ie.plans.monthly.description, /billed every month/i);
    assert.match(ie.plans.monthly.billingNote, /Monthly billing/);
    assert.match(ie.plans.monthly.billingNote, /annual plan/);
    assert.match(ie.plans.monthly.billingNote, /€150 a year, paid once/);
    assert.deepEqual(ie.paymentMethods, ['card', 'link', 'klarna']);
    assert.equal(ie.requireTermsCheckbox, false);
    assert.equal(ie.t.perk_1, 'Unlimited appointments with your GP (subject to availability and fair use)');
    assert.equal(planAllowsPromoCodes(ie.plans.annual), true);
    assert.equal(planAllowsPromoCodes(ie.plans.monthly), false);
    assert.equal(ie.plans.annual.upgradeCreditEnabled, true);
    assert.equal(ie.plans.monthly.upgradeCreditEnabled, undefined);
    assert.equal(planAllowsUpgradeCredit(ie.plans.annual, { UPGRADE_TOKEN_SECRET: 'x' }), true);
    assert.equal(planAllowsUpgradeCredit(ie.plans.monthly, { UPGRADE_TOKEN_SECRET: 'x' }), false);
    assert.equal(ie.t.promo_label, 'Promotion code');
    assert.equal(ie.t.upgrade_credit, 'Consultation credit');
    assert.equal(ie.t.promo_apply, 'Apply');
    assert.equal(ie.t.promo_remove, 'Remove');
  });

  it('dataLayer: valor 15, moeda EUR, item plus_monthly', () => {
    assert.deepEqual(ecommerce(ie.plans.monthly), { currency: 'EUR', value: 15, item_id: 'plus_monthly' });
  });

  it('só é oferecido com o price id no env', () => {
    assert.equal(planIsOffered(ie.plans.monthly, {}), false);
    assert.equal(planIsOffered(ie.plans.annual, {}), true);
    assert.deepEqual(Object.keys(offeredPlans(ie.plans, {})), ['annual']);
    assert.deepEqual(Object.keys(offeredPlans(ie.plans, { STRIPE_PRICE_MONTHLY: 'price_ie_monthly' })), ['annual', 'monthly']);
    assert.deepEqual(Object.keys(offeredPlans(ie.plans, { STRIPE_PRICE_MENSAL: 'price_ie_legacy' })), ['annual', 'monthly']);
  });
});

describe('plano mensal de Portugal', () => {
  it('é 4,90 €/mês em EUR, sem alterar o anual de 58,80 €', () => {
    assert.equal(pt.plans.annual.amount, 5880);
    assert.equal(pt.plans.annual.currency, 'eur');
    assert.equal(pt.plans.annual.interval, 'year');
    assert.equal(pt.plans.annual.intervalLabel, 'ano');
    assert.equal(pt.plans.annual.description, '12 meses de acesso + 2 meses extra de oferta. Renova automaticamente a 58,80 € por ano.');
    assert.equal(pt.plans.monthly.amount, 490);
    assert.equal(pt.plans.monthly.currency, 'eur');
    assert.equal(pt.plans.monthly.interval, 'month');
    assert.equal(pt.plans.monthly.intervalLabel, 'mês');
    assert.equal(pt.plans.monthly.requiresPriceEnv, true);
    assert.match(pt.plans.monthly.name, /plano mensal/);
    assert.match(pt.plans.monthly.description, /cobrança mensal/i);
    assert.match(pt.plans.monthly.description, /4,90 € por mês/);
    assert.match(pt.plans.monthly.billingNote, /Cobrança mensal/);
    assert.match(pt.plans.monthly.billingNote, /Não é o plano anual/);
    assert.match(pt.plans.monthly.billingNote, /58,80 € por ano, pagos de uma vez/);
    assert.doesNotMatch(pt.plans.monthly.description, /equivalente/i);
    assert.doesNotMatch(pt.plans.annual.description, /4,90/);
    assert.deepEqual(pt.paymentMethods, ['card', 'link', 'klarna', 'paypal']);
    assert.equal(pt.requireTermsCheckbox, true);
    assert.equal(planAllowsPromoCodes(pt.plans.annual), true);
    assert.equal(planAllowsPromoCodes(pt.plans.monthly), false);
    assert.equal(pt.plans.annual.upgradeCreditEnabled, true);
    assert.equal(pt.plans.monthly.upgradeCreditEnabled, undefined);
    assert.equal(planAllowsUpgradeCredit(pt.plans.annual, {}), false);
    assert.equal(planAllowsUpgradeCredit(pt.plans.annual, { UPGRADE_TOKEN_SECRET: 'x' }), true);
    assert.equal(planAllowsUpgradeCredit(uk.plans.annual, { UPGRADE_TOKEN_SECRET: 'x' }), true);
    assert.equal(planAllowsUpgradeCredit(ie.plans.annual, { UPGRADE_TOKEN_SECRET: 'x' }), true);
    assert.equal(pt.t.promo_label, 'Código promocional');
    assert.equal(pt.t.promo_apply, 'Aplicar');
    assert.equal(pt.t.promo_remove, 'Remover');
    assert.equal(pt.t.terms_checkbox, 'Li e aceito os Termos e Condições do Dr.Online Plus e a Política de Privacidade, e peço que o serviço comece de imediato.');
  });

  it('dataLayer: valor 4.9, moeda EUR, item plus_monthly', () => {
    assert.deepEqual(ecommerce(pt.plans.monthly), { currency: 'EUR', value: 4.9, item_id: 'plus_monthly' });
  });

  it('só é oferecido com o price id no env', () => {
    assert.deepEqual(Object.keys(offeredPlans(pt.plans, {})), ['annual']);
    assert.deepEqual(Object.keys(offeredPlans(pt.plans, { STRIPE_PRICE_MONTHLY: 'price_pt_monthly' })), ['annual', 'monthly']);
  });
});

describe('env dos price ids', () => {
  it('prefere o nome atual e ainda aceita o antigo', () => {
    assert.equal(monthlyPriceFromEnv({ STRIPE_PRICE_MONTHLY: 'price_new', STRIPE_PRICE_MENSAL: 'price_old' }), 'price_new');
    assert.equal(monthlyPriceFromEnv({ STRIPE_PRICE_MENSAL: 'price_old' }), 'price_old');
    assert.equal(monthlyPriceFromEnv({}), '');
    assert.equal(annualPriceFromEnv({ STRIPE_PRICE_ANUAL: 'price_old_annual' }), 'price_old_annual');
    assert.equal(annualPriceFromEnv({ STRIPE_PRICE_ANNUAL: 'price_annual', STRIPE_PRICE_ANUAL: 'price_old' }), 'price_annual');
  });
});

describe('contrato do dataLayer no browser', () => {
  it('mantém os nomes dos eventos e o item_id plus_<plano>', () => {
    assert.match(trackingJs, /item_id:\s*'plus_'\s*\+\s*plan\.id/);
    assert.match(trackingJs, /price:\s*plan\.amount\s*\/\s*100/);
    assert.match(checkoutJs, /currency:\s*plan\.currency\.toUpperCase\(\)/);
    assert.match(checkoutJs, /value:\s*plan\.amount\s*\/\s*100/);
    assert.match(checkoutJs, /pushEcommerce\('begin_checkout'/);
    assert.match(checkoutJs, /pushEcommerce\('add_payment_info'/);
    assert.match(successJs, /pushEcommerce\('purchase'/);
    assert.match(checkoutJs, /plan\.billingNote/);
    assert.match(checkoutJs, /ecommerce\.coupon = appliedPromo\.code/);
    assert.match(checkoutJs, /value: amountDue \/ 100/);
    assert.match(checkoutJs, /pending\.email === email && \(pending\.promoCode \|\| ''\) === promoCode && \(pending\.upgradeToken \|\| ''\) === upgradeToken/);
    assert.match(checkoutJs, /elements\.update\(/);
    assert.match(checkoutJs, /sub\.complete \|\| !sub\.clientSecret/);
    assert.match(checkoutJs, /stripe\.confirmSetup/);
    assert.match(checkoutJs, /plan\.promoCodesEnabled/);
    assert.match(checkoutJs, /plan\.upgradeCreditEnabled/);
    assert.match(checkoutJs, /DRO\.upgradeToken/);
    // O token sai do URL antes de o GTM carregar.
    assert.ok(trackingJs.indexOf("searchParams.delete('upgrade')") > -1);
    assert.ok(trackingJs.indexOf("searchParams.delete('upgrade')") < trackingJs.indexOf('googletagmanager.com'));
    assert.match(checkoutJs, /api\/upgrade-credit/);
    assert.match(checkoutJs, /upgradeToken: appliedUpgrade \? urlUpgradeToken : undefined/);
    assert.match(checkoutJs, /promoCode: promoEnabled && !appliedUpgrade \? promoCode : undefined/);
  });

  it('pré-preenche e aplica o código promocional vindo do URL', () => {
    assert.match(checkoutJs, /PROMO_URL_PARAMS = \['promo', 'prefilled_promo_code', 'coupon'\]/);
    assert.match(checkoutJs, /urlPromoCode = promoEnabled \? promoCodeFromUrl\(params\) : ''/);
    assert.match(checkoutJs, /\$\('#promo-code'\)\.value = urlPromoCode/);
    assert.match(checkoutJs, /applyPromo\(\)\.finally\(finishBoot\)/);
    assert.match(checkoutJs, /promoBootPending/);
    assert.match(checkoutJs, /promoBootPending \|\| promoBusy/);
    assert.match(checkoutJs, /DRO\.attributionQuery\(\)\.forEach/);
    assert.match(checkoutJs, /attribution: DRO\.getAttribution\(\)/);
    assert.match(trackingJs, /'utm_source'/);
  });
});
