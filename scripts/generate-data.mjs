#!/usr/bin/env node

/**
 * Generates data/phone-countries.json from Google's libphonenumber metadata.
 *
 * Usage:
 *   node scripts/generate-data.mjs                    # download from GitHub
 *   node scripts/generate-data.mjs --local path.xml   # use local file
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const METADATA_REVISION = 'd347e5d04397c99fe018636eac2f363a27af71c2';
const METADATA_URL = `https://raw.githubusercontent.com/google/libphonenumber/${METADATA_REVISION}/resources/PhoneNumberMetadata.xml`;
const SOURCE_PATH = new URL('../data/metadata-source.json', import.meta.url);

const OUTPUT_PATH = new URL('../data/phone-countries.json', import.meta.url);

const NUMBER_TYPES = [
  'fixedLine',
  'mobile',
  'pager',
  'tollFree',
  'premiumRate',
  'sharedCost',
  'personalNumber',
  'voip',
  'uan',
  'voicemail',
];

// --- Helpers ---

async function downloadMetadata() {
  const localIdx = process.argv.indexOf('--local');
  if (localIdx !== -1 && process.argv[localIdx + 1]) {
    console.log(`Reading local file: ${process.argv[localIdx + 1]}`);
    return readFileSync(process.argv[localIdx + 1], 'utf-8');
  }

  console.log('Downloading PhoneNumberMetadata.xml...');
  const res = await fetch(METADATA_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
  console.log('Download complete.');
  return res.text();
}

/**
 * Parse possibleLengths national attribute.
 * Formats: "10", "7,8,10", "[4-8],10,12"
 */
export function parseLengths(national) {
  if (!national) return [];
  const lengths = [];
  for (const part of national.split(',')) {
    const trimmed = part.trim();
    const rangeMatch = trimmed.match(/^\[(\d+)-(\d+)\]$/);
    if (rangeMatch) {
      const lo = parseInt(rangeMatch[1], 10);
      const hi = parseInt(rangeMatch[2], 10);
      for (let i = lo; i <= hi; i++) lengths.push(i);
    } else {
      const n = parseInt(trimmed, 10);
      if (!isNaN(n)) lengths.push(n);
    }
  }
  return lengths;
}

/** Collect possibleLengths from the given number type sections of a territory element. */
function collectLengths(el, types) {
  const lengths = [];
  for (const type of types) {
    const typeEl = el.querySelector(type);
    if (!typeEl) continue;
    const plEl = typeEl.querySelector('possibleLengths');
    if (!plEl) continue;
    const national = plEl.getAttribute('national');
    if (national) lengths.push(...parseLengths(national));
  }
  return lengths;
}

