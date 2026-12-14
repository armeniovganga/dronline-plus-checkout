// Configuração por país. O contentor escolhe o país com COUNTRY=uk|pt|ie (omissão: uk).
// Os montantes do Reino Unido ficam aqui porque o checkout UK já os mostrava assim
// e, em test mode, cria os preços no Stripe a partir deles.
// Portugal e Irlanda não têm montante no código: o valor vem do Price ID no Stripe.

export const PRODUCT_NAME = 'Dr.Online Plus';

export const LEGACY_PLAN_IDS = { anual: 'annual', mensal: 'monthly' };

export const ATTRIBUTION_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
  'ga_client_id', 'fbp', 'fbc', 'landing_page', 'referrer',
];

const UK_TERMS_URL = 'https://dronline.uk/wp-content/uploads/2026/12/Dr.Online_Plus_UK_Terms_Cyber_Days.pdf';
const UK_PLANS_URL = 'https://dronline.uk/dronlineplus/';
const UK_HOME_URL = 'https://dronline.uk/';
const DEFAULT_LOGO = 'img/dronline-logo-white.png';

export function formatMoney(cents, locale, currency) {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

function describePtAnnual(amount) {
  if (amount == null) return '12 meses de acesso, pagos de uma só vez. Renova automaticamente todos os anos.';
  return `12 meses de acesso, pagos de uma só vez. Renova automaticamente por ${formatMoney(amount, 'pt-PT', 'eur')} por ano.`;
}
function describePtMonthly(amount) {
  if (amount == null) return '12 meses de acesso, pagos mensalmente. Renova automaticamente.';
  return `12 meses de acesso, pagos mensalmente (${formatMoney(amount * 12, 'pt-PT', 'eur')} no total). Renova automaticamente.`;
}
function describeIeAnnual(amount) {
  if (amount == null) return '12 months of access, paid once. Renews automatically each year.';
  return `12 months of access, paid once. Renews automatically at ${formatMoney(amount, 'en-IE', 'eur')} a year.`;
}
function describeIeMonthly(amount) {
  if (amount == null) return '12 months of access, paid monthly. Renews automatically.';
  return `12 months of access, paid monthly (${formatMoney(amount * 12, 'en-IE', 'eur')} in total). Renews automatically.`;
}

const UK_ERRORS = {
  invalidPlan: 'Invalid plan.',
  unavailable: 'Checkout is unavailable right now. Please try again shortly.',
  badEmail: 'Please enter a valid email address.',
  startFailed: 'We couldn\'t start the payment. Please try again.',
  badId: 'Invalid ID.',
  notFound: 'Not found.',
  confirmFailed: 'We couldn\'t confirm the payment.',
};

export const ukPlans = {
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

const ptClientCopy = {
  details: 'Detalhes',
  hide: 'Ocultar',
  processing: 'A processar…',
  pay: 'Pagar e subscrever',
  priceUnavailable: 'Preço indisponível',
  genericError: 'Algo correu mal.',
  emailRequired: 'Precisamos de um endereço de email para criar a subscrição.',
  payFailed: 'Não foi possível concluir o pagamento. Tente novamente.',
  payFailedNetwork: 'Não foi possível concluir o pagamento. Verifique a ligação e tente novamente.',
  consent: {
    aria: 'Preferências de cookies',
    title: 'Cookies',
    more: 'Usamos cookies necessários para processar o seu pagamento e, se concordar, cookies de estatística e de marketing para medir as nossas campanhas. Nunca partilhamos informação de saúde.',
    short: 'Usamos cookies para processar o seu pagamento e, se concordar, para medir as nossas campanhas.',
    necessary: 'Necessários',
    statistics: 'Estatísticas',
    marketing: 'Marketing',
    prefs: 'Preferências',
    save: 'Guardar escolhas',
    deny: 'Apenas os necessários',
    accept: 'Aceitar todos',
  },
  demo: {
    title: 'Eventos de tracking (dataLayer)',
    minimise: 'Minimizar',
    now: 'agora',
    pages: { '/checkout': 'Pagamento', '/success': 'Confirmação' },
    labels: {
      view_item_list: 'Viu os planos',
      select_item: 'Escolheu um plano',
      begin_checkout: 'Começou o checkout',
      add_payment_info: 'Indicou os dados de pagamento',
      complete_payment: 'Pagamento concluído → compra GA4 · conversão Google Ads · complete_payment na Meta',
      consent_ready: 'Consentimento de cookies aplicado',
    },
  },
};

export const COUNTRIES = {
  uk: {
    id: 'uk',
    locale: 'en-GB',
    // Stripe.js não tem en-IE; en-GB é o locale do checkout UK.
    stripeLocale: 'en-GB',
    htmlLang: 'en-GB',
    currency: 'gbp',
    priceMode: 'catalog',
    plansUrl: UK_PLANS_URL,
    homeUrl: UK_HOME_URL,
    termsUrl: UK_TERMS_URL,
    logo: DEFAULT_LOGO,
    showLegalFooter: false,
    legal: {
      name: 'DrOnline Ltd',
      detail: '20–22 Wenlock Road, London, N1 7GU · Company No. 14539523',
    },
    plans: ukPlans,
    errors: UK_ERRORS,
  },
  pt: {
    id: 'pt',
    locale: 'pt-PT',
    // Stripe.js não tem pt-PT. `pt` é o português (não brasileiro); `pt-BR` é o do Brasil.
    stripeLocale: 'pt',
    htmlLang: 'pt-PT',
    currency: 'eur',
    priceMode: 'stripe',
    plansUrl: 'https://dronline.pt/dronlineplus/',
    homeUrl: 'https://dronline.pt/',
    termsUrl: 'https://dronline.pt/wp-content/uploads/2026/11/Dr.Online_Plus_PT_Terms_of_Use.pdf',
    logo: DEFAULT_LOGO,
    showLegalFooter: true,
    legal: {
      name: 'DRONLINE UNIPESSOAL, LDA',
      detail: 'Edifício Startup Alentejo, Av. 25 de Abril, s/n, 7080-134 Vendas Novas · NIF 514402849 · Registo ERS 149907',
    },
    plans: {
      annual: {
        id: 'annual',
        name: 'Dr.Online Plus, pagamento antecipado',
        interval: 'year',
        intervalLabel: 'ano',
        describe: describePtAnnual,
      },
      monthly: {
        id: 'monthly',
        name: 'Dr.Online Plus, pagamento mensal',
        interval: 'month',
        intervalLabel: 'mês',
        describe: describePtMonthly,
      },
    },
    errors: {
      invalidPlan: 'Plano inválido.',
      unavailable: 'O checkout está indisponível de momento. Tente novamente dentro de momentos.',
      badEmail: 'Introduza um endereço de email válido.',
      startFailed: 'Não foi possível iniciar o pagamento. Tente novamente.',
      badId: 'ID inválido.',
      notFound: 'Não encontrado.',
      confirmFailed: 'Não foi possível confirmar o pagamento.',
    },
    clientCopy: ptClientCopy,
  },
  ie: {
    id: 'ie',
    locale: 'en-IE',
    // Stripe.js não tem en-IE. en-GB mantém a ortografia e o código postal do Reino Unido/Irlanda
    // no Payment Element (o locale `en` é americano). A página em si usa lang="en-IE" e euros.
    stripeLocale: 'en-GB',
    htmlLang: 'en-IE',
    currency: 'eur',
    priceMode: 'stripe',
    plansUrl: 'https://dronline.ie/dronlineplus/',
    homeUrl: 'https://dronline.ie/',
    termsUrl: 'https://dronline.ie/en/terms-of-use/',
    logo: DEFAULT_LOGO,
    showLegalFooter: true,
    legal: {
      name: 'Dr Online Inc',
      detail: '8 The Green STE R, Dover, Delaware 19901, USA',
    },
    plans: {
      annual: {
        id: 'annual',
        name: 'Dr.Online Plus, pay upfront',
        interval: 'year',
        intervalLabel: 'year',
        describe: describeIeAnnual,
      },
      monthly: {
        id: 'monthly',
        name: 'Dr.Online Plus, pay monthly',
        interval: 'month',
        intervalLabel: 'month',
        describe: describeIeMonthly,
      },
    },
    errors: UK_ERRORS,
  },
};

export function countryFromEnv(env = process.env) {
  const code = String(env.COUNTRY ?? 'uk').trim().toLowerCase();
  const country = COUNTRIES[code];
  if (!country) {
    const err = new Error(`COUNTRY inválido: "${code}". Use uk, pt ou ie.`);
    err.code = 'BAD_COUNTRY';
    throw err;
  }
  return country;
}

function escapeAttr(value) {
  return String(value).replace(/[&"']/g, (c) => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escapeText(value) {
  return String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function replaceRequired(html, from, to) {
  if (!html.includes(from)) throw new Error(`O HTML do checkout já não contém o texto: ${from}`);
  return html.replaceAll(from, to);
}

function applyLinks(html, ctx) {
  let out = html;
  const termsFrom = UK_TERMS_URL;
  if (ctx.termsUrl !== termsFrom && out.includes(termsFrom)) {
    out = out.replaceAll(termsFrom, escapeAttr(ctx.termsUrl));
  }
  if (ctx.plansUrl !== UK_PLANS_URL && out.includes(UK_PLANS_URL)) {
    out = out.replaceAll(UK_PLANS_URL, escapeAttr(ctx.plansUrl));
  }
  if (ctx.homeUrl !== UK_HOME_URL && out.includes(UK_HOME_URL)) {
    out = out.replaceAll(UK_HOME_URL, escapeAttr(ctx.homeUrl));
  }
  return out;
}

function portugueseCheckout(html, ctx) {
  const terms = `<p class="small muted center">Ao subscrever, aceita os <a href="${escapeAttr(ctx.termsUrl)}" target="_blank" rel="noopener">Termos e Condições do Dr.Online Plus</a>.</p>`;
  const pairs = [
    ['<title>Checkout Dr.Online Plus</title>', '<title>Pagamento Dr.Online Plus</title>'],
    ['>Test mode<', '>Modo de teste<'],
    ['<h1>Choose a plan</h1>', '<h1>Escolha um plano</h1>'],
    ["<p class=\"muted\">We couldn't find the plan you chose.</p>", '<p class="muted">Não encontrámos o plano que escolheu.</p>'],
    ['>See plans<', '>Ver planos<'],
    ['>Details <span', '>Detalhes <span'],
    ['<li>GP appointments when you need them (T&amp;Cs apply)</li>', '<li>Consultas de clínica geral quando precisar (aplicam-se os Termos e Condições)</li>'],
    ['<li>The same GP, every time</li>', '<li>O mesmo médico de clínica geral, sempre</li>'],
    ["<li>Refund within 14 days if you're not happy</li>", '<li>Reembolso no prazo de 14 dias se não ficar satisfeito</li>'],
    ['<span>Total today</span>', '<span>Total de hoje</span>'],
    ['<p class="muted small">Renews automatically. Cancel any time before renewal.</p>', '<p class="muted small">Renova automaticamente. Cancele a qualquer momento antes da renovação.</p>'],
    ['>Change how you pay<', '>Alterar a forma de pagamento<'],
    ['<h2>Payment details</h2>', '<h2>Dados de pagamento</h2>'],
    ['<span>OR</span>', '<span>OU</span>'],
    ['<label class="field">Email', '<label class="field">E-mail'],
    ['<label class="field">Full name', '<label class="field">Nome completo'],
    ['placeholder="First and last name"', 'placeholder="Nome e apelido"'],
    ['>Pay and subscribe<', '>Pagar e subscrever<'],
    ['<p class="small muted center">By subscribing you agree to the <a href="https://dronline.uk/wp-content/uploads/2026/12/Dr.Online_Plus_UK_Terms_Cyber_Days.pdf" target="_blank" rel="noopener">Dr.Online Plus Terms &amp; Conditions</a>.</p>', terms],
    ['<p class="secure">🔒 Secure payment processed by Stripe.</p>', '<p class="secure">🔒 Pagamento seguro processado pela Stripe.</p>'],
  ];
  return pairs.reduce((acc, [from, to]) => replaceRequired(acc, from, to), html);
}

function portugueseSuccess(html) {
  const pairs = [
    ['<title>Subscription confirmed</title>', '<title>Subscrição confirmada</title>'],
    ['<h1>Confirming your payment…</h1>', '<h1>A confirmar o seu pagamento…</h1>'],
    ['<h1>Welcome to Dr.Online Plus</h1>', '<h1>Bem-vindo ao Dr.Online Plus</h1>'],
    ['<p>Your <strong id="paid-plan"></strong> is active. Amount paid: <strong id="paid-value"></strong>.</p>', '<p>O seu plano <strong id="paid-plan"></strong> está ativo. Valor pago: <strong id="paid-value"></strong>.</p>'],
    ["<p class=\"muted\">We've emailed your receipt and the next steps to book your first appointment.</p>", '<p class="muted">Enviámos o recibo e os próximos passos para marcar a sua primeira consulta.</p>'],
    ['>Go to Dr.Online<', '>Ir para o Dr.Online<'],
    ["<h1>We couldn't confirm your payment</h1>", '<h1>Não foi possível confirmar o seu pagamento</h1>'],
    ["<p class=\"muted\">If the payment didn't go through, you haven't been charged. Please try again.</p>", '<p class="muted">Se o pagamento não foi concluído, não lhe foi cobrado nada. Tente novamente.</p>'],
    ['>Back to plans<', '>Voltar aos planos<'],
  ];
  return pairs.reduce((acc, [from, to]) => replaceRequired(acc, from, to), html);
}

function footerHtml(ctx) {
  return `<footer class="site-footer site-footer--legal"><div class="wrap"><p>${escapeText(ctx.legalName)}</p><p>${escapeText(ctx.legalDetail)}</p></div></footer>\n`;
}

// O HTML em public/ é o checkout UK, byte a byte. Para pt/ie (ou um override de env no UK)
// parte-se desse ficheiro e trocam-se língua, links e rodapé.
export function localizePage(html, ctx) {
  let out = html;
  if (ctx.country.htmlLang !== 'en-GB') {
    out = replaceRequired(out, 'lang="en-GB"', `lang="${ctx.country.htmlLang}"`);
  }
  if (ctx.country.id === 'pt') {
    if (out.includes('id="payment-form"')) out = portugueseCheckout(out, ctx);
    if (out.includes('id="state-paid"')) out = portugueseSuccess(out);
  }
  out = applyLinks(out, ctx);
  if (ctx.logoPath && ctx.logoPath !== DEFAULT_LOGO && out.includes(DEFAULT_LOGO)) {
    out = out.replaceAll(DEFAULT_LOGO, escapeAttr(ctx.logoPath));
  }
  if (ctx.showLegalFooter && (ctx.legalName || ctx.legalDetail)) {
    out = out.replace('</body>', `${footerHtml(ctx)}</body>`);
  }
  return out;
}
