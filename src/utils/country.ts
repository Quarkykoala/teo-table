/** ISO 3166-1 alpha-2 helpers for Table for two: regional-indicator flags and country names. */

const REGIONAL_INDICATOR_A = 0x1f1e6;
const CODE_PATTERN = /^[A-Z]{2}$/;

/** Officially assigned ISO 3166-1 alpha-2 codes. */
export const ISO_COUNTRY_CODES: readonly string[] = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS',
  'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
  'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE',
  'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF',
  'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
  'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM',
  'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC',
  'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
  'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA',
  'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG',
  'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS',
  'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO',
  'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
  'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
];

export interface CountryOption {
  code: string;
  name: string;
  flag: string;
}

export function normalizeCountryCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isCountryCode(value: unknown): value is string {
  return typeof value === 'string' && CODE_PATTERN.test(normalizeCountryCode(value));
}

export const COUNTRY_FLAG_ASSET_DIR = '/node_modules/country-flag-icons/3x2';

/** ISO code → bundled country-flag-icons 3x2 SVG path (JP → /node_modules/country-flag-icons/3x2/JP.svg). */
export function countryFlagPath(code: string): string | null {
  const normalized = normalizeCountryCode(code);
  if (!CODE_PATTERN.test(normalized)) {
    return null;
  }
  return `${COUNTRY_FLAG_ASSET_DIR}/${normalized}.svg`;
}

/** ISO code → regional-indicator emoji (JP → 🇯🇵). Malformed codes yield an empty string. */
export function flagEmoji(code: string): string {
  const normalized = normalizeCountryCode(code);
  if (!CODE_PATTERN.test(normalized)) {
    return '';
  }
  return String.fromCodePoint(
    REGIONAL_INDICATOR_A + (normalized.charCodeAt(0) - 65),
    REGIONAL_INDICATOR_A + (normalized.charCodeAt(1) - 65),
  );
}

let regionNames: Intl.DisplayNames | null | undefined;

function regionDisplayNames(): Intl.DisplayNames | null {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      regionNames = null;
    }
  }
  return regionNames ?? null;
}

/** ISO code → English country name via Intl.DisplayNames; falls back to the code itself. */
export function countryName(code: string): string {
  const normalized = normalizeCountryCode(code);
  if (!CODE_PATTERN.test(normalized)) {
    return normalized;
  }
  try {
    const name = regionDisplayNames()?.of(normalized);
    if (typeof name === 'string' && name.length > 0 && name !== normalized) {
      return name;
    }
  } catch {
    // Fall through to the code itself.
  }
  return normalized;
}

/** "🇯🇵 Japan" for JP. */
export function countryLabel(code: string): string {
  const normalized = normalizeCountryCode(code);
  if (!CODE_PATTERN.test(normalized)) {
    return '';
  }
  return `${flagEmoji(normalized)} ${countryName(normalized)}`;
}

/** Every selectable country, sorted by display name. */
export function countryOptions(): CountryOption[] {
  return ISO_COUNTRY_CODES.map((code) => ({
    code,
    name: countryName(code),
    flag: flagEmoji(code),
  })).sort((a, b) => a.name.localeCompare(b.name));
}
