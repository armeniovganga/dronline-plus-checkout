// Validação de códigos promocionais Stripe (Promotion Codes) por país.
// O cliente só envia o código escrito; o servidor resolve o Promotion Code e o cupão.
// SDK stripe 23.3.0 / API 2026-11-18.endive: o cupão vem em promotion.coupon
// (já não no campo de topo `coupon`). Na criação da subscrição usa-se
// discounts: [{ promotion_code }].

export const PROMO_CODE_MAX_LENGTH = 64;

// Parâmetro principal nos links (Google Sheet, chamadas, etc.).
// Os aliases cobrem a convenção do Stripe Checkout e links antigos com "coupon".
export const PROMO_URL_PARAM = 'promo';
export const PROMO_URL_PARAMS = ['promo', 'prefilled_promo_code', 'coupon'];

// Mínimos de cobrança Stripe (unidade menor). Subscrições aceitam 0 com cupão;
// qualquer valor positivo abaixo do mínimo é recusado.
export const MIN_CHARGE_AMOUNT = { eur: 50, gbp: 30, usd: 50 };

const CODE_RE = /^[A-Za-z0-9_-]+$/;

export function sanitizePromoCode(input) {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, PROMO_CODE_MAX_LENGTH);
}

// Lê o código promocional do URL. `promo` ganha a `prefilled_promo_code` e a `coupon`.
export function promoCodeFromQuery(input) {
  const params = input instanceof URLSearchParams
    ? input
    : new URLSearchParams(typeof input === 'string' ? input.replace(/^\?/, '') : '');
  for (const key of PROMO_URL_PARAMS) {
    const code = sanitizePromoCode(params.get(key) || '');
    if (code) return code;
  }
  return '';
}

export function minChargeAmount(currency) {
  return MIN_CHARGE_AMOUNT[String(currency || '').toLowerCase()] ?? 50;
}

export function shouldReusePending(pending, email, promoCode) {
  if (!pending) return false;
  const nextPromo = sanitizePromoCode(promoCode || '');
  return pending.email === email && (pending.promoCode || '') === nextPromo;
}

function couponFromPromo(promo) {
  const coupon = promo?.promotion?.coupon ?? promo?.coupon ?? null;
  return coupon && typeof coupon === 'object' ? coupon : null;
}

function couponIdFromPromo(promo) {
  const coupon = promo?.promotion?.coupon ?? promo?.coupon ?? null;
  if (!coupon) return '';
  return typeof coupon === 'string' ? coupon : coupon.id || '';
}

function productIdFromPrice(price) {
  if (!price) return '';
  return typeof price.product === 'string' ? price.product : price.product?.id || '';
}

function amountOffForCurrency(coupon, currency) {
  if (coupon.percent_off != null) return { kind: 'percent', percentOff: Number(coupon.percent_off) };
  const cur = String(currency || '').toLowerCase();
  if (coupon.amount_off != null && String(coupon.currency || '').toLowerCase() === cur) {
    return { kind: 'amount', amountOff: Number(coupon.amount_off) };
  }
  const opt = coupon.currency_options?.[cur];
  if (opt?.amount_off != null) return { kind: 'amount', amountOff: Number(opt.amount_off) };
  return null;
}

export function discountAmountForPlan(planAmount, coupon, currency) {
  const off = amountOffForCurrency(coupon, currency);
  if (!off) return null;
  if (off.kind === 'percent') {
    const pct = Math.max(0, Math.min(100, off.percentOff));
    return Math.min(planAmount, Math.round(planAmount * (pct / 100)));
  }
  return Math.min(planAmount, Math.max(0, off.amountOff));
}

function minimumAmountFor(promo, currency) {
  const restrictions = promo?.restrictions || {};
  const cur = String(currency || '').toLowerCase();
  const opt = restrictions.currency_options?.[cur];
  if (opt?.minimum_amount != null) return { amount: Number(opt.minimum_amount), currency: cur };
  if (restrictions.minimum_amount != null) {
    return {
      amount: Number(restrictions.minimum_amount),
      currency: String(restrictions.minimum_amount_currency || '').toLowerCase(),
    };
  }
  return null;
}