/** Group an array of entries by dial code (`d` field). */
function groupByDialCode(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.d;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

/**
 * Convert a libphonenumber format pattern + format string to an X-mask.
 * Uses example number to determine group sizes by applying the regex.
 * Falls back to regex parsing if no example number matches.
 *
 * Pattern: "(\d{3})(\d{3})(\d{4})"
 * Format:  "$1-$2-$3"
 * Example: "2015550123"
 * Result:  "XXX XXX XXXX"
 */
function convertToMask(pattern, formatStr, exampleNumber) {
  let mask = formatStr;

  if (exampleNumber) {
    try {
      const re = new RegExp(pattern);
      const match = re.exec(exampleNumber);
      if (match) {
        for (let i = 1; i < match.length; i++) {
          if (match[i] != null) {
            const replacement = match[i].replace(/\d/g, 'X');
            mask = mask.replace(`$${i}`, replacement);
          }
        }
      }
    } catch {
      // Malformed pattern from XML — fall through to regex-based approach
    }
  }

  // Fallback: parse group sizes from the regex pattern itself
  if (/\$\d/.test(mask)) {
    const re = /\((?:[^()]*\\d\{(\d+)(?:,(\d+))?\}[^()]*)\)/g;
    const groups = [];
    let m;
    while ((m = re.exec(pattern)) !== null) {
      const size = m[2] ? parseInt(m[2], 10) : parseInt(m[1], 10);
      groups.push(size);
    }
    for (let i = 0; i < groups.length; i++) {
      mask = mask.replace(`$${i + 1}`, 'X'.repeat(groups[i]));
    }
  }

  mask = mask.replace(/\$\d+/g, '');

  // Normalize separators to spaces
  mask = mask
    .replace(/[()]/g, '')
    .replace(/[-./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Replace any remaining literal digits with X (e.g., Argentina's "15" mobile prefix)
  mask = mask.replace(/\d/g, 'X');

  return mask || null;
}

// --- NANP Area Codes ---

// All NANP countries share +1, so only the 3-digit area code tells them apart.
const NANP_DIAL_CODE = '1';
const NANP_NATIONAL_LENGTH = 10;
const AREA_CODE_LENGTH = 3;
const FIRST_AREA_CODE = 200; // area codes are NXX: 200-999
const DIGITS = [...'0123456789'];

/**
 * Pack area codes as base64 of a bitmap: bit n (LSB first) marks code 200 + n.
 * Trailing zero bytes are dropped. In the bundle this costs ~0.4KB gzipped where
 * a plain list of the ~450 codes costs ~1.3KB; src/core/countries.ts decodes it
 * back into Country.areaCodes.
 */
export function encodeAreaCodes(codes) {
  const bytes = new Uint8Array(100);
  for (const code of codes) {
    const n = Number(code) - FIRST_AREA_CODE;
    bytes[n >> 3] |= 1 << (n & 7);
  }
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return Buffer.from(bytes.subarray(0, end)).toString('base64');
}

export function decodeAreaCodes(bitmap) {
  const bytes = Buffer.from(bitmap, 'base64');
  const codes = [];
  for (let n = 0; n < bytes.length * 8; n++) {
    if ((bytes[n >> 3] >> (n & 7)) & 1) codes.push(String(FIRST_AREA_CODE + n));
  }
  return codes;
}

/**
 * Parse the regex subset libphonenumber uses in nationalNumberPattern:
 * digits, \d, [classes], (?:groups), |, and ? * + {n} {n,} {n,m}.
 * Anything else throws, so new upstream syntax fails generation instead of
 * silently dropping area codes.
 */
export function parsePattern(src) {
  let i = 0;
  const fail = (what) => { throw new Error(`Unsupported pattern syntax (${what}) at ${i}: ${src}`); };
  const alternation = () => {
    const options = [sequence()];
    while (src[i] === '|') { i++; options.push(sequence()); }
    return options.length === 1 ? options[0] : { alt: options };
  };
  const sequence = () => {
    const items = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') items.push(quantifier(atom()));
    return { seq: items };
  };
  const atom = () => {
    const c = src[i++];
    if (c === '(') {
      if (src.startsWith('?:', i)) i += 2;
      const node = alternation();
      if (src[i++] !== ')') fail('unclosed group');
      return node;
    }
    if (c === '[') return charClass();
    if (c === '\\' && src[i++] === 'd') return { set: DIGITS };
    if (/\d/.test(c)) return { set: [c] };
    fail(`"${c}"`);
  };
  const charClass = () => {
    const negate = src[i] === '^';
    if (negate) i++;
    const set = new Set();
    while (src[i] !== ']') {
      if (i >= src.length) fail('unclosed class');
      if (src.startsWith('\\d', i)) { i += 2; DIGITS.forEach((d) => set.add(d)); continue; }
      const lo = src[i++];
      if (!/\d/.test(lo)) fail(`"${lo}" in class`);
      let hi = lo;
      if (src[i] === '-' && src[i + 1] !== ']') { hi = src[i + 1]; i += 2; }
      if (!/\d/.test(hi) || hi < lo) fail('range');
      for (let d = +lo; d <= +hi; d++) set.add(String(d));
    }
    i++;
    const digits = DIGITS.filter((d) => set.has(d) !== negate);
    if (digits.length === 0) fail('empty class');
    return { set: digits };
  };
  const quantifier = (node) => {
    const c = src[i];
    if (c === '?') { i++; return { rep: node, min: 0, max: 1 }; }
    if (c === '*') { i++; return { rep: node, min: 0, max: Infinity }; }
    if (c === '+') { i++; return { rep: node, min: 1, max: Infinity }; }
    if (c !== '{') return node;
    const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
    if (!m) fail('quantifier');
    i += m[0].length;
    return { rep: node, min: +m[1], max: m[2] === undefined ? +m[1] : m[3] ? +m[3] : Infinity };
  };
  const ast = alternation();
  if (i !== src.length) fail('unbalanced )');
  return ast;
}

/**
 * Walk the pattern over sets of partial matches. A partial is kept as its
 * first `prefixLength` digits plus its length ("236|7"), which is all that
 * matters for the result, so the walk is exhaustive yet stays small.
 */
function walk(node, states, maxLength, prefixLength) {
  if (node.set) {
    const next = new Set();
    for (const state of states) {
      const [prefix, length] = state.split('|');
      if (+length >= maxLength) continue;
      const grown = prefix.length < prefixLength ? node.set.map((d) => prefix + d) : [prefix];
      for (const p of grown) next.add(`${p}|${+length + 1}`);
    }
    return next;
  }
  if (node.seq) return node.seq.reduce((s, item) => walk(item, s, maxLength, prefixLength), states);
  if (node.alt) return new Set(node.alt.flatMap((option) => [...walk(option, states, maxLength, prefixLength)]));
  let current = states;
  for (let n = 0; n < node.min; n++) current = walk(node.rep, current, maxLength, prefixLength);
  const all = new Set(current);
  for (let n = node.min; n < node.max && current.size > 0; n++) {
    current = new Set([...walk(node.rep, current, maxLength, prefixLength)].filter((s) => !all.has(s)));
    current.forEach((s) => all.add(s));
  }
  return all;
}

/**
 * Every prefix of `prefixLength` digits that starts at least one string the
 * pattern fully matches with a length in [minLength, maxLength].
 * Exact: it enumerates what the pattern can accept, not sample numbers.
 */
export function patternPrefixes(pattern, prefixLength, minLength, maxLength = minLength) {
  const states = walk(parsePattern(pattern), new Set(['|0']), maxLength, prefixLength);
  const prefixes = new Set();
  for (const state of states) {
    const [prefix, length] = state.split('|');
    if (+length >= minLength && prefix.length === prefixLength) prefixes.add(prefix);
  }
  return [...prefixes].sort();
}

/**
 * Map each NANP territory to the area codes only it accepts, from the
 * nationalNumberPattern of every number type. Codes several territories
 * accept (toll-free 8XX, personal 5XX, premium 900) belong to no one.
 */
export function deriveAreaCodes(elements) {
  const owners = new Map();
  for (const el of elements) {
    for (const type of NUMBER_TYPES) {
      const pattern = el.querySelector(`${type} > nationalNumberPattern`)?.textContent.replace(/\s+/g, '');
      if (!pattern) continue;
      for (const code of patternPrefixes(pattern, AREA_CODE_LENGTH, NANP_NATIONAL_LENGTH)) {
        if (!owners.has(code)) owners.set(code, new Set());
        owners.get(code).add(el.getAttribute('id'));
      }
    }
  }
  const byTerritory = new Map();
  const shared = [];
  for (const [code, ids] of [...owners].sort()) {
    if (ids.size > 1) { shared.push(code); continue; }
    const [id] = ids;
    if (!byTerritory.has(id)) byTerritory.set(id, []);
    byTerritory.get(id).push(code);
  }

  // Cross-check: Caribbean territories also state their codes as a leadingDigits
  // attribute (CA and US do not). The patterns must agree with it exactly.
  for (const el of elements) {
    const leading = el.getAttribute('leadingDigits');
    if (!leading) continue;
    const id = el.getAttribute('id');
    const expected = patternPrefixes(leading, AREA_CODE_LENGTH, AREA_CODE_LENGTH, NANP_NATIONAL_LENGTH)
      .filter((code) => !shared.includes(code));
    const derived = byTerritory.get(id) ?? [];
    if (expected.join() !== derived.join()) {
      throw new Error(`${id}: area codes from patterns (${derived}) disagree with leadingDigits "${leading}" (${expected})`);
    }
  }
  return { byTerritory, shared };
}

// --- Territory Extraction ---

function extractTerritories(doc) {
  const territories = [];

  for (const el of doc.querySelectorAll('territory')) {
    const id = el.getAttribute('id');
    if (id === '001') continue; // non-geographical entity

    const countryCode = el.getAttribute('countryCode');
    const nationalPrefix = el.getAttribute('nationalPrefix') || null;
    const mainCountryForCode =
      el.getAttribute('mainCountryForCode') === 'true';

    // Territory-level nationalPrefixFormattingRule (inherited by numberFormats)
    const territoryNpfRule = el.getAttribute('nationalPrefixFormattingRule') || null;

    const formats = [];
    for (const nf of el.querySelectorAll('availableFormats > numberFormat')) {
      const leadingDigitsEls = nf.querySelectorAll('leadingDigits');
      const npfRule = nf.getAttribute('nationalPrefixFormattingRule') || territoryNpfRule;
      formats.push({
        pattern: nf.getAttribute('pattern'),
        format: nf.querySelector('format')?.textContent?.trim() || null,
        intlFormat: nf.querySelector('intlFormat')?.textContent?.trim() || null,
        leadingDigits: Array.from(leadingDigitsEls).map((ld) =>
          ld.textContent.replace(/\s+/g, ''),
        ),
        nationalPrefixFormattingRule: npfRule,
      });
    }

    const mobileExample =
      el.querySelector('mobile > exampleNumber')?.textContent?.trim() || null;
    const fixedLineExample =
      el.querySelector('fixedLine > exampleNumber')?.textContent?.trim() || null;

    // Prefer fixedLine + mobile lengths; fall back to all types, then generalDesc
    let lengths = collectLengths(el, ['fixedLine', 'mobile']);
    if (lengths.length === 0) {
      lengths = collectLengths(el, NUMBER_TYPES);
    }
    if (lengths.length === 0) {
      const genPl = el.querySelector('generalDesc > possibleLengths');
      const national = genPl?.getAttribute('national');
      if (national) lengths = parseLengths(national);
    }

    territories.push({
      id,
      countryCode,
      nationalPrefix,
      mainCountryForCode,
      formats,
      mobileExample,
      fixedLineExample,
      lengths,
    });
  }

  return territories;
}

// --- Format Selection ---

/**
 * Select the best format for a territory (mobile-first).
 * Returns { pattern, format } or null.
 */
function selectFormat(territory, formatIndex) {
  let { formats } = territory;

  // Inherit from main country for this dial code if no local formats
  if (formats.length === 0) {
    const donor = formatIndex.get(territory.countryCode);
    if (donor) formats = donor.formats;
  }

  if (formats.length === 0) return null;

  const candidates = formats.filter((f) => f.intlFormat !== 'NA' && f.format);

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Use mobile example number to pick the matching format via leadingDigits
  const example = territory.mobileExample;
  if (example) {
    for (const fmt of candidates) {
      if (fmt.leadingDigits.length > 0) {
        try {
          const re = new RegExp('^(?:' + fmt.leadingDigits[0] + ')');
          if (re.test(example)) return fmt;
        } catch {
          // malformed regex, skip
        }
      }
    }
  }

  return candidates[candidates.length - 1];
}

/**
 * Build an index: dialCode → main territory (with formats).
 * Used for format inheritance by territories without their own formats.
 */
function buildFormatIndex(territories) {
  const index = new Map();
  for (const t of territories) {
    if (t.mainCountryForCode && t.formats.length > 0) {
      index.set(t.countryCode, t);
    }
  }
  for (const t of territories) {
    if (!index.has(t.countryCode) && t.formats.length > 0) {
      index.set(t.countryCode, t);
    }
  }
  return index;
}

// --- Priority Assignment ---

function assignPriorities(entries, mainCountryCodes) {
  for (const [, group] of groupByDialCode(entries)) {
    if (group.length === 1) {
      group[0].pri = 0;
      continue;
    }

    const mainEntry = group.find((e) => mainCountryCodes.has(e.c));

    if (mainEntry) {
      mainEntry.pri = 0;
      const rest = group
        .filter((e) => e !== mainEntry)
        .sort((a, b) => a.c.localeCompare(b.c));
      let priority = 1;
      for (const entry of rest) {
        entry.pri = priority++;
      }
    } else {
      group.sort((a, b) => a.c.localeCompare(b.c));
      for (let i = 0; i < group.length; i++) {
        group[i].pri = i;
      }
    }
  }
}

// --- Verification ---

export function verify(data, jsonStr) {
  const issues = [];

  console.log(`\nTotal countries: ${data.length}`);

  const checks = [
    { c: 'US', d: '1', p: '1', min: 10, max: 10, dp: undefined },
    { c: 'GB', d: '44', p: '0', min: 9, max: 10, dp: 1 },
  ];
  for (const check of checks) {
    const entry = data.find((e) => e.c === check.c);
    if (!entry) {
      issues.push(`Missing ${check.c}`);
      continue;
    }
    if (entry.d !== check.d) issues.push(`${check.c} dialCode: got ${entry.d}, expected ${check.d}`);
    if (entry.p !== check.p) issues.push(`${check.c} prefix: got ${entry.p}, expected ${check.p}`);
    if (entry.min !== check.min) issues.push(`${check.c} min: got ${entry.min}, expected ${check.min}`);
    if (entry.max !== check.max) issues.push(`${check.c} max: got ${entry.max}, expected ${check.max}`);
    if (entry.dp !== check.dp) issues.push(`${check.c} dp: got ${entry.dp}, expected ${check.dp}`);
  }

  for (const [dialCode, group] of groupByDialCode(data)) {
    const zeros = group.filter((e) => e.pri === 0);
    if (zeros.length !== 1) {
      issues.push(`Dial code +${dialCode}: ${zeros.length} entries with pri=0 (expected 1)`);
    }
  }

  for (const entry of data) {
    if (!entry.c || !entry.n || !entry.d || entry.min == null || entry.max == null || entry.pri == null) {
      issues.push(`${entry.c}: missing required field`);
    }
    if (entry.min > entry.max) {
      issues.push(`${entry.c}: min (${entry.min}) > max (${entry.max})`);
    }
    if (entry.l && (entry.l[0] !== entry.min || entry.l.at(-1) !== entry.max || entry.l.some((n, i) => !Number.isInteger(n) || n < 1 || (i > 0 && n <= entry.l[i - 1])))) {
      issues.push(`${entry.c}: invalid possible lengths`);
    }
    if (entry.ex && (entry.ex.length < entry.min || entry.ex.length > entry.max || (entry.l && !entry.l.includes(entry.ex.length)))) {
      issues.push(`${entry.c}: example does not match possible lengths`);
    }
    if (entry.f && !/^[X \-]+$/.test(entry.f)) {
      issues.push(`${entry.c}: invalid format mask chars: "${entry.f}"`);
    }
  }

  const areaOwners = new Map();
  for (const entry of data) {
    const codes = entry.ac ? decodeAreaCodes(entry.ac) : [];
    if (entry.d === NANP_DIAL_CODE && codes.length === 0) issues.push(`${entry.c}: no NANP area codes`);
    for (const code of codes) {
      if (entry.d !== NANP_DIAL_CODE || !/^[2-9]\d\d$/.test(code)) issues.push(`${entry.c}: invalid area code ${code}`);
      if (areaOwners.has(code)) issues.push(`Area code ${code}: claimed by ${areaOwners.get(code)} and ${entry.c}`);
      areaOwners.set(code, entry.c);
    }
  }
  for (const [code, c] of [['212', 'US'], ['236', 'CA'], ['264', 'AI'], ['787', 'PR']]) {
    if (areaOwners.get(code) !== c) issues.push(`Area code ${code}: got ${areaOwners.get(code)}, expected ${c}`);
  }

  const gzipped = gzipSync(jsonStr);
  console.log(`File size: ${(jsonStr.length / 1024).toFixed(1)}KB raw, ${(gzipped.length / 1024).toFixed(1)}KB gzipped`);

  if (issues.length > 0) {
    console.log('\nVerification issues:');
    for (const issue of issues) console.log(`  ⚠ ${issue}`);
    throw new Error(`Country data verification failed: ${issues.length} issue(s)`);
  } else {
    console.log('Verification: all checks passed.');
  }

  console.log('\nSample entries:');
  for (const code of ['US', 'CA', 'GB', 'DE', 'JP', 'AU', 'BR', 'IN']) {
    const entry = data.find((e) => e.c === code);
    if (entry) console.log(`  ${JSON.stringify(entry)}`);
  }
}

// --- Main ---

async function main() {
  const xml = await downloadMetadata();

  console.log('Parsing metadata...');
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  const territories = extractTerritories(dom.window.document);
  console.log(`Extracted ${territories.length} territories.`);
  const { byTerritory: areaCodes, shared } = deriveAreaCodes(
    dom.window.document.querySelectorAll(`territory[countryCode="${NANP_DIAL_CODE}"]`),
  );
  console.log(`NANP area codes: ${[...areaCodes.values()].flat().length} across ${areaCodes.size} countries; shared by several (left unmapped): ${shared.join(' ')}`);

  const formatIndex = buildFormatIndex(territories);
  const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });

  // Collect mainCountryForCode flags into a Set for assignPriorities
  const mainCountryCodes = new Set(
    territories.filter((t) => t.mainCountryForCode).map((t) => t.id),
  );

  const entries = [];
  const warnings = [];

  for (const t of territories) {
    let name;
    try {
      name = displayNames.of(t.id);
    } catch {
      name = t.id;
      warnings.push(`Could not resolve name for ${t.id}, using ISO code`);
    }

    const selectedFormat = selectFormat(t, formatIndex);
    let mask = null;
    if (selectedFormat) {
      const example = t.mobileExample || t.fixedLineExample;
      // Prefer intlFormat when available (e.g. Argentina drops its literal national "15" mobile prefix)
      const fmtStr = selectedFormat.intlFormat || selectedFormat.format;
      mask = convertToMask(selectedFormat.pattern, fmtStr, example);
    }

    // Derive displayPrefix flag: check if the selected format's
    // nationalPrefixFormattingRule contains $NP (national prefix marker)
    const npfRule = selectedFormat?.nationalPrefixFormattingRule || null;
    const displayPrefix = (npfRule && npfRule.includes('$NP')) ? 1 : undefined;

    // Example national number (mobile preferred, fallback to fixedLine)
    const exampleNumber = t.mobileExample || t.fixedLineExample || null;

    let min, max;
    if (t.lengths.length > 0) {
      min = Math.min(...t.lengths);
      max = Math.max(...t.lengths);
    } else if (mask) {
      const xCount = (mask.match(/X/g) || []).length;
      min = xCount;
      max = xCount;
    } else {
      min = 4;
      max = 15;
      warnings.push(`${t.id}: no length data, using fallback 4-15`);
    }

    const lengths = [...new Set(t.lengths)].sort((a, b) => a - b);
    entries.push({
      c: t.id,
      n: name,
      d: t.countryCode,
      f: mask,
      p: t.nationalPrefix,
      min,
      max,
      ...(lengths.length && lengths.length !== max - min + 1 ? { l: lengths } : {}),
      pri: 0,
      ...(displayPrefix ? { dp: displayPrefix } : {}),
      ...(exampleNumber ? { ex: exampleNumber } : {}),
      ...(areaCodes.has(t.id) ? { ac: encodeAreaCodes(areaCodes.get(t.id)) } : {}),
    });
  }

  assignPriorities(entries, mainCountryCodes);
  entries.sort((a, b) => a.n.localeCompare(b.n, 'en'));

  const json = JSON.stringify(entries, null, 2);
  // Validate before writing so a bad upstream snapshot cannot overwrite good data.
  verify(entries, json);
  const source = JSON.stringify({
    url: process.argv.includes('--local') ? null : METADATA_URL,
    revision: process.argv.includes('--local') ? null : METADATA_REVISION,
    sha256: createHash('sha256').update(xml).digest('hex'),
  }, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(OUTPUT_PATH, 'utf8') !== json + '\n' || readFileSync(SOURCE_PATH, 'utf8') !== source) {
      throw new Error('Generated metadata differs. Run npm run generate-data with Node 24 and review the diff.');
    }
  } else {
    writeFileSync(OUTPUT_PATH, json + '\n', 'utf-8');
    writeFileSync(SOURCE_PATH, source, 'utf-8');
    console.log(`\nWrote ${OUTPUT_PATH.pathname}`);
  }

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of warnings) console.log(`  ⚠ ${w}`);
  }

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
