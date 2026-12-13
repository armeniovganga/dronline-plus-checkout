// Dr.Online Plus checkout, one config per country.
// The country is chosen from the Host header (plus.dronline.uk / .pt / .ie, including www.).
// On localhost, 127.0.0.1, ::1 and *.localhost, ?country=pt|ie|uk overrides, then the COUNTRY env var.
// Any other host (preview, health checks, the Stripe CLI) falls back to the UK, unless COUNTRY is set.
//
// Stripe keys, webhook secrets and price IDs come from the environment, never from this file.
// A country with an empty secret key or publishable key is unavailable: /, /plus and /checkout redirect
// to that country's plans page. The UK keeps the unsuffixed variable names; STRIPE_*_UK overrides them.
//
// Monthly plans for PT and IE are described here but left off (enabled: false, amount: null) until a
// price is known. A plan is offered only when enabled is not false and amount is an integer.
//
// User-facing claims (perks, plan descriptions, the receipt line, the refund/renewal lines) need
// clinical approval before a country goes live. See the PR description. Do not add new clinical claims here.

export const PRODUCT_NAME = 'Dr.Online Plus';

export const LEGACY_PLAN_IDS = { anual: 'annual', mensal: 'monthly' };

export const ATTRIBUTION_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
  'ga_client_id', 'fbp', 'fbc', 'landing_page', 'referrer',
];

export const COUNTRY_IDS = ['uk', 'pt', 'ie'];

const HOST_COUNTRY = {
  'plus.dronline.uk': 'uk',
  'www.plus.dronline.uk': 'uk',
  'plus.dronline.pt': 'pt',
  'www.plus.dronline.pt': 'pt',
  'plus.dronline.ie': 'ie',
  'www.plus.dronline.ie': 'ie',
};

const UK_PLUS_TERMS = 'https://dronline.uk/wp-content/uploads/2026/12/Dr.Online_Plus_UK_Terms_Cyber_Days.pdf';
const PT_PLUS_TERMS = 'https://dronline.pt/wp-content/uploads/2026/11/Dr.Online_Plus_PT_Terms_of_Use.pdf';
const PT_GENERAL_TERMS = 'https://dronline.pt/terms';
const PT_PRIVACY = 'https://dronline.pt/privacy-policy';

function englishCopy() {
  return {
    checkoutTitle: 'Checkout Dr.Online Plus',
    successTitle: 'Subscription confirmed',
    logoAlt: 'Dr.Online',
    brand: 'Dr.Online Plus',
    testBadge: 'Test mode',
    choosePlanTitle: 'Choose a plan',
    choosePlanBody: "We couldn't find the plan you chose.",
    seePlans: 'See plans',
    details: 'Details',
    hide: 'Hide',
    // Claims — clinical approval.
    perks: [
      'GP appointments when you need them (T&Cs apply)',
      'The same GP, every time',
      "Refund within 14 days if you're not happy",
    ],
    totalToday: 'Total today',
    renews: 'Renews automatically. Cancel any time before renewal.',
    changePlan: 'Change how you pay',
    paymentDetails: 'Payment details',
    email: 'Email',
    emailPlaceholder: 'name@example.com',
    fullName: 'Full name',
    namePlaceholder: 'First and last name',
    or: 'OR',
    pay: 'Pay and subscribe',
    processing: 'Processing…',
    secure: '🔒 Secure payment processed by Stripe.',
    confirming: 'Confirming your payment…',
    welcome: 'Welcome to Dr.Online Plus',
    paidBefore: 'Your',
    paidAfter: 'is active. Amount paid:',
    // Claim — clinical approval. Says we email next steps to book an appointment.
    receipt: "We've emailed your receipt and the next steps to book your first appointment.",
    goToSite: 'Go to Dr.Online',
    failedTitle: "We couldn't confirm your payment",
    failedBody: "If the payment didn't go through, you haven't been charged. Please try again.",
    backToPlans: 'Back to plans',
    errors: {
      invalidEmail: 'Please enter a valid email address.',
      invalidPlan: 'Invalid plan.',
      unavailable: 'Checkout is unavailable right now. Please try again shortly.',
      startFailed: "We couldn't start the payment. Please try again.",
      invalidId: 'Invalid ID.',
      notFound: 'Not found.',
      confirmFailed: "We couldn't confirm the payment.",
      generic: 'Something went wrong.',
      emailRequired: 'We need an email address to set up your subscription.',
      paymentFailed: "We couldn't complete the payment. Please try again.",
      paymentFailedNetwork: "We couldn't complete the payment. Check your connection and try again.",
      consentRequired: 'Please accept the terms to continue.',
    },
    cookies: {
      ariaLabel: 'Cookie preferences',
      title: 'Cookies',
      more: 'We use necessary cookies to process your payment and, if you agree, statistics and marketing cookies to measure our campaigns. We never share health information.',
      short: ' We use cookies to process your payment and, if you agree, to measure our campaigns.',
      necessary: 'Necessary',
      statistics: 'Statistics',
      marketing: 'Marketing',
      preferences: 'Preferences',
      save: 'Save choices',
      deny: 'Necessary only',
      accept: 'Accept all',
    },
  };
}