function formatMoney(cents, currency, locale) {
  return new Intl.NumberFormat(locale || 'pt-PT', { style: 'currency', currency: String(currency).toUpperCase() }).format(cents / 100);
}

function renewLabel(plan, locale) {
  const price = formatMoney(plan.amount, plan.currency, locale);
  if (plan.interval === 'year') return locale?.startsWith('pt') ? `${price} por ano` : `${price} a year`;
  return locale?.startsWith('pt') ? `${price} por mês` : `${price} a month`;
}

export function durationCopy({ duration, durationInMonths, plan, locale }) {
  const renew = renewLabel(plan, locale);
  const pt = String(locale || '').startsWith('pt');
  if (duration === 'forever') {
    return pt
      ? 'O desconto mantém-se nas renovações seguintes.'
      : 'The discount continues on later renewals.';
  }
  if (duration === 'repeating') {
    const months = Number(durationInMonths) || 0;
    if (pt) {
      const period = months === 1 ? '1 mês' : `${months} meses`;
      return `O desconto aplica-se durante ${period}. Depois, o valor volta a ${renew}.`;
    }
    const period = months === 1 ? '1 month' : `${months} months`;
    return `The discount applies for ${period}. After that, the price returns to ${renew}.`;
  }
  return pt
    ? `O desconto aplica-se apenas ao primeiro pagamento. Depois, a renovação é de ${renew}.`
    : `The discount applies to the first payment only. After that, renewal is ${renew}.`;
}

function fail(error, code = 'invalid') {
  return { ok: false, error, code };
}

function publicPromo(result) {
  return {
    code: result.code,
    percentOff: result.percentOff,
    amountOff: result.amountOff,
    duration: result.duration,
    durationInMonths: result.durationInMonths,
    durationMessage: result.durationMessage,
    discountAmount: result.discountAmount,
    amountDue: result.amountDue,
    originalAmount: result.originalAmount,
    currency: result.currency,
    firstTimeOnly: result.firstTimeOnly,
    firstTimeChecked: result.firstTimeChecked,
    firstTimePending: result.firstTimePending,
  };
}

async function loadCoupon(stripe, promo) {
  let coupon = couponFromPromo(promo);
  const id = coupon?.id || couponIdFromPromo(promo);
  if (!id) return null;
  if (!coupon || coupon.applies_to === undefined || coupon.valid === undefined) {
    coupon = await stripe.coupons.retrieve(id, { expand: ['applies_to'] });
  } else if (coupon.applies_to === undefined) {
    coupon = await stripe.coupons.retrieve(id, { expand: ['applies_to'] });
  }
  return coupon;
}

async function customerHasHistory(stripe, email) {
  const { data } = await stripe.customers.list({ email, limit: 100 });
  for (const customer of data) {
    const invoices = await stripe.invoices.list({ customer: customer.id, limit: 20 });
    if (invoices.data.some((inv) => inv.status && inv.status !== 'draft' && inv.status !== 'void')) return true;
    if (stripe.charges?.list) {
      const charges = await stripe.charges.list({ customer: customer.id, limit: 10 });
      if (charges.data.some((ch) => ch.paid || ch.status === 'succeeded')) return true;
    }
    if (stripe.subscriptions?.list) {
      const subs = await stripe.subscriptions.list({ customer: customer.id, status: 'all', limit: 10 });
      if (subs.data.some((sub) => !['incomplete', 'incomplete_expired'].includes(sub.status))) return true;
    }
  }
  return false;
}

