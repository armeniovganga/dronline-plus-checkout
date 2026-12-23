// Planos do país desta instância (COUNTRY=uk|ie|pt no .env). Ver countries.js.
import { countryConfig } from './countries.js';

export const COUNTRY = countryConfig(process.env.COUNTRY);
export const PLANS = COUNTRY.plans;

// Price ids desta instância (um processo = um país). Os nomes antigos continuam a funcionar.
export function annualPriceFromEnv(env = process.env) {
  return env.STRIPE_PRICE_ANNUAL || env.STRIPE_PRICE_ANUAL || '';
}
export function monthlyPriceFromEnv(env = process.env) {
  return env.STRIPE_PRICE_MONTHLY || env.STRIPE_PRICE_MENSAL || '';
}

// IE/PT mensal têm requiresPriceEnv: sem price id no .env o plano não é oferecido
// e /checkout?plan=monthly volta à página Plus. O UK mensal não tem esta flag.
export function planIsOffered(plan, env = process.env) {
  if (!plan) return false;
  if (!plan.requiresPriceEnv) return true;
  if (plan.id === 'monthly') return Boolean(monthlyPriceFromEnv(env));
  if (plan.id === 'annual') return Boolean(annualPriceFromEnv(env));
  return false;
}

export function offeredPlans(plans = PLANS, env = process.env) {
  return Object.fromEntries(Object.entries(plans).filter(([, plan]) => planIsOffered(plan, env)));
}

// Códigos promocionais ligam-se por plano (promoCodesEnabled). Sem a flag, o checkout
// desse plano não mostra o campo e a API recusa o código. IE/UK e o mensal PT ficam desligados.
export function planAllowsPromoCodes(plan) {
  return Boolean(plan?.promoCodesEnabled);
}

export { planAllowsUpgradeCredit } from './upgrade.js';

// Legacy Portuguese plan slugs (old links and old test subscriptions) -> English ids.
export const LEGACY_PLAN_IDS = { anual: 'annual', mensal: 'monthly' };

export const PRODUCT_NAME = 'Dr.Online Plus';

// Attribution parameters accepted and stored in Stripe metadata.
export const ATTRIBUTION_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
  'ga_client_id', 'fbp', 'fbc', 'landing_page', 'referrer',
];
