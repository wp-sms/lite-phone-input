[Home](../README.md) > Advanced Topics

# Advanced Topics

## SSR Safety

lite-phone-input is SSR-safe. The vanilla `PhoneInput` class guards all browser API calls behind a `typeof window !== 'undefined'` check. The React and Preact adapters mount the widget inside a `useEffect`, which only runs in the browser.

The React export includes a client boundary for Next.js App Router. Rendering on the server produces an empty wrapper; the interactive input is created after mount. Use a Client Component for callbacks and refs.

If you want to lazy-load the component client-side only:

```tsx
// Inside a Client Component
'use client';

import dynamic from 'next/dynamic';

const PhoneInput = dynamic(
  () => import('lite-phone-input/react').then((m) => m.PhoneInput),
  { ssr: false }
);
```

## RTL Support

The phone input automatically uses `dir="ltr"` on the `<input>` element, ensuring digits display correctly in RTL page layouts.

The rest of the widget (container, trigger, dropdown) inherits the page's direction. No additional configuration is needed.

```html
<!-- Works correctly in RTL pages -->
<html dir="rtl" lang="ar">
  <body>
    <div id="phone"></div>
  </body>
</html>
```

## Locale / i18n

Use the `locale` option to display country names in the user's language:

```js
PhoneInput.mount(el, {
  defaultCountry: 'US',
  locale: 'fr',  // French country names in the dropdown
});
```

This uses `Intl.DisplayNames` with `{ type: 'region' }` to translate country names, sort the dropdown alphabetically for that locale, and localize the trigger button's `aria-label`. Falls back to English if the locale is not supported.

To translate UI labels (`"Search..."`, `"Close country selector"`, `"No countries found"`, etc.), pass the `labels` option:

```js
PhoneInput.mount(el, {
  defaultCountry: 'FR',
  locale: 'fr',
  labels: {
    selectCountry: 'Choisir le pays',
    searchPlaceholder: 'Rechercher...',
    searchLabel: 'Rechercher un pays',
    countriesListLabel: 'Pays',
    close: 'Fermer le sélecteur de pays',
    noResults: 'Aucun pays trouvé',
    resultsCount: (n) => `${n} ${n === 1 ? 'résultat' : 'résultats'}`,
  },
});
```

## Dropdown Portal

By default, the dropdown is appended to `document.body`. This avoids z-index stacking context issues with modals, popovers, and overflow-hidden containers.

To change the portal target:

```js
PhoneInput.mount(el, {
  defaultCountry: 'US',
  dropdownContainer: document.getElementById('my-container'),
});
```

When using a portal container (including the default `document.body`), the dropdown uses `position: fixed` to stay aligned with the trigger regardless of scroll position.
It closes when the page or a scrolling ancestor of the field scrolls, since it would otherwise drift away from the field.

### Inline list

Set `dropdownContainer: 'inline'` to render the list inside the field's own `.lpi` wrapper instead (`position: absolute`), so it scrolls along with the field. Use this inside dialogs that use `transform` or `overflow: hidden`, where a `position: fixed` list would be misplaced or clipped.

```js
// Vanilla
PhoneInput.mount(el, { defaultCountry: 'US', dropdownContainer: 'inline' });
```

```jsx
// React / Preact
<PhoneInput defaultCountry="US" dropdownContainer="inline" />
```

An inline list:

- stays open when a scrolling container (for example a modal body) or the page scrolls;
- opens below the field when it fits within the visible part of its scrolling containers, otherwise on the side with more room, shrinking to fit (but not below 150px).

## Dynamic Options

Use `setOptions()` (vanilla) or just change props (React/Preact) to update the widget without remounting:

```js
// Vanilla
phone.setOptions({
  disabled: true,
  separateDialCode: false,
  allowedCountries: ['US', 'CA'],
  locale: 'fr',
});
```

```jsx
// React — just change props
<PhoneInput
  defaultCountry="US"
  disabled={isDisabled}
  separateDialCode={showDialCode}
  allowedCountries={filteredCountries}
/>
```

### Dynamically updatable options

