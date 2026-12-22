// Criação da subscrição do checkout e leitura do resultado para o Payment Element.
// Nunca aceita montantes nem IDs de cupão vindos do browser: o código promocional
// é resolvido outra vez no servidor.

import { resolvePromotionCode, sanitizePromoCode, subscriptionDiscounts } from './promo.js';

export function subscriptionCheckoutResult(subscription) {
  const invoice = subscription?.latest_invoice && typeof subscription.latest_invoice === 'object'
    ? subscription.latest_invoice
    : null;
  const paymentSecret = invoice?.confirmation_secret?.client_secret || null;
  const setup = subscription?.pending_setup_intent;
  const setupSecret = setup && typeof setup === 'object' ? setup.client_secret || null : null;
  const amountDue = invoice?.amount_due;
  const invoicePaid = invoice?.status === 'paid';
  const subReady = ['active', 'trialing'].includes(subscription?.status);

  if (paymentSecret) {
    return {
      subscriptionId: subscription.id,
      clientSecret: paymentSecret,
      mode: 'payment',
      complete: false,
    };
  }
  if (setupSecret) {
    return {
      subscriptionId: subscription.id,
      clientSecret: setupSecret,
      mode: 'setup',
      complete: false,
    };
  }
  if (invoicePaid || (amountDue === 0 && subReady) || (subReady && !paymentSecret)) {
    return {
      subscriptionId: subscription.id,
      clientSecret: null,
      mode: 'none',
      complete: true,
    };
  }
  const err = new Error('Subscrição sem confirmation_secret');
  err.code = 'missing_secret';
  throw err;
}

export async function createCheckoutSubscription({
  stripe,
  plan,
  priceId,
  email,
  name,
  attribution,
  termsAcceptedAt,
  promoCode,
  promoEnabled,
  paymentMethods,
  automaticTax,
  country,
  locale,
  messages,
  fixturesStripe,
}) {
  const cleanEmail = email.trim();
  let resolved = null;
  const submitted = sanitizePromoCode(promoCode);
  if (promoEnabled && submitted) {
    resolved = await resolvePromotionCode(fixturesStripe || stripe, {
      code: submitted,
      plan,
      priceId,
      email: cleanEmail,
      locale,
      messages,
    });
    if (!resolved.ok) {
      const err = new Error(resolved.error);
      err.statusCode = 400;
      err.code = resolved.code;
      throw err;
    }
  }

  const customer = await stripe.customers.create({
    email: cleanEmail,
    name: typeof name === 'string' ? name.trim().slice(0, 200) || undefined : undefined,
    metadata: { source: 'checkout-plus' },
  });

  const discounts = subscriptionDiscounts(resolved);
  const subscription = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price: priceId }],
    payment_behavior: 'default_incomplete',
    payment_settings: { payment_method_types: paymentMethods, save_default_payment_method: 'on_subscription' },
    ...(automaticTax ? { automatic_tax: { enabled: true } } : {}),
    ...(discounts ? { discounts } : {}),
    metadata: {
      plan: plan.id,
      country,
      source: 'checkout-plus',
      ...attribution,
      ...(termsAcceptedAt ? { terms_accepted_at: termsAcceptedAt } : {}),
      ...(resolved?.ok ? { promo_code: resolved.code } : {}),
    },
    expand: ['latest_invoice.confirmation_secret', 'pending_setup_intent'],
  });

  return { ...subscriptionCheckoutResult(subscription), promo: resolved?.ok ? resolved.code : null };
}
