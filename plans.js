// Dr.Online Plus (UK): one plan, two ways to pay — same as https://dronline.uk/dronlineplus/
// The server creates the product and prices in Stripe (test mode only) from this list.
// A new price needs a new lookupKey (Stripe prices can't be edited).
export const PLANS = {
  annual: {
    id: 'annual',
    name: 'Dr.Online Plus, pay upfront',
    description: '12 months of access, paid once. Renews automatically at £149 a year.',
    lookupKey: 'dronline_plus_uk_upfront_v1',
    amount: 14900, // pence
    currency: 'gbp',
    interval: 'year',
    intervalLabel: 'year',
  },
  monthly: {
    id: 'monthly',
    name: 'Dr.Online Plus, pay monthly',
    description: '12 months of access, paid monthly (£179.88 in total). Renews automatically.',
    lookupKey: 'dronline_plus_uk_monthly_v1',
    amount: 1499,
    currency: 'gbp',
    interval: 'month',
    intervalLabel: 'month',
  },
};

// Legacy Portuguese plan slugs (old links and old test subscriptions) -> English ids.
export const LEGACY_PLAN_IDS = { anual: 'annual', mensal: 'monthly' };

export const PRODUCT_NAME = 'Dr.Online Plus';

// Attribution parameters accepted and stored in Stripe metadata.
export const ATTRIBUTION_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
  'ga_client_id', 'fbp', 'fbc', 'landing_page', 'referrer',
];
