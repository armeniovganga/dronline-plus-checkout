// Matching do tipo de consulta para o crédito ?upgrade=.
// Parser, exclusões, tabela de aliases por mercado e encomendas da loja antiga.

export const OLD_STORE_DESCRIPTION_RE = /^Order\s+\d+\s+from\s+Dr\.?\s*Online\b/i;

const WEEKDAY_DATE_RE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*\b.+\d{4}/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/;
const DURATION_ONLY_RE = /^\d+\s*(mins?|minutes?)$/i;
const DURATION_ANY_RE = /\b\d+\s*(mins?|minutes?)\b/gi;
const LOYALTY_SUFFIX_RE = /\(\s*loyalty discount\s*\)/gi;
const PRODUCT_QTY_RE = /^(.*)\s+x\s+(\d+)\s*$/i;

const UK_PARTNER_RE = /\b(patchs|way'?s pharmacy|totum|affidea|topmri|peppy|medneo|coremed)\b/i;

// Consultas a 0 € no Dr.Online Plus. `types` são os nomes oficiais das páginas
// de benefícios; `aliases` são variantes exactas vistas no Stripe (booking e loja antiga).
export const PLUS_UPGRADE_INCLUDED_TYPES = {
  pt: {
    source: 'https://dronline.pt/dronlineplus/beneficios/',
    types: [
      'Consulta Baixa Médica (Certificado Incapacidade Temporária)',
      'Consulta Médica Urgente (adultos)',
      'Consulta Clínica Geral / Check Up (adultos)',
      'Consulta da Pílula e Métodos Contraceptivos',
      'Consulta das Alergias',
      'Consulta de Infeção Urinária',
      'Gripe, Covid-19 e Infeções Respiratórias',
      'Consulta de Queda de Cabelo',
      'Consulta de Sexologia',
      'Requisição de Exames e Análises Clínicas',
      'Atestado de Doença',
      'Atestado Profissional',
      'Atestado Médico de Carta de Condução',
      'Atestado de Licença de Caça ou Porte de Arma',
      'Atestado de Renovação de Carta de Navegar',
      'Atestado de Mergulho',
      'Consulta de Renovação de Tratamento Médico',
    ],
    aliases: [
      'Baixa Médica Online (Certificado de Incapacidade Temporária)',
      'Atestado Médico Carta de Condução',
      'Atestado Médico Carta Condução',
      'Renovação de Tratamento Médico',
      'Renovar Receita Médica',
      'Pedir Baixa Médica',
      'Atestado de licença de caça ou porte de arma',
      'Atestado de Renovação de Carta de Navegador',
      'Driving Licence Medical Certificate',
      'Medical Treatment Renewal',
      'Sickness Medical Certificate',
      'General Practice Consultation / Check-Up (Adults)',
      'Fale com um médico online',
      'Consulta médica de Check-up',
      'Tratamento Infecção Urinária',
      'Videoconsulta Clínica Geral / Check Up (Adultos)',
    ],
  },
  ie: {
    source: 'https://dronline.ie/en/dronlineplus/benefits/',
    types: [
      'Online Doctor Consultation (GP)',
      'Allergy Consultation',
      'Influenza, COVID-19 and Respiratory Infections',
      'Medical Erectile Dysfunction Video Consultation',
      'Migraine Video Consultation',
      'Pain Video Consultation',
      'Sick Leave',
      'Treatment refill',
      'Diabetes Video Consultation',
      'Hypertension Video Consultation',
    ],
    aliases: [
      'Medical Erectile Dysfunction Videoconsultation',
      'General GP Video Appointment',
      'Online Doctor',
      'Sick Note',
      'NEW Sick Leave',
      'GP Video / Phone Consultation - Select Your Doctor',
    ],
  },
  uk: {
    source: 'https://dronline.uk/dronlineplus/benefits/',
    types: [
      'Online GP Appointment',
      'Sick Note Video Consultation',
      'Disability Access Support Letter',
      'Travel With Medication Letter',
      'Self-Certification Sickness Certificate',
      'Dr.Online Self Referral Service',
      'Self Referral Video Consultation',
      'Medicine Treatment Video Appointment',
    ],
    aliases: [
      'General GP Video Appointment',
      'Follow up GP appointment',
      'Sick Note Video Appointment',
      'Sick note video appointment',
      'Self Referral Video Appointment',
      'Acute Medicine Treatment Video Appointment',
      'Acute Medicine Prescription Video Appointment',
      'Self-certification',
    ],
  },
};

export function normalizeConsultationText(value) {
  return String(value || '')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/videoconsultations?/g, 'video consultation')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function includedTypeSet(country) {
  const market = PLUS_UPGRADE_INCLUDED_TYPES[String(country || '').toLowerCase()];
  if (!market) return null;
  return new Set([...market.types, ...market.aliases].map((name) => normalizeConsultationText(name)));
}

function metaValue(meta, key) {
  const v = meta?.[key];
  return typeof v === 'string' ? v.trim() : '';
}

export function isOldStoreDescription(description) {
  return OLD_STORE_DESCRIPTION_RE.test(String(description || '').trim());
}

export function isOldStorePayment(paymentIntent, charge) {
  return isOldStoreDescription(paymentIntent?.description) || isOldStoreDescription(charge?.description);
}

function looksLikeDate(part) {
  const value = String(part || '').trim();
  if (!value) return false;
  if (ISO_DATE_RE.test(value)) return true;
  if (WEEKDAY_DATE_RE.test(value)) return true;
  if (/\bGMT[+-]\d{4}\b/i.test(value)) return true;
  return false;
}

export function stripConsultationDurations(value) {
  return String(value || '')
    .replace(DURATION_ANY_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+[-–]\s*$/g, '')
    .trim();
}

export function stripLoyaltyDiscount(value) {
  return String(value || '').replace(LOYALTY_SUFFIX_RE, ' ').replace(/\s{2,}/g, ' ').trim();
}

export function appointmentTypeFromDescription(description) {
  const raw = String(description || '').trim();
  if (!raw || isOldStoreDescription(raw)) return '';
  const parts = raw.split(/\s+[-–]\s+/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  let end = parts.length;
  if (end && looksLikeDate(parts[end - 1])) end -= 1;
  while (end && DURATION_ONLY_RE.test(parts[end - 1])) end -= 1;
  let start = 0;
  if (end - start >= 2) start = 1;
  const joined = parts.slice(start, end).join(' - ');
  return stripLoyaltyDiscount(stripConsultationDurations(joined));
}

export function oldStoreProductsFromMetadata(meta) {
  const products = [];
  if (!meta || typeof meta !== 'object') return products;
  for (const [key, raw] of Object.entries(meta)) {
    if (!/^product_/i.test(key)) continue;
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) continue;
    const qtyMatch = value.match(PRODUCT_QTY_RE);
    products.push({
      key,
      raw: value,
      name: qtyMatch ? qtyMatch[1].trim() : value,
      quantity: qtyMatch ? Number(qtyMatch[2]) : 1,
    });
  }
  return products;
}

export function oldStoreProducts(paymentIntent, charge) {
  const fromPi = oldStoreProductsFromMetadata(paymentIntent?.metadata);
  if (fromPi.length) return fromPi;
  return oldStoreProductsFromMetadata(charge?.metadata);
}

function hasPartnerLabel(value) {
  return UK_PARTNER_RE.test(String(value || '')) || UK_PARTNER_RE.test(normalizeConsultationText(value));
}

function normalizedHas(text, needles) {
  return needles.some((needle) => text.includes(needle));
}

// Exclusões explícitas, sempre antes da tabela de aliases.
export function exclusionReason(label, country) {
  const raw = String(label || '');
  const text = normalizeConsultationText(raw);
  if (!text) return '';
  const market = String(country || '').toLowerCase();

  if (hasPartnerLabel(raw) || hasPartnerLabel(text)) return 'partner_booking';
  if (/\b(child|children|kids|paediatric|pediatric|infantil|pediatr\w*|crianca\w*)\b/.test(text)) {
    return 'excluded_children';
  }
  if (/\b(derm|dermatolog\w*)\b/.test(text) || text.includes('dermatolog')) {
    return 'excluded_dermatology';
  }
  if (normalizedHas(text, ['weight loss', 'perda de peso', 'mounjaro', 'wegovy', 'glp 1', 'glp1', 'beslim'])) {
    return 'excluded_weight_loss';
  }
  if (normalizedHas(text, ['psychia', 'psiquia', 'psiquiatra', 'psychiatr'])) return 'excluded_psychiatry';
  if (normalizedHas(text, ['adhd', 'phda', 'tdah'])) return 'excluded_adhd';
  if (normalizedHas(text, ['psycholog', 'psicolog', 'counselling', 'confidante'])) return 'excluded_psychology';
  if (normalizedHas(text, ['nutri'])) return 'excluded_nutrition';
  if (normalizedHas(text, ['menopause', 'menopausa'])) return 'excluded_menopause';
  if (normalizedHas(text, ['endocrin'])) return 'excluded_endocrinology';
  if (normalizedHas(text, ['psicotecn'])) return 'excluded_psychotechnical';
  if (text.includes('referenciacao') && (text.includes('baixa') || text.includes('incapacidade'))) {
    return 'excluded_baixa_referral';
  }
  if (normalizedHas(text, ['creche', 'escola', 'universidade', 'university or college'])) {
    return 'excluded_school_certificate';
  }

  if (market === 'pt') {
    if (normalizedHas(text, [
      'consulta da dor', 'pain consultation', 'consulta da pele', 'hipertens',
      'ginecolog', 'neurolog', 'enxaqueca', 'viajante',
    ])) {
      return 'excluded_pt_special_price';
    }
  }
  return '';
}

function aliasMatch(label, allowed) {
  const normalized = normalizeConsultationText(stripLoyaltyDiscount(stripConsultationDurations(label)));
  if (!normalized || !allowed) return false;
  return allowed.has(normalized);
}

function labelCandidates(label) {
  const raw = String(label || '').trim();
  if (!raw) return [];
  const parts = raw.split(/\s+[-–]\s+/).map((part) => part.trim()).filter(Boolean);
  const candidates = [raw];
  // Nomes de paciente com " - " deixam um prefixo extra; o tipo fica no sufixo.
  for (let i = 1; i < parts.length; i += 1) {
    candidates.push(parts.slice(i).join(' - '));
  }
  return [...new Set(candidates)];
}

export function matchIncludedLabel(label, country) {
  const allowed = includedTypeSet(country);
  if (!allowed) return { ok: false, reason: 'unknown_market', label: String(label || '') };
  const parsed = stripLoyaltyDiscount(stripConsultationDurations(label));
  const excluded = exclusionReason(parsed, country);
  if (excluded) return { ok: false, reason: excluded, label: parsed };
  for (const candidate of labelCandidates(parsed)) {
    const candidateExcluded = exclusionReason(candidate, country);
    if (candidateExcluded) return { ok: false, reason: candidateExcluded, label: parsed };
    if (aliasMatch(candidate, allowed)) {
      return { ok: true, reason: '', label: parsed, matched: candidate };
    }
  }
  return { ok: false, reason: 'not_in_alias_table', label: parsed };
}

const CONSULTATION_TYPE_META_KEYS = [
  'appointmentType', 'appointment_type', 'consultationType', 'consultation_type',
  'specialty', 'speciality', 'service', 'appointment', 'consultation',
];

function bookingTypeCandidates(paymentIntent, charge) {
  const values = [];
  const meta = paymentIntent?.metadata || {};
  for (const key of CONSULTATION_TYPE_META_KEYS) {
    const value = metaValue(meta, key);
    if (value) values.push(value);
  }
  const fromPayment = appointmentTypeFromDescription(paymentIntent?.description);
  if (fromPayment) values.push(fromPayment);
  const fromCharge = appointmentTypeFromDescription(charge?.description);
  if (fromCharge) values.push(fromCharge);
  return values;
}

export function consultationTypeLabel(paymentIntent, charge) {
  if (isOldStorePayment(paymentIntent, charge)) {
    const products = oldStoreProducts(paymentIntent, charge);
    return products.map((item) => item.name).join(' || ');
  }
  return bookingTypeCandidates(paymentIntent, charge)[0] || '';
}

export function evaluatePlusUpgradeType(paymentIntent, charge, country) {
  const oldStore = isOldStorePayment(paymentIntent, charge);
  if (oldStore) {
    const products = oldStoreProducts(paymentIntent, charge);
    const label = products.map((item) => item.name).join(' || ');
    if (!products.length) {
      return {
        ok: false,
        reason: 'old_store_missing_product',
        source: 'old_store',
        label,
        products,
      };
    }
    if (products.length > 1) {
      // O metadata real só traz "Nome x qty", sem o valor de cada linha.
      return {
        ok: false,
        reason: 'old_store_multi_product',
        source: 'old_store',
        label,
        products,
      };
    }
    const matched = matchIncludedLabel(products[0].name, country);
    return {
      ...matched,
      source: 'old_store',
      products,
      label: products[0].name,
    };
  }

  const candidates = bookingTypeCandidates(paymentIntent, charge);
  const label = candidates[0] || '';
  if (!label) {
    return { ok: false, reason: 'missing_type', source: 'booking', label: '', products: [] };
  }
  for (const candidate of candidates) {
    const matched = matchIncludedLabel(candidate, country);
    if (matched.ok) return { ...matched, source: 'booking', products: [] };
    if (matched.reason && matched.reason !== 'not_in_alias_table') {
      return { ...matched, source: 'booking', products: [] };
    }
  }
  return {
    ok: false,
    reason: 'not_in_alias_table',
    source: 'booking',
    label,
    products: [],
  };
}

export function isPlusIncludedConsultation(paymentIntent, charge, country) {
  return evaluatePlusUpgradeType(paymentIntent, charge, country).ok;
}

export function redactedUpgradeLogFields(paymentIntent, charge, evaluation) {
  const description = String(paymentIntent?.description || charge?.description || '');
  const oldStore = evaluation?.source === 'old_store' || isOldStorePayment(paymentIntent, charge);
  return {
    source: evaluation?.source || (oldStore ? 'old_store' : (description ? 'booking' : 'other')),
    product: oldStore ? (evaluation?.label || consultationTypeLabel(paymentIntent, charge) || '') : '',
    description: oldStore
      ? description.replace(/Order\s+\d+/i, 'Order N')
      : (evaluation?.label || appointmentTypeFromDescription(description) || ''),
    parsedLabel: evaluation?.label || '',
  };
}
