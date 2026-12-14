// Planos do país desta instância (COUNTRY=uk|ie|pt no .env). Ver countries.js.
import { countryConfig } from './countries.js';

export const COUNTRY = countryConfig(process.env.COUNTRY);
export const PLANS = COUNTRY.plans;

// Legacy Portuguese plan slugs (old links and old test subscriptions) -> English ids.
export const LEGACY_PLAN_IDS = { anual: 'annual', mensal: 'monthly' };

export const PRODUCT_NAME = 'Dr.Online Plus';

// Attribution parameters accepted and stored in Stripe metadata.
export const ATTRIBUTION_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
  'ga_client_id', 'fbp', 'fbc', 'landing_page', 'referrer',
];
