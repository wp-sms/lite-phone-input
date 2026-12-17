/** ISO 3166-1 alpha-2 country code (uppercase) */
export type CountryCode = string;

/** Country data as stored in phone-countries.json */
export interface CountryData {
  /** ISO 3166-1 alpha-2 code */
  c: string;
  /** English country name */
  n: string;
  /** Dial code without + */
  d: string;
  /** Format mask (X = digit) */
  f: string | null;
  /** National prefix (e.g., "0") or null */
  p: string | null;
  /** Minimum national number digit count */
  min: number;
  /** Maximum national number digit count */
  max: number;
  /** Exact possible lengths when the range has gaps. */
  l?: number[];
  /** Priority for shared dial codes (0 = main) */
  pri: number;
  /** 1 if national prefix displayed in national format */
  dp?: number;
  /** Example national number (mobile preferred) */
  ex?: string | null;
  /** NANP area codes only this country uses, as base64 of a bitmap: bit n (LSB first) marks code 200 + n */
  ac?: string;
}

/** Processed country object used at runtime */
export interface Country {
  code: CountryCode;
  name: string;
  dialCode: string;
  format: string | null;
  nationalPrefix: string | null;
  minLength: number;
  maxLength: number;
  possibleLengths?: number[];
  priority: number;
  displayNationalPrefix: boolean;
  exampleNumber: string | null;
  /** Area codes that identify this country among those sharing its dial code (NANP only). */
  areaCodes?: string[];
}

export interface ValidationResult {
  valid: boolean;
  reason?: 'too_short' | 'too_long' | 'invalid_length' | 'invalid_country';
  minDigits: number;
  maxDigits: number;
  currentDigits: number;
}

export interface ParsedPhone {
  e164: string;
  country: Country | null;
  nationalNumber: string;
  valid: boolean;
  validation: ValidationResult;
}

export interface PhoneInputLabels {
  /** Trigger button and dialog accessible label (default: 'Select country') */
  selectCountry?: string;
  /** Search input placeholder (default: 'Search...') */
  searchPlaceholder?: string;
  /** Search input accessible label (default: 'Search countries') */
  searchLabel?: string;
  /** Country listbox accessible label (default: 'Countries') */
  countriesListLabel?: string;
  /** Close button accessible label (default: 'Close country selector') */
  close?: string;
  /** Empty state message when search has no matches (default: 'No countries found') */
  noResults?: string;
  /** Screen reader live region formatter for search results count */
  resultsCount?: (count: number) => string;
}

export interface PhoneInputOptions {
  defaultCountry?: string;
  allowedCountries?: string[];
  excludedCountries?: string[];
  preferredCountries?: string[];
  allowDropdown?: boolean;
  formatAsYouType?: boolean;
  strict?: boolean;
  separateDialCode?: boolean;
  nationalMode?: boolean;
  placeholder?: string | 'auto';
  disabled?: boolean;
  locale?: string;
  /** Show country flags in the trigger and dropdown (default `true`). */
  showFlags?: boolean;
  renderFlag?: (countryCode: string) => string | Node;
  /** Override UI and accessible labels for localization. */
  labels?: PhoneInputLabels;
  hiddenInput?: { phone?: string; country?: string };
  inputAttributes?: Record<string, string>;
  initialValue?: string;
  containerClass?: string;
  /** Element to portal the country list into (default `document.body`), or `'inline'` to render it inside the field's `.lpi`. */
  dropdownContainer?: HTMLElement | 'inline';
  geoIpLookup?: (callback: (countryCode: string | null) => void) => void;

  onChange?: (e164: string, country: Country, validation: ValidationResult) => void;
  onCountryChange?: (country: Country) => void;
  onValidationChange?: (validation: ValidationResult) => void;
  onDropdownOpen?: () => void;
  onDropdownClose?: () => void;
}
