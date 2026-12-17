import type { Country, CountryData } from './types';
import rawData from '../../data/phone-countries.json';
import { cleanPhoneInput, extractDigits } from './format';

/**
 * Compute flag emoji from ISO 3166-1 alpha-2 code.
 * Each letter is offset to a regional indicator symbol: A→🇦, B→🇧, etc.
 */
export function getFlag(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '';
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65,
  );
}

/** Unpack `CountryData.ac`: base64 of a bitmap where bit n (LSB first) marks area code 200 + n. */
function decodeAreaCodes(bitmap: string): string[] {
  const bytes = atob(bitmap);
  const codes: string[] = [];
  for (let n = 0; n < bytes.length * 8; n++) {
    if ((bytes.charCodeAt(n >> 3) >> (n & 7)) & 1) codes.push(String(200 + n));
  }
  return codes;
}

export function processCountryData(raw: CountryData[]): Country[] {
  return raw.map((d) => ({
    code: d.c,
    name: d.n,
    dialCode: d.d,
    format: d.f,
    nationalPrefix: d.p,
    minLength: d.min,
    maxLength: d.max,
    ...(d.l ? { possibleLengths: d.l } : {}),
    priority: d.pri,
    displayNationalPrefix: !!d.dp,
    exampleNumber: d.ex ?? null,
    ...(d.ac ? { areaCodes: decodeAreaCodes(d.ac) } : {}),
  }));
}

export function getCountryByCode(
  countries: Country[],
  code: string,
): Country | undefined {
  const upper = code.toUpperCase();
  return countries.find((c) => c.code === upper);
}

// Lazy singleton for processed country data
let _allCountries: Country[] | null = null;
export function getAllCountries(): Country[] {
  if (!_allCountries) _allCountries = processCountryData(rawData as CountryData[]);
  return _allCountries;
}

/** The country whose area code starts `nationalNumber`, among those sharing `dialCode`. */
export function getCountryByAreaCode(
  countries: Country[],
  dialCode: string,
  nationalNumber: string,
): Country | undefined {
  return countries.find((c) => c.dialCode === dialCode
    && c.areaCodes?.some((code) => nationalNumber.startsWith(code)));
}

/**
 * Returns the country for a dial code. When several share it (e.g., +1), pass the
 * digits typed after it: an area code that belongs to one country picks it
 * (`+1 236` is CA). Otherwise, including before the area code is complete, the
 * highest-priority country wins (US for +1).
 */
export function getCountryByDialCode(
  countries: Country[],
  dialCode: string,
  nationalNumber = '',
): Country | undefined {
  const byAreaCode = getCountryByAreaCode(countries, dialCode, nationalNumber);
  if (byAreaCode) return byAreaCode;
  let best: Country | undefined;
  for (const c of countries) {
    if (c.dialCode !== dialCode) continue;
    if (!best || c.priority < best.priority) best = c;
  }
  return best;
}

/**
 * Strip a country's national trunk prefix from national digits when safe.
 * Prefixes starting with `0` or equal to `1` (NANP) never begin a valid NSN,
 * whereas non-0/1 prefixes like `8` (RU/KZ/BY/TM) can be legitimate area or
 * toll-free codes (e.g. +7 812 / +7 800) and are only stripped when the digit
 * count exceeds `country.maxLength` (or when `forceStrip` is set for nationalMode).
 */
export function stripCountryNationalPrefix(
  digits: string,
  country: Country,
  forceStrip = false,
): string {
  const prefix = country.nationalPrefix;
  if (!prefix || !digits.startsWith(prefix)) return digits;
  const remaining = digits.slice(prefix.length);
  if (forceStrip) return remaining;
  if (remaining.length === 0) return digits;
  if (prefix.startsWith('0') || prefix === '1' || digits.length > country.maxLength) {
    return remaining;
  }
  return digits;
}

/** Extract national number from an E.164 string, stripping dial code and national prefix. */
export function getNationalNumber(e164: string, countryCode?: string): string {
  if (!e164) return '';

  const all = getAllCountries();
  const normalized = cleanPhoneInput(e164);
  const international = normalized.startsWith('+') || normalized.startsWith('00');
  const digits = extractDigits(normalized.startsWith('00') ? normalized.slice(2) : normalized);

  let country: Country | undefined;

  if (countryCode) {
    country = getCountryByCode(all, countryCode);
  }

  if (!country && international) {
    for (let len = Math.min(4, digits.length); len >= 1; len--) {
      const prefix = digits.slice(0, len);
      const match = getCountryByDialCode(all, prefix);
      if (match) {
        country = match;
        break;
      }
    }
  }

  if (!country) return digits;

  let national = digits;
  if (international && digits.startsWith(country.dialCode)) {
    national = digits.slice(country.dialCode.length);
  }

  return stripCountryNationalPrefix(national, country);
}