`disabled`, `allowedCountries`, `excludedCountries`, `preferredCountries`, `allowDropdown`, `formatAsYouType`, `strict`, `separateDialCode`, `nationalMode`, `placeholder`, `locale`, `showFlags`, `renderFlag`, `labels`, `containerClass`, `dropdownContainer`

Changing `dropdownContainer` closes an open list; it opens in the new container next time.

Other configuration options are intended for mount time. React/Preact callbacks always use the latest props. Vanilla `inputAttributes` can also be replaced through `setOptions()`.

## Input and Paste Handling

Typed values, browser input replacements, paste, and `setValue()` share international-prefix parsing. Leading/trailing whitespace is ignored and supported non-ASCII numerals are normalized. A leading `+` or `00` selects the matching allowed country.

Pasting an international number replaces the complete phone value. Pasting local digits replaces the current selection, or inserts at the cursor. Full replacements, pasted values, and explicit international numbers are not truncated; excess digits remain available for correction and fail validation.

Unknown or disallowed international numbers retain their normalized `+…` value and return `invalid_country`. Changing country filters reparses that value rather than silently changing its dial code. Country filters must leave at least one supported country; otherwise mount or `setOptions()` throws a `RangeError` without modifying an existing instance.

Geo-IP can choose the initial country only before initial values, explicit API changes, or user interaction establish a preference.

## Shared Dial Codes

Several countries share dial codes (e.g., `+1` is used by the US, Canada, and 23 Caribbean and Pacific countries and territories). lite-phone-input resolves them in two steps:

- **Area codes (+1 only).** Each North American Numbering Plan area code belongs to one country, so once three digits follow `+1` the area code decides: `+1 236` is Canada, `+1 264` Anguilla, `+1 212` the US. This also applies to national numbers typed with a separate dial code or in national mode.
- **Priority.** Each country has a `priority` field (0 = main country for that dial code). Until an area code decides, the selected country is kept if it shares the dial code; otherwise the priority-0 country is used (the US for `+1`).

When a user pastes `+12368791999`:
1. The dial code `1` is detected
2. Area code `236` belongs to Canada, so CA is selected
3. `2368791999` is extracted as the national number

Area codes shared by every +1 country (toll-free `800`/`833`/`844`/`855`/`866`/`877`/`888`, personal `5XX`, premium `900`) never pick a country: the current +1 country stays selected, otherwise the US. So does an area code the bundled data does not know yet, such as one assigned after its libphonenumber revision.

The area codes are derived from the same pinned libphonenumber metadata as the rest of the country data (see `npm run generate-data`), so updating that revision refreshes them. Area codes are only used for `+1`; other shared dial codes such as `+44` and `+7` still use priority alone.

## National Prefix Stripping

Some countries have a national trunk prefix (e.g., `0` in the UK, `1` in the US). When the user types the national prefix at the start of the input, it's automatically stripped:

```
UK (national prefix: "0"):
  User types: "02071234567" → stored as "2071234567"

India (national prefix: "0"):
  User types: "09876543210" → stored as "9876543210"
```

The stripping only occurs when:
1. The digits start with the country's national prefix
2. There are digits remaining after stripping (prevents stripping "0" from "0")

## Bundle Sizes

The library is split into subpath exports. Your bundler only includes what you import:

| Import | Contents | Approximate gzipped size |
|---|---|---|
| `lite-phone-input` | Core utilities + country data | ~7.4KB |
| `lite-phone-input/vanilla` | PhoneInput class + core | ~12.1KB |
| `lite-phone-input/react` | React adapter + core | ~17KB |
| `lite-phone-input/preact` | Preact adapter + core | ~17KB |
| `lite-phone-input/styles` | CSS stylesheet | ~1.3KB |

These are gzip sizes of the built ESM files; bundler minification/tree shaking can reduce them further. The standalone minified browser build is approximately 12.4KB gzipped. Framework peer dependencies are excluded. The core country data accounts for much of the bundle.

---

## See also

- [API Reference](api-reference.md) — all options and methods
- [Styling & Theming](styling.md) — CSS variables, mobile fullscreen
- [Accessibility](accessibility.md) — keyboard navigation, ARIA patterns
- [Core Utilities](core-utilities.md) — `normalizeNumerals`, `extractDigits`
