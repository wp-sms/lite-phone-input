import type { Country } from './types';
import { getCountryByAreaCode, getCountryByDialCode } from './countries';
import { extractDigits, normalizeNumerals } from './format';

/** Shared interpretation for typed, pasted, autofilled and programmatic values. */
export function parsePhoneValue(value: string, countries: Country[], selected: Country) {
  const normalized = normalizeNumerals(value).trim();
  const international = normalized.startsWith('+') || normalized.startsWith('00');
  const digits = extractDigits(normalized.startsWith('00') ? normalized.slice(2) : normalized);
  if (!international) {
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
      ?? (selected.dialCode === dialCode && countries.some(c => c.code === selected.code)
        ? selected : getCountryByDialCode(countries, dialCode));
    if (country) return { international, digits: national, country };
  }
  return { international, digits, country: undefined };
}
