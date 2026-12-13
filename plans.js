// Compatibilidade: o checkout UK continua a ler os planos daqui.
// A configuração de cada país (incluindo estes planos) vive em countries.js.
import { ATTRIBUTION_KEYS, LEGACY_PLAN_IDS, PRODUCT_NAME, getCountry } from './countries.js';

export const PLANS = getCountry('uk').plans;
export { LEGACY_PLAN_IDS, PRODUCT_NAME, ATTRIBUTION_KEYS };
