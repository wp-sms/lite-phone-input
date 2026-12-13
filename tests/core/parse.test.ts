import { describe, expect, it } from 'vitest';
import { getAllCountries, getCountryByCode } from '../../src/core/countries';
import { parsePhoneValue } from '../../src/core/parse';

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