function portugueseCopy() {
  return {
    checkoutTitle: 'Pagamento Dr.Online Plus',
    successTitle: 'Subscrição confirmada',
    logoAlt: 'Dr.Online',
    brand: 'Dr.Online Plus',
    testBadge: 'Modo de teste',
    choosePlanTitle: 'Escolha um plano',
    choosePlanBody: 'Não encontrámos o plano que escolheu.',
    seePlans: 'Ver planos',
    details: 'Detalhes',
    hide: 'Ocultar',
    // Claims — tradução fiel das frases do Reino Unido. Aprovação clínica antes de produção.
    perks: [
      'Consultas de medicina geral sempre que precisar (aplicam-se os Termos e Condições)',
      'O mesmo médico de clínica geral, sempre',
      'Reembolso no prazo de 14 dias se não ficar satisfeito',
    ],
    totalToday: 'Total hoje',
    renews: 'Renova automaticamente. Pode cancelar a qualquer momento antes da renovação.',
    changePlan: 'Alterar a forma de pagamento',
    paymentDetails: 'Dados de pagamento',
    email: 'Email',
    emailPlaceholder: 'nome@exemplo.com',
    fullName: 'Nome completo',
    namePlaceholder: 'Nome e apelido',
    or: 'OU',
    pay: 'Pagar e subscrever',
    processing: 'A processar…',
    secure: '🔒 Pagamento seguro processado pela Stripe.',
    confirming: 'A confirmar o seu pagamento…',
    welcome: 'Bem-vindo ao Dr.Online Plus',
    paidBefore: 'A sua subscrição',
    paidAfter: 'está ativa. Valor pago:',
    // Claim — tradução da frase do Reino Unido sobre o email com os passos para marcar consulta.
    receipt: 'Enviámos o recibo e os próximos passos para marcar a sua primeira consulta.',
    goToSite: 'Ir para o Dr.Online',
    failedTitle: 'Não foi possível confirmar o seu pagamento',
    failedBody: 'Se o pagamento não foi concluído, não lhe foi cobrado nada. Tente novamente.',
    backToPlans: 'Voltar aos planos',
    errors: {
      invalidEmail: 'Introduza um endereço de email válido.',
      invalidPlan: 'Plano inválido.',
      unavailable: 'O checkout está indisponível de momento. Tente novamente dentro de momentos.',
      startFailed: 'Não foi possível iniciar o pagamento. Tente novamente.',
      invalidId: 'Identificador inválido.',
      notFound: 'Não encontrado.',
      confirmFailed: 'Não foi possível confirmar o pagamento.',
      generic: 'Ocorreu um erro.',
      emailRequired: 'Precisamos de um endereço de email para criar a subscrição.',
      paymentFailed: 'Não foi possível concluir o pagamento. Tente novamente.',
      paymentFailedNetwork: 'Não foi possível concluir o pagamento. Verifique a ligação e tente novamente.',
      consentRequired: 'Aceite os termos para continuar.',
    },
    cookies: {
      ariaLabel: 'Preferências de cookies',
      title: 'Cookies',
      more: 'Usamos cookies necessários para processar o seu pagamento e, se concordar, cookies de estatística e de marketing para medir as nossas campanhas. Nunca partilhamos informação de saúde.',
      short: ' Usamos cookies para processar o seu pagamento e, se concordar, para medir as nossas campanhas.',
      necessary: 'Necessários',
      statistics: 'Estatística',
      marketing: 'Marketing',
      preferences: 'Preferências',
      save: 'Guardar escolhas',
      deny: 'Apenas os necessários',
      accept: 'Aceitar todos',
    },
  };
}

