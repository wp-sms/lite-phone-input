import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAllCountries, processCountryData } from '../../src/core/countries';
import { validatePhone } from '../../src/core/validate';
import data from '../../data/phone-countries.json';
import {
  decodeAreaCodes, encodeAreaCodes, parseLengths, parsePattern, patternPrefixes, verify,
} from '../../scripts/generate-data.mjs';

afterEach(() => vi.restoreAllMocks());

describe('generated metadata', () => {
  it('preserves supported examples and exact length gaps', () => {
    for (const country of getAllCountries()) {
      if (country.exampleNumber) expect(validatePhone(country.exampleNumber, country).valid, country.code).toBe(true);
      if (country.possibleLengths) {
        for (let length = country.minLength; length <= country.maxLength; length++) {
          expect(validatePhone('2'.repeat(length), country).valid, `${country.code}: ${length}`)
            .toBe(country.possibleLengths.includes(length));
        }
      }
    }
  });
  it('parses discrete lengths and ranges', () => {
    expect(parseLengths('[4-6],8,10')).toEqual([4, 5, 6, 8, 10]);
  });
  it('fails verification rather than accepting broken metadata', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const broken = data.map(country => country.c === 'US' ? { ...country, min: 11, max: 10 } : country);
    expect(() => verify(broken, JSON.stringify(broken))).toThrow(/verification failed/i);
  });
});

describe('NANP area code derivation', () => {
  it('enumerates every prefix a pattern accepts, not sample numbers', () => {
    // Anguilla's fixed-line pattern constrains digits 4-6 after its area code.
    expect(patternPrefixes('264(?:292|4(?:6[12]|9[78]))\\d{4}', 3, 10)).toEqual(['264']);
    expect(patternPrefixes('(?:2(?:04|[23]6)|3(?:06|43))[2-9]\\d{6}', 3, 10)).toEqual(['204', '226', '236', '306', '343']);
    // Dominican Republic's leadingDigits attribute mixes 3- and 4-digit prefixes.
    expect(patternPrefixes('8001|8[024]9', 3, 3, 5)).toEqual(['800', '809', '829', '849']);
    expect(patternPrefixes('3\\d{6}', 3, 10)).toEqual([]);
  });

  it('refuses regex syntax it does not understand', () => {
    expect(() => parsePattern('(?=2)\\d{10}')).toThrow(/unsupported/i);
    expect(() => parsePattern('2\\s')).toThrow(/unsupported/i);
    expect(() => parsePattern('(2')).toThrow(/unsupported/i);
  });

  it('round-trips area codes through the generator and runtime encodings', () => {
    const codes = ['200', '236', '264', '999'];
    expect(decodeAreaCodes(encodeAreaCodes(codes))).toEqual(codes);
    const [row] = processCountryData([{ ...data[0], ac: encodeAreaCodes(codes) }]);
    expect(row.areaCodes).toEqual(codes);
    for (const country of data) {
      if (!country.ac) continue;
      const runtime = getAllCountries().find((c) => c.code === country.c)!;
      expect(runtime.areaCodes, country.c).toEqual(decodeAreaCodes(country.ac));
    }
  });

  it('gives every +1 country its own area codes and no code to two countries', () => {
    const nanp = data.filter((country) => country.d === '1');
    expect(nanp).toHaveLength(25);
    const owners = new Map<string, string>();
    for (const country of nanp) {
      const codes = decodeAreaCodes(country.ac!);
      expect(codes.length, country.c).toBeGreaterThan(0);
      for (const code of codes) {
        expect(owners.get(code), code).toBeUndefined();
        owners.set(code, country.c);
      }
    }
    expect(owners.get('800')).toBeUndefined();
    expect(Object.fromEntries(['236', '416', '514', '600', '242', '246', '264', '441', '658', '876', '809', '212']
      .map((code) => [code, owners.get(code)]))).toEqual({
      236: 'CA', 416: 'CA', 514: 'CA', 600: 'CA', 242: 'BS', 246: 'BB', 264: 'AI', 441: 'BM',
      658: 'JM', 876: 'JM', 809: 'DO', 212: 'US',
    });
  });

  it('fails verification when two countries claim one area code', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const us = data.find((country) => country.c === 'US')!;
    const broken = data.map(country => country.c === 'CA' ? { ...country, ac: us.ac } : country);
    expect(() => verify(broken, JSON.stringify(broken))).toThrow(/verification failed/i);
  });
});
