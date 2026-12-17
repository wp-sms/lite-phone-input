import type { Country, ParsedPhone } from './types';
import {
  getAllCountries,
  getCountryByAreaCode,
  getCountryByCode,
  getCountryByDialCode,
  stripCountryNationalPrefix,
} from './countries';
import { cleanPhoneInput, extractDigits, formatPhone } from './format';
import { validatePhone } from './validate';

/** Shared interpretation for typed, pasted, autofilled and programmatic values. */
export function parsePhoneValue(value: string, countries: Country[], selected?: Country) {
  const normalized = cleanPhoneInput(value);
  const international = normalized.startsWith('+') || normalized.startsWith('00');
  const digits = extractDigits(normalized.startsWith('00') ? normalized.slice(2) : normalized);
  if (!international) {
    if (!selected) return { international, digits, country: undefined };
    // A national number can still belong to another country on the same dial code (+1 236 is CA).
    const prefix = selected.nationalPrefix;
    const national = prefix && digits.startsWith(prefix) ? digits.slice(prefix.length) : digits;
    return { international, digits, country: getCountryByAreaCode(countries, selected.dialCode, national) ?? selected };
  }

  for (let length = Math.min(4, digits.length); length >= 1; length--) {
    const dialCode = digits.slice(0, length);
    const national = digits.slice(length);
    // An area code decides; without one, keep the selected country while it shares the dial code.
    const country = getCountryByAreaCode(countries, dialCode, national)
      ?? (selected && selected.dialCode === dialCode && countries.some(c => c.code === selected.code)
        ? selected : getCountryByDialCode(countries, dialCode));
    if (country) return { international, digits: national, country };
  }
  return { international, digits, country: undefined };
}

/**
 * Parse and validate any phone string (E.164, `00`-prefixed, `tel:` URI,
 * non-ASCII numerals, or national number with `defaultCountry`).
 */
export function parsePhone(input: string, defaultCountry?: string): ParsedPhone {
  const all = getAllCountries();
  const fallback = defaultCountry ? getCountryByCode(all, defaultCountry) : undefined;
  const parsed = parsePhoneValue(input, all, fallback);

  if (!parsed.country) {
    const digits = parsed.digits;
    return {
      e164: parsed.international && digits ? `+${digits}` : '',
      country: null,
      nationalNumber: digits,
      valid: false,
      validation: {
        valid: false,
        reason: 'invalid_country',
        minDigits: 0,
        maxDigits: 0,
        currentDigits: digits.length,
      },
    };
  }

  const nationalNumber = stripCountryNationalPrefix(parsed.digits, parsed.country);
  const validation = validatePhone(nationalNumber, parsed.country);
  const e164 = nationalNumber ? `+${parsed.country.dialCode}${nationalNumber}` : '';

  return {
    e164,
    country: parsed.country,
    nationalNumber,
    valid: validation.valid,
    validation,
  };
}

/**
 * Format a stored E.164 phone string for display (`'international'` or `'national'`).
 * Returns the original input unchanged if it cannot be matched to a country.
 */
export function formatE164(
  e164: string,
  style: 'international' | 'national' = 'international',
): string {
  if (!e164) return '';
  const parsed = parsePhone(e164);
  if (!parsed.country || !parsed.nationalNumber) return e164;

  const formatted = formatPhone(parsed.nationalNumber, parsed.country.format);
  if (style === 'national') {
    const prefix = parsed.country.displayNationalPrefix && parsed.country.nationalPrefix
      ? parsed.country.nationalPrefix
      : '';
    return prefix + formatted;
  }
  return `+${parsed.country.dialCode} ${formatted}`;
}

/** Convenience boolean check for validating any E.164 or national phone string. */
export function isValidPhone(input: string, countryCode?: string): boolean {
  return parsePhone(input, countryCode).valid;
}
