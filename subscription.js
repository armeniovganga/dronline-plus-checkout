// Criação da subscrição do checkout e leitura do resultado para o Payment Element.
// Nunca aceita montantes nem IDs de cupão vindos do browser: o código promocional
// e o token de upgrade são resolvidos outra vez no servidor.

import { resolvePromotionCode, sanitizePromoCode, subscriptionDiscounts } from './promo.js';
import {
  markPaymentIntentUpgrade,
  redeemUpgradeCredit,
  reserveUpgradeCredit,
  resolveUpgradeCredit,
  sanitizeUpgradeToken,
} from './upgrade.js';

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

async function releaseReservation(store, paymentIntentId) {
  if (!store || !paymentIntentId) return;
  const current = await store.get(paymentIntentId);
  if (current?.status === 'reserved') await store.clear(paymentIntentId);
}

function upgradeError(message, code) {
  const err = new Error(message);
  err.statusCode = 400;
  err.code = code;
  return err;
}

// Uso único: antes de voltar a dar o crédito, vê no Stripe o que aconteceu à subscrição anterior.
// Paga (mesmo que o webhook ainda não tenha chegado) = crédito usado. Por pagar = cancela-se.
// Se não der para confirmar, recusa: nunca ficam duas subscrições pagáveis com o mesmo crédito.
async function releasePreviousSubscription(stripe, store, upgrade, messages) {
  const local = store ? await store.get(upgrade.paymentIntentId) : null;
  const ids = new Set([local?.subscriptionId, upgrade.reservedSubscriptionId].filter(Boolean));
  for (const id of ids) {
    let used = false;
    try {
      const previous = await stripe.subscriptions.retrieve(id, { expand: ['latest_invoice'] });
      const ended = ['canceled', 'incomplete_expired'].includes(previous.status);
      used = previous.latest_invoice?.status === 'paid' || (!ended && previous.status !== 'incomplete');
      if (!used && !ended) await stripe.subscriptions.cancel(id);
    } catch (err) {
      if (err?.statusCode === 404) continue; // a subscrição anterior já não existe
      console.error('Crédito da consulta: não foi possível libertar', id, err.message);
      throw upgradeError(messages?.upgrade_unavailable || 'O crédito da consulta não está disponível neste momento.', 'upgrade_unavailable');
    }
    if (used) throw upgradeError(messages?.upgrade_used || 'Este crédito da consulta já foi utilizado.', 'redeemed');
  }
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
  upgradeToken,
  upgradeEnabled,
  upgradeSecret,
  upgradeStore,
  upgradeStripe,
}) {
  const cleanEmail = email.trim();
  const submittedUpgrade = sanitizeUpgradeToken(upgradeToken);
  const submitted = sanitizePromoCode(promoCode);

  if (submittedUpgrade && submitted) {
    const err = new Error(messages?.upgrade_no_stack || 'O crédito da consulta não pode ser combinado com um código promocional.');
    err.statusCode = 400;
    err.code = 'upgrade_no_stack';
    throw err;
  }

  let resolved = null;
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

  let upgrade = null;
  const create = async () => {
    try {
      const customer = await stripe.customers.create({
        email: cleanEmail,
        name: typeof name === 'string' ? name.trim().slice(0, 200) || undefined : undefined,
        metadata: { source: 'checkout-plus' },
      });

      if (upgrade?.ok && upgrade.discountAmount > 0) {
        await stripe.invoiceItems.create({
          customer: customer.id,
          amount: -upgrade.discountAmount,
          currency: plan.currency,
          description: locale?.startsWith('pt') ? 'Crédito da consulta' : 'Consultation credit',
          discountable: false,
          ...(automaticTax ? { tax_behavior: 'exclusive' } : {}),
          metadata: { source: 'checkout-plus-upgrade' },
        });
      }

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
          ...(upgrade?.ok ? { upgrade_credit: '1', upgrade_payment_intent: upgrade.paymentIntentId } : {}),
        },
        expand: ['latest_invoice.confirmation_secret', 'pending_setup_intent'],
      });

      if (upgrade?.ok && upgradeStore) {
        const result = subscriptionCheckoutResult(subscription);
        await reserveUpgradeCredit(upgradeStore, upgrade.paymentIntentId, subscription.id);
        if (result.complete) {
          await redeemUpgradeCredit(upgradeStore, upgrade.paymentIntentId, subscription.id);
          await markPaymentIntentUpgrade(billingStripe, upgrade.paymentIntentId, 'redeemed', subscription.id);
        } else {
          await markPaymentIntentUpgrade(billingStripe, upgrade.paymentIntentId, 'reserved', subscription.id);
        }
        return { ...result, promo: resolved?.ok ? resolved.code : null, upgrade: true };
      }

      return { ...subscriptionCheckoutResult(subscription), promo: resolved?.ok ? resolved.code : null, upgrade: Boolean(upgrade?.ok) };
    } catch (err) {
      if (upgrade?.ok) await releaseReservation(upgradeStore, upgrade.paymentIntentId);
      throw err;
    }
  };

  const billingStripe = upgradeStripe || stripe;
  if (upgradeEnabled && submittedUpgrade) {
    const preview = await resolveUpgradeCredit(billingStripe, {
      token: submittedUpgrade,
      secret: upgradeSecret,
      plan,
      locale,
      country,
      messages,
      store: upgradeStore,
    });
    if (!preview.ok) {
      const err = new Error(preview.error);
      err.statusCode = 400;
      err.code = preview.code;
      throw err;
    }
    // O lock cobre também a criação da subscrição: dois pedidos simultâneos com o mesmo
    // link não podem ficar ambos com o crédito.
    const apply = async () => {
      upgrade = await resolveUpgradeCredit(billingStripe, {
        token: submittedUpgrade,
        secret: upgradeSecret,
        plan,
        locale,
        country,
        messages,
        store: upgradeStore,
      });
      if (!upgrade.ok) throw upgradeError(upgrade.error, upgrade.code);
      await releasePreviousSubscription(billingStripe, upgradeStore, upgrade, messages);
      if (upgradeStore) await reserveUpgradeCredit(upgradeStore, upgrade.paymentIntentId);
      await markPaymentIntentUpgrade(billingStripe, upgrade.paymentIntentId, 'reserved');
      return create();
    };
    return upgradeStore?.withLock ? upgradeStore.withLock(preview.paymentIntentId, apply) : apply();
  } else if (submittedUpgrade && !upgradeEnabled) {
    const err = new Error(messages?.upgrade_invalid || 'Este link de crédito da consulta não é válido.');
    err.statusCode = 400;
    err.code = 'upgrade_disabled';
    throw err;
  }

  return create();
}