// hrefKey points at country.legal so the URL is edited in one place.
const PT_CONSENT_PARTS = [
  { t: 'Li e aceito os ' },
  { t: 'Termos e Condições do Dr.Online Plus', hrefKey: 'plusTermsUrl' },
  { t: ', os ' },
  { t: 'Termos e Condições Gerais', hrefKey: 'generalTermsUrl' },
  { t: ' e a ' },
  { t: 'Política de Privacidade', hrefKey: 'privacyUrl' },
  { t: ', e peço que o serviço comece de imediato. / I have read and accept the ' },
  { t: 'Dr.Online Plus Terms and Conditions', hrefKey: 'plusTermsUrl' },
  { t: ', the ' },
  { t: 'General Terms and Conditions', hrefKey: 'generalTermsUrl' },
  { t: ' and the ' },
  { t: 'Privacy Policy', hrefKey: 'privacyUrl' },
  { t: ', and I request that the service starts immediately.' },
];

const DEFINITIONS = {
  uk: {
    id: 'uk',
    locale: 'en-GB',
    // Stripe.js has en-GB. Used for the Payment Element and Express Checkout.
    stripeLocale: 'en-GB',
    homeUrl: 'https://dronline.uk/',
    defaultPlansUrl: 'https://dronline.uk/dronlineplus/',
    defaultCookieDomain: '',
    paymentMethods: ['card', 'link'],
    paymentElementLayout: 'tabs',
    // Same wallets the UK checkout passes today. Omitted keys stay at Stripe's default
    // only when the method is also absent from paymentMethods (amazon_pay, paypal).
    expressCheckout: { applePay: 'auto', googlePay: 'auto', link: 'auto' },
    paymentMethodOrder: null,
    saveDefaultPaymentMethod: 'on_subscription',
    consentRequired: false,
    termsNote: {
      before: 'By subscribing you agree to the ',
      label: 'Dr.Online Plus Terms & Conditions',
      hrefKey: 'plusTermsUrl',
      after: '.',
    },
    consentParts: null,
    legal: {
      plusTermsUrl: UK_PLUS_TERMS,
      generalTermsUrl: '',
      privacyUrl: '',
    },
    copy: null, // filled below
    plans: {
      annual: {
        id: 'annual',
        enabled: true,
        name: 'Dr.Online Plus, pay upfront',
        description: '12 months of access, paid once. Renews automatically at £149 a year.',
        priceNote: '',
        itemId: 'plus_annual',
        lookupKey: 'dronline_plus_uk_upfront_v1',
        amount: 14900,
        currency: 'gbp',
        interval: 'year',
        intervalLabel: 'year',
      },
      monthly: {
        id: 'monthly',
        enabled: true,
        name: 'Dr.Online Plus, pay monthly',
        description: '12 months of access, paid monthly (£179.88 in total). Renews automatically.',
        priceNote: '',
        itemId: 'plus_monthly',
        lookupKey: 'dronline_plus_uk_monthly_v1',
        amount: 1499,
        currency: 'gbp',
        interval: 'month',
        intervalLabel: 'month',
      },
    },
  },
  pt: {
    id: 'pt',
    locale: 'pt-PT',
    // Stripe.js has no pt-PT locale; pt is European Portuguese in the Payment Element.
    stripeLocale: 'pt',
    homeUrl: 'https://dronline.pt/',
    defaultPlansUrl: 'https://dronline.pt/dronlineplus/',
    defaultCookieDomain: '.dronline.pt',
    paymentMethods: ['card', 'klarna', 'paypal'],
    paymentElementLayout: 'accordion',
    expressCheckout: null,
    paymentMethodOrder: ['card', 'klarna', 'paypal'],
    saveDefaultPaymentMethod: 'on_subscription',
    consentRequired: true,
    termsNote: null,
    consentParts: PT_CONSENT_PARTS,
    legal: {
      plusTermsUrl: PT_PLUS_TERMS,
      generalTermsUrl: PT_GENERAL_TERMS,
      privacyUrl: PT_PRIVACY,
    },
    copy: null,
    plans: {
      annual: {
        id: 'annual',
        enabled: true,
        name: 'Dr.Online Plus, pagamento antecipado',
        description: '12 meses de acesso, num pagamento único. Renova automaticamente por 58,80 € por ano.',
        // Shown under the price. The amount charged is plan.amount (58,80 €), not this note.
        priceNote: '4,90 € / mês, faturado anualmente',
        itemId: 'plus_annual',
        lookupKey: 'dronline_plus_pt_annual_v1',
        amount: 5880,
        currency: 'eur',
        interval: 'year',
        intervalLabel: 'ano',
      },
      // Price unknown. Leave enabled false and amount null until finance confirms a monthly price.
      monthly: {
        id: 'monthly',
        enabled: false,
        name: 'Dr.Online Plus, pagamento mensal',
        description: '',
        priceNote: '',
        itemId: 'plus_monthly',
        lookupKey: 'dronline_plus_pt_monthly_v1',
        amount: null,
        currency: 'eur',
        interval: 'month',
        intervalLabel: 'mês',
      },
    },
  },
  ie: {
    id: 'ie',
    locale: 'en-IE',
    stripeLocale: 'en-GB',
    homeUrl: 'https://dronline.ie/',
    defaultPlansUrl: 'https://dronline.ie/dronlineplus/',
    defaultCookieDomain: '.dronline.ie',
    // link and amazon_pay are required for the express buttons; the Payment Element
    // hides methods that the Express Checkout Element is showing.
    paymentMethods: ['card', 'klarna', 'link', 'amazon_pay'],
    paymentElementLayout: 'accordion',
    expressCheckout: {
      applePay: 'auto',
      googlePay: 'never',
      link: 'auto',
      amazonPay: 'auto',
      paypal: 'never',
    },
    paymentMethodOrder: ['apple_pay', 'link', 'amazon_pay', 'card', 'klarna'],
    saveDefaultPaymentMethod: 'on_subscription',
    consentRequired: false,
    termsNote: null,
    consentParts: null,
    legal: {
      plusTermsUrl: '',
      generalTermsUrl: '',
      privacyUrl: '',
    },
    copy: null,
    plans: {
      annual: {
        id: 'annual',
        enabled: true,
        name: 'Dr.Online Plus, pay upfront',
        description: '12 months of access, paid once. Renews automatically at €150 a year.',
        priceNote: '€12.50 / month, billed annually',
        itemId: 'plus_annual',
        lookupKey: 'dronline_plus_ie_annual_v1',
        amount: 15000,
        currency: 'eur',
        interval: 'year',
        intervalLabel: 'year',
      },
      monthly: {
        id: 'monthly',
        enabled: false,
        name: 'Dr.Online Plus, pay monthly',
        description: '',
        priceNote: '',
        itemId: 'plus_monthly',
        lookupKey: 'dronline_plus_ie_monthly_v1',
        amount: null,
        currency: 'eur',
        interval: 'month',
        intervalLabel: 'month',
      },
    },
  },
};

