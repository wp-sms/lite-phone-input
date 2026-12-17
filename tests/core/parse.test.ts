import { describe, expect, it } from 'vitest';
import { getAllCountries, getCountryByCode } from '../../src/core/countries';
import { formatE164, isValidPhone, parsePhone, parsePhoneValue } from '../../src/core/parse';

const all = getAllCountries();
const country = (code: string) => getCountryByCode(all, code)!;
const parse = (value: string, selected: string, countries = all) =>
  parsePhoneValue(value, countries, country(selected));

describe('parsePhoneValue: NANP area codes (+1)', () => {
  it('resolves a Canadian area code', () => {
    const parsed = parse('+1 236 879 1999', 'US');
    expect(parsed.country?.code).toBe('CA');
    expect(parsed.digits).toBe('2368791999');
  });

  it('resolves a Caribbean area code', () => {
    expect(parse('+1 264 235 1234', 'US').country?.code).toBe('AI');
    expect(parse('+1 787 555 0123', 'US').country?.code).toBe('PR');
  });

  it('resolves a US area code, even when another +1 country is selected', () => {
    expect(parse('+1 212 555 0123', 'CA').country?.code).toBe('US');
    expect(parse('+1 212 555 0123', 'US').country?.code).toBe('US');
  });

  it('keeps the selected +1 country for shared toll-free and personal codes, else US', () => {
    expect(parse('+1 800 555 0123', 'CA').country?.code).toBe('CA');
    expect(parse('+1 500 555 0123', 'JM').country?.code).toBe('JM');
    expect(parse('+1 800 555 0123', 'GB').country?.code).toBe('US');
  });

  it('keeps the selected +1 country, else US, until three digits follow +1', () => {
    for (const value of ['+1', '+1 2', '+1 23']) {
      expect(parse(value, 'CA').country?.code, value).toBe('CA');
      expect(parse(value, 'GB').country?.code, value).toBe('US');
    }
    expect(parse('+1 236', 'GB').country?.code).toBe('CA');
  });

  it('keeps the selected +1 country, else US, for an area code the data does not know', () => {
    // 568 is assigned to Alberta for 2028 and not in the pinned metadata yet.
    expect(parse('+1 568 555 0123', 'CA').country?.code).toBe('CA');
    expect(parse('+1 568 555 0123', 'GB').country?.code).toBe('US');
  });

  it('resolves area codes typed as a national number', () => {
    expect(parse('236 879 1999', 'US').country?.code).toBe('CA');
    expect(parse('1 236 879 1999', 'US').country?.code).toBe('CA');
    expect(parse('212 555 0123', 'CA').country?.code).toBe('US');
    expect(parse('23', 'CA').country?.code).toBe('CA');
    expect(parse('2368791999', 'GB').country?.code).toBe('GB');
  });

  it('falls back to an allowed country when the area code belongs to a filtered-out one', () => {
    const withoutCanada = all.filter((c) => c.code !== 'CA');
    expect(parse('+1 236 879 1999', 'US', withoutCanada).country?.code).toBe('US');
    expect(parse('236 879 1999', 'US', withoutCanada).country?.code).toBe('US');
  });
});

describe('parsePhone', () => {
  it('parses valid E.164 numbers including NANP area codes', () => {
    const gb = parsePhone('+447400123456');
    expect(gb.valid).toBe(true);
    expect(gb.e164).toBe('+447400123456');
    expect(gb.country?.code).toBe('GB');
    expect(gb.nationalNumber).toBe('7400123456');

    const ca = parsePhone('+12368791999');
    expect(ca.valid).toBe(true);
    expect(ca.country?.code).toBe('CA');
  });

  it('parses 00-prefixed, tel: URI, non-ASCII numerals, and WhatsApp bidi-wrapped values', () => {
    expect(parsePhone('00447400123456')).toMatchObject({ valid: true, e164: '+447400123456' });
    expect(parsePhone('tel:+1-202-555-1234')).toMatchObject({ valid: true, e164: '+12025551234' });
    expect(parsePhone('\u202A+44 7400 123456\u202C')).toMatchObject({ valid: true, e164: '+447400123456' });
    expect(parsePhone('\u200E+۹۸ ۹۱۲ ۳۴۵ ۶۷۸۹\u200F')).toMatchObject({ valid: true, e164: '+989123456789' });
  });

  it('preserves valid Russian numbers starting with 8 (St. Petersburg / 800)', () => {
    expect(parsePhone('+78121234567')).toMatchObject({
      valid: true,
      e164: '+78121234567',
      nationalNumber: '8121234567',
    });
    expect(parsePhone('+78005553535')).toMatchObject({
      valid: true,
      e164: '+78005553535',
      nationalNumber: '8005553535',
    });
    expect(parsePhone('+789123456789')).toMatchObject({
      valid: true,
      e164: '+79123456789',
      nationalNumber: '9123456789',
    });
  });

  it('parses national numbers with defaultCountry', () => {
    expect(parsePhone('202-555-1234', 'US')).toMatchObject({
      valid: true,
      e164: '+12025551234',
      nationalNumber: '2025551234',
    });
    expect(parsePhone('07400 123456', 'GB')).toMatchObject({
      valid: true,
      e164: '+447400123456',
      nationalNumber: '7400123456',
    });
  });

  it('returns invalid_country for unknown dial codes or national numbers without defaultCountry', () => {
    expect(parsePhone('+999123456')).toMatchObject({
      valid: false,
      country: null,
      e164: '+999123456',
      validation: { valid: false, reason: 'invalid_country' },
    });
    expect(parsePhone('2025551234')).toMatchObject({
      valid: false,
      country: null,
      e164: '',
      validation: { valid: false, reason: 'invalid_country' },
    });
  });
});

describe('formatE164', () => {
  it('formats international numbers with dial code and country mask', () => {
    expect(formatE164('+12025551234')).toBe('+1 202 555 1234');
    expect(formatE164('+447400123456')).toBe('+44 7400 123456');
    expect(formatE164('+5491123456789')).toBe('+54 9 11 2345 6789');
  });

  it('formats national style including display national prefix where applicable', () => {
    expect(formatE164('+12025551234', 'national')).toBe('202 555 1234');
    expect(formatE164('+447400123456', 'national')).toBe('07400 123456');
  });

  it('returns original input for empty or unrecognized numbers', () => {
    expect(formatE164('')).toBe('');
    expect(formatE164('+999123456')).toBe('+999123456');
  });
});

describe('isValidPhone', () => {
  it('validates E.164 and national numbers with countryCode', () => {
    expect(isValidPhone('+12025551234')).toBe(true);
    expect(isValidPhone('+1202')).toBe(false);
    expect(isValidPhone('07400 123456', 'GB')).toBe(true);
    expect(isValidPhone('2025551234')).toBe(false);
  });
});