export function fixtureCatalog() {
  const now = Math.floor(Date.now() / 1000);
  return {
    PLUS20: {
      promo: {
        id: 'promo_fixture_plus20', object: 'promotion_code', active: true, code: 'PLUS20',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'plus20', object: 'coupon', valid: true, percent_off: 20, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    EURO2: {
      promo: {
        id: 'promo_fixture_euro2', object: 'promotion_code', active: true, code: 'EURO2',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'euro2', object: 'coupon', valid: true, percent_off: null, amount_off: 200, currency: 'eur',
            duration: 'forever', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    REPEAT3: {
      promo: {
        id: 'promo_fixture_repeat3', object: 'promotion_code', active: true, code: 'REPEAT3',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'repeat3', object: 'coupon', valid: true, percent_off: 10, amount_off: null, currency: null,
            duration: 'repeating', duration_in_months: 3, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    FULL: {
      promo: {
        id: 'promo_fixture_full', object: 'promotion_code', active: true, code: 'FULL',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'full', object: 'coupon', valid: true, percent_off: 100, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    INACTIVE: {
      promo: {
        id: 'promo_fixture_inactive', object: 'promotion_code', active: false, code: 'INACTIVE',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'inactive', object: 'coupon', valid: true, percent_off: 10, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    EXPIRED: {
      promo: {
        id: 'promo_fixture_expired', object: 'promotion_code', active: true, code: 'EXPIRED',
        customer: null, expires_at: now - 60, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'expired', object: 'coupon', valid: true, percent_off: 10, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: now - 60, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    GBPONLY: {
      promo: {
        id: 'promo_fixture_gbponly', object: 'promotion_code', active: true, code: 'GBPONLY',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'gbponly', object: 'coupon', valid: true, percent_off: null, amount_off: 500, currency: 'gbp',
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    ANNUALONLY: {
      promo: {
        id: 'promo_fixture_annual', object: 'promotion_code', active: true, code: 'ANNUALONLY',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'annualonly', object: 'coupon', valid: true, percent_off: 15, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
            applies_to: { products: ['prod_pt_annual'] },
          },
        },
      },
    },
    MONTHLYONLY: {
      promo: {
        id: 'promo_fixture_monthly', object: 'promotion_code', active: true, code: 'MONTHLYONLY',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'monthlyonly', object: 'coupon', valid: true, percent_off: 15, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
            applies_to: { products: ['prod_pt_monthly'] },
          },
        },
      },
    },
    MIN50: {
      promo: {
        id: 'promo_fixture_min50', object: 'promotion_code', active: true, code: 'MIN50',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: 5000, minimum_amount_currency: 'eur' },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'min50', object: 'coupon', valid: true, percent_off: 10, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
    FIRST: {
      promo: {
        id: 'promo_fixture_first', object: 'promotion_code', active: true, code: 'FIRST',
        customer: null, expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: true, minimum_amount: null, minimum_amount_currency: null },
        promotion: {
          type: 'coupon',
          coupon: {
            id: 'first', object: 'coupon', valid: true, percent_off: 25, amount_off: null, currency: null,
            duration: 'once', duration_in_months: null, redeem_by: null, max_redemptions: null, times_redeemed: 0,
          },
        },
      },
    },
  };
}

function fixtureStripe(fixtures, { productByPrice = {}, historyEmails = [] } = {}) {
  const list = Object.values(fixtures).map((f) => f.promo);
  return {
    promotionCodes: {
      async list({ code, active } = {}) {
        const wanted = String(code || '').toUpperCase();
        const data = list.filter((p) => p.code.toUpperCase() === wanted && (active == null || p.active === active));
        return { data };
      },
    },
    coupons: {
      async retrieve(id) {
        const found = list.map(couponFromPromo).find((c) => c?.id === id);
        if (!found) {
          const err = new Error('No such coupon');
          err.statusCode = 404;
          throw err;
        }
        return found;
      },
    },
    prices: {
      async retrieve(id) {
        return { id, product: productByPrice[id] || (String(id).includes('monthly') ? 'prod_pt_monthly' : 'prod_pt_annual'), currency: 'eur' };
      },
    },
    customers: {
      async list({ email } = {}) {
        if (historyEmails.includes(String(email || '').toLowerCase())) return { data: [{ id: 'cus_existing' }] };
        return { data: [] };
      },
    },
    invoices: {
      async list() { return { data: [{ status: 'paid' }] }; },
    },
  };
}

export function createFixtureStripe(options) {
  return fixtureStripe(fixtureCatalog(), options);
}

export async function resolvePromotionCode(stripe, {
  code, plan, priceId, email, locale, messages, now = Date.now(),
} = {}) {
  const t = messages || {};
  const invalid = t.promo_invalid || 'This promotion code is not valid.';
  const sanitized = sanitizePromoCode(code);
  if (!sanitized) return fail(t.promo_empty || 'Enter a promotion code.', 'empty');
  if (!CODE_RE.test(sanitized)) return fail(invalid, 'invalid');
  if (!plan || !priceId) return fail(invalid, 'invalid');

  const listed = await stripe.promotionCodes.list({
    code: sanitized,
    limit: 20,
    expand: ['data.promotion.coupon'],
  });
  const matches = (listed.data || []).filter((p) => String(p.code || '').toUpperCase() === sanitized.toUpperCase());
  const promo = matches.find((p) => !p.customer) || matches[0];
  if (!promo) return fail(invalid, 'invalid');
  if (!promo.active) return fail(invalid, 'inactive');
  if (promo.customer) return fail(invalid, 'customer_restricted');
  if (promo.expires_at && promo.expires_at * 1000 <= now) return fail(invalid, 'expired');
  if (promo.max_redemptions != null && promo.times_redeemed >= promo.max_redemptions) return fail(invalid, 'max_redemptions');

  const coupon = await loadCoupon(stripe, promo);
  if (!coupon || coupon.valid === false) return fail(invalid, 'coupon_invalid');
  if (coupon.redeem_by && coupon.redeem_by * 1000 <= now) return fail(invalid, 'expired');
  if (coupon.max_redemptions != null && coupon.times_redeemed >= coupon.max_redemptions) return fail(invalid, 'max_redemptions');

  const price = await stripe.prices.retrieve(priceId);
  const productId = productIdFromPrice(price);
  const allowed = coupon.applies_to?.products;
  if (Array.isArray(allowed) && allowed.length && !allowed.includes(productId)) {
    return fail(invalid, 'product');
  }

  const off = amountOffForCurrency(coupon, plan.currency);
  if (!off) return fail(invalid, 'currency');

  const min = minimumAmountFor(promo, plan.currency);
  if (min) {
    if (min.currency && min.currency !== String(plan.currency).toLowerCase()) return fail(invalid, 'minimum_currency');
    if (plan.amount < min.amount) return fail(invalid, 'minimum_amount');
  }

  const discountAmount = discountAmountForPlan(plan.amount, coupon, plan.currency);
  if (discountAmount == null) return fail(invalid, 'currency');
  const amountDue = Math.max(0, plan.amount - discountAmount);
  const minCharge = minChargeAmount(plan.currency);
  if (amountDue > 0 && amountDue < minCharge) return fail(invalid, 'below_minimum_charge');

  const firstTimeOnly = Boolean(promo.restrictions?.first_time_transaction);
  let firstTimeChecked = false;
  let firstTimePending = false;
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  if (firstTimeOnly) {
    if (cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      firstTimeChecked = true;
      if (await customerHasHistory(stripe, cleanEmail)) return fail(invalid, 'first_time');
    } else {
      firstTimePending = true;
    }
  }

  const duration = coupon.duration || 'once';
  const durationInMonths = coupon.duration_in_months ?? null;
  const result = {
    ok: true,
    id: promo.id,
    code: promo.code,
    percentOff: coupon.percent_off ?? null,
    amountOff: off.kind === 'amount' ? off.amountOff : null,
    duration,
    durationInMonths,
    durationMessage: durationCopy({ duration, durationInMonths, plan, locale }),
    discountAmount,
    amountDue,
    originalAmount: plan.amount,
    currency: plan.currency,
    firstTimeOnly,
    firstTimeChecked,
    firstTimePending,
  };
  return result;
}

export function publicPromotion(result) {
  if (!result?.ok) return null;
  return publicPromo(result);
}

export function subscriptionDiscounts(resolved) {
  if (!resolved?.ok || !resolved.id) return undefined;
  return [{ promotion_code: resolved.id }];
}