DEFINITIONS.uk.copy = englishCopy();
DEFINITIONS.ie.copy = englishCopy();
DEFINITIONS.pt.copy = portugueseCopy();

export function normalizeHost(hostname) {
  let host = String(hostname || '').trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    host = end === -1 ? host.slice(1) : host.slice(1, end);
  }
  return host.replace(/:\d+$/, '').replace(/\.$/, '');
}

export function isDevHost(hostname) {
  const host = normalizeHost(hostname);
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

export function resolveCountryId(hostname, queryCountry) {
  const host = normalizeHost(hostname);
  if (HOST_COUNTRY[host]) return HOST_COUNTRY[host];
  if (host.endsWith('.localhost')) {
    const sub = host.slice(0, -'.localhost'.length);
    if (COUNTRY_IDS.includes(sub)) return sub;
  }
  const query = String(queryCountry || '').trim().toLowerCase();
  if (isDevHost(host) && COUNTRY_IDS.includes(query)) return query;
  const fromEnv = String(process.env.COUNTRY || '').trim().toLowerCase();
  if (COUNTRY_IDS.includes(fromEnv)) return fromEnv;
  return 'uk';
}

function envValue(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function stripeCredentials(countryId) {
  const suffix = countryId.toUpperCase();
  const secret = envValue(`STRIPE_SECRET_KEY_${suffix}`) || (countryId === 'uk' ? envValue('STRIPE_SECRET_KEY') : '');
  const publishable = envValue(`STRIPE_PUBLISHABLE_KEY_${suffix}`) || (countryId === 'uk' ? envValue('STRIPE_PUBLISHABLE_KEY') : '');
  const webhookSecret = envValue(`STRIPE_WEBHOOK_SECRET_${suffix}`) || (countryId === 'uk' ? envValue('STRIPE_WEBHOOK_SECRET') : '');
  return { secret, publishable, webhookSecret };
}

export function envPriceId(countryId, planId) {
  const suffix = countryId.toUpperCase();
  if (planId === 'annual') {
    return envValue(`STRIPE_PRICE_ANNUAL_${suffix}`)
      || (countryId === 'uk' ? (envValue('STRIPE_PRICE_ANNUAL') || envValue('STRIPE_PRICE_ANUAL')) : '');
  }
  if (planId === 'monthly') {
    return envValue(`STRIPE_PRICE_MONTHLY_${suffix}`)
      || (countryId === 'uk' ? (envValue('STRIPE_PRICE_MONTHLY') || envValue('STRIPE_PRICE_MENSAL')) : '');
  }
  return '';
}

function plansUrlFor(countryId, fallback) {
  if (countryId === 'uk') return envValue('PLANS_URL') || fallback;
  return envValue(`PLANS_URL_${countryId.toUpperCase()}`) || fallback;
}

function cookieDomainFor(countryId, fallback) {
  if (countryId === 'uk') return process.env.COOKIE_DOMAIN === undefined ? fallback : String(process.env.COOKIE_DOMAIN);
  const name = `COOKIE_DOMAIN_${countryId.toUpperCase()}`;
  return process.env[name] === undefined ? fallback : String(process.env[name]);
}

function automaticTaxFor(countryId) {
  const specific = envValue(`STRIPE_AUTOMATIC_TAX_${countryId.toUpperCase()}`);
  if (specific === 'true' || specific === 'false') return specific === 'true';
  if (countryId === 'uk') return envValue('STRIPE_AUTOMATIC_TAX') === 'true';
  return false;
}

export function isPlanOffered(plan) {
  return !!plan && plan.enabled !== false && Number.isInteger(plan.amount) && plan.amount >= 0;
}

export function getCountry(countryId) {
  const id = COUNTRY_IDS.includes(countryId) ? countryId : 'uk';
  const def = DEFINITIONS[id];
  const creds = stripeCredentials(id);
  const plans = {};
  for (const [planId, plan] of Object.entries(def.plans)) plans[planId] = { ...plan };
  return {
    ...def,
    plans,
    copy: def.copy,
    secretKey: creds.secret,
    publishableKey: creds.publishable,
    webhookSecret: creds.webhookSecret,
    available: Boolean(creds.secret && creds.publishable),
    testMode: creds.secret.startsWith('sk_test_') || creds.secret.startsWith('rk_test_'),
    plansUrl: plansUrlFor(id, def.defaultPlansUrl),
    cookieDomain: cookieDomainFor(id, def.defaultCookieDomain),
    automaticTax: automaticTaxFor(id),
    gtmId: envValue('GTM_ID'),
  };
}

export function offeredPlans(country) {
  const out = {};
  for (const plan of Object.values(country.plans)) {
    if (isPlanOffered(plan)) out[plan.id] = plan;
  }
  return out;
}

export function publicPlan(plan) {
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    amount: plan.amount,
    currency: plan.currency,
    intervalLabel: plan.intervalLabel,
    priceNote: plan.priceNote || '',
    itemId: plan.itemId,
  };
}

export function publicPlans(country) {
  const out = {};
  for (const plan of Object.values(offeredPlans(country))) out[plan.id] = publicPlan(plan);
  return out;
}

// Safe for the browser. No secret key, webhook secret or price id.
export function clientConfig(country) {
  return {
    country: country.id,
    locale: country.locale,
    stripeLocale: country.stripeLocale,
    stripePublishableKey: country.available ? country.publishableKey : '',
    gtmId: country.gtmId,
    cookieDomain: country.cookieDomain,
    plansUrl: country.plansUrl,
    homeUrl: country.homeUrl,
    testMode: country.testMode,
    available: country.available,
    plans: publicPlans(country),
    paymentMethods: country.paymentMethods,
    paymentElementLayout: country.paymentElementLayout,
    paymentMethodOrder: country.paymentMethodOrder,
    expressCheckout: country.expressCheckout,
    consentRequired: country.consentRequired,
    copy: country.copy,
  };
}

export function countryFromRequest(hostname, queryCountry) {
  return getCountry(resolveCountryId(hostname, queryCountry));
}
