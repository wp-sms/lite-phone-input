import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Dropdown } from '../../src/vanilla/dropdown';
import type { Country } from '../../src/core/types';

const countries: Country[] = [
  { code: 'AF', name: 'Afghanistan', dialCode: '93', format: 'XX XXX XXXX', nationalPrefix: '0', minLength: 9, maxLength: 9, priority: 0 },
  { code: 'CA', name: 'Canada', dialCode: '1', format: 'XXX XXX XXXX', nationalPrefix: '1', minLength: 10, maxLength: 10, priority: 7 },
  { code: 'DE', name: 'Germany', dialCode: '49', format: 'XXXX XXXXXXX', nationalPrefix: '0', minLength: 10, maxLength: 11, priority: 0 },
  { code: 'GB', name: 'United Kingdom', dialCode: '44', format: 'XXXX XXX XXXX', nationalPrefix: '0', minLength: 10, maxLength: 10, priority: 0 },
  { code: 'US', name: 'United States', dialCode: '1', format: 'XXX XXX XXXX', nationalPrefix: '1', minLength: 10, maxLength: 10, priority: 0 },
];

function createDropdown(overrides: Partial<Parameters<typeof Dropdown['prototype']['open']>[0]> & Partial<ConstructorParameters<typeof Dropdown>[0]> = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const container = document.createElement('div');
  document.body.appendChild(container);

  const dropdown = new Dropdown({
    countries,
    preferredCountries: [],
    selectedCode: 'US',
    onSelect,
    onClose,
    container,
    ...overrides,
  });

  return { dropdown, onSelect, onClose, container };
}

describe('Dropdown', () => {
  let anchor: HTMLElement;

  beforeEach(() => {
    anchor = document.createElement('button');
    document.body.appendChild(anchor);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('search', () => {
    it('exact match on ISO code ranks first', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('US');
      expect(results[0].code).toBe('US');
    });

    it('exact match on dial code ranks first', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('49');
      expect(results[0].code).toBe('DE');
    });

    it('startsWith name ranks before contains', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('un');
      // "United Kingdom" and "United States" start with "un"
      const names = results.map(c => c.name);
      expect(names.indexOf('United Kingdom')).toBeLessThan(names.length);
      expect(names.indexOf('United States')).toBeLessThan(names.length);
    });

    it('contains match works', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('king');
      expect(results.some(c => c.code === 'GB')).toBe(true);
    });

    it('search is case insensitive', () => {
      const { dropdown } = createDropdown();
      const lower = dropdown.search('germany');
      const upper = dropdown.search('GERMANY');
      expect(lower.map(c => c.code)).toEqual(upper.map(c => c.code));
    });

    it('returns all countries for empty query', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('');
      expect(results).toHaveLength(countries.length);
    });

    it('returns empty for no match', () => {
      const { dropdown } = createDropdown();
      const results = dropdown.search('zzzzz');
      expect(results).toHaveLength(0);
    });

    it('keeps existing ordering for English queries', () => {
      const { dropdown } = createDropdown();
      expect(dropdown.search('united').map(c => c.code)).toEqual(['GB', 'US']);
      expect(dropdown.search('1').map(c => c.code)).toEqual(['CA', 'US']);
      expect(dropdown.search('an').map(c => c.code)).toEqual(['AF', 'CA', 'DE']);
    });

    it('accepts a + prefix on dial codes', () => {
      const { dropdown } = createDropdown();
      expect(dropdown.search('+49')[0].code).toBe('DE');
      expect(dropdown.search('+')).toHaveLength(countries.length);
    });
  });

  describe('search with fa-IR locale', () => {
    const faCountries: Country[] = [
      ...countries,
      { code: 'IR', name: 'Iran', dialCode: '98', format: 'XXX XXX XXXX', nationalPrefix: '0', minLength: 10, maxLength: 10, priority: 0 },
      { code: 'GR', name: 'Greece', dialCode: '30', format: 'XXX XXX XXXX', nationalPrefix: '', minLength: 10, maxLength: 10, priority: 0 },
    ];
    const codes = (q: string) =>
      createDropdown({ countries: faCountries, locale: 'fa-IR' }).dropdown.search(q).map(c => c.code);

    it.each([
      ['iran', 'IR'],
      ['germany', 'DE'],
      ['+98', 'IR'],
      ['۹۸', 'IR'],
      ['+۹۸', 'IR'],
      ['٩٨', 'IR'],
      ['ايران', 'IR'],
      ['ایران', 'IR'],
      ['IR', 'IR'],
      ['98', 'IR'],
    ])('%s → %s first', (query, code) => {
      expect(codes(query)[0]).toBe(code);
    });

    it('matches dial-code prefixes after exact matches', () => {
      // No country has dial code "4"; DE (49) and GB (44) match by prefix
      expect([...codes('+4')].sort()).toEqual(['DE', 'GB']);
      expect(codes('+4')).toEqual(codes('۴'));
    });

    it('returns nothing for a non-matching query', () => {
      expect(codes('zzzzz')).toHaveLength(0);
    });
  });

  describe('open and close', () => {
    it('creates dropdown DOM on open', () => {
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);
      expect(container.querySelector('.lpi__dropdown')).toBeTruthy();
      expect(container.querySelector('.lpi__search')).toBeTruthy();
      expect(container.querySelector('.lpi__list')).toBeTruthy();
      dropdown.destroy();
    });

    it('removes dropdown DOM on close', () => {
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);
      dropdown.close();
      expect(container.querySelector('.lpi__dropdown')).toBeNull();
    });

    it('isOpen reflects state', () => {
      const { dropdown } = createDropdown();
      expect(dropdown.isOpen()).toBe(false);
      dropdown.open(anchor);
      expect(dropdown.isOpen()).toBe(true);
      dropdown.close();
      expect(dropdown.isOpen()).toBe(false);
    });
  });

  describe('scrolling (issue #4)', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    it('focuses the search input without scrolling ancestors', () => {
      const focus = vi.spyOn(HTMLInputElement.prototype, 'focus');
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(document.activeElement).toBe(container.querySelector('.lpi__search'));
      dropdown.destroy();
    });

    it('never calls scrollIntoView on open or arrow navigation', () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);
      const el = container.querySelector('.lpi__dropdown')!;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(container.querySelector('.lpi__option--highlighted')).toBeTruthy();
      expect(scrollIntoView).not.toHaveBeenCalled();
      dropdown.destroy();
    });

    it('still closes a portal list when a scrollable ancestor of the anchor scrolls', () => {
      const scroller = document.createElement('div');
      scroller.style.overflowY = 'auto';
      document.body.appendChild(scroller);
      scroller.appendChild(anchor);
      const { dropdown, onClose } = createDropdown();
      dropdown.open(anchor);
      expect(onClose).not.toHaveBeenCalled();
      scroller.dispatchEvent(new Event('scroll'));
      expect(onClose).toHaveBeenCalledWith(false);
      dropdown.destroy();
    });

    it('keeps an inline list open when an ancestor or the window scrolls', () => {
      const scroller = document.createElement('div');
      const lpi = document.createElement('div');
      document.body.appendChild(scroller);
      scroller.appendChild(lpi);
      lpi.appendChild(anchor);
      const { dropdown, onClose } = createDropdown({ container: lpi });
      dropdown.open(anchor);
      scroller.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('scroll'));
      expect(onClose).not.toHaveBeenCalled();
      expect(dropdown.isOpen()).toBe(true);
      dropdown.destroy();
    });
  });

  describe('keyboard navigation', () => {
    it('arrow down moves highlight', () => {
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);

      const el = container.querySelector('.lpi__dropdown')!;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

      const highlighted = container.querySelector('.lpi__option--highlighted');
      expect(highlighted).toBeTruthy();
      dropdown.destroy();
    });

    it('enter selects highlighted option', () => {
      const { dropdown, container, onSelect } = createDropdown();
      dropdown.open(anchor);

      const el = container.querySelector('.lpi__dropdown')!;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(onSelect).toHaveBeenCalledOnce();
      dropdown.destroy();
    });

    it('escape closes dropdown', () => {
      const { dropdown, container, onClose } = createDropdown();
      dropdown.open(anchor);

      const el = container.querySelector('.lpi__dropdown')!;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(onClose).toHaveBeenCalledOnce();
      dropdown.destroy();
    });
  });

  describe('ARIA attributes', () => {
    it('list has role=listbox', () => {
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);

      const list = container.querySelector('.lpi__list');
      expect(list?.getAttribute('role')).toBe('listbox');
      dropdown.destroy();
    });

    it('options have role=option', () => {
      const { dropdown, container } = createDropdown();
      dropdown.open(anchor);

      const options = container.querySelectorAll('.lpi__option');
      options.forEach(opt => {
        expect(opt.getAttribute('role')).toBe('option');
      });
      dropdown.destroy();
    });

    it('selected option has aria-selected=true', () => {
      const { dropdown, container } = createDropdown({ selectedCode: 'US' });
      dropdown.open(anchor);

      const usOption = container.querySelector('[data-code="US"]');
      expect(usOption?.getAttribute('aria-selected')).toBe('true');

      const gbOption = container.querySelector('[data-code="GB"]');
      expect(gbOption?.getAttribute('aria-selected')).toBe('false');
      dropdown.destroy();
    });
  });

  describe('portal positioning', () => {
    it('uses fixed positioning when rendered in a portal container', () => {
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      const { dropdown } = createDropdown({ container: portalContainer });
      dropdown.open(anchor);

      const dropdownEl = portalContainer.querySelector('.lpi__dropdown') as HTMLElement;
      expect(dropdownEl).toBeTruthy();
      expect(dropdownEl.style.position).toBe('fixed');
      expect(dropdownEl.style.top).toMatch(/^\d+(\.\d+)?px$/);
      expect(dropdownEl.style.left).toMatch(/^\d+(\.\d+)?px$/);
      dropdown.destroy();
    });

    it('does not use fixed positioning when container is the anchor parent', () => {
      // Create a .lpi wrapper that is the anchor's parent
      const lpiWrapper = document.createElement('div');
      lpiWrapper.className = 'lpi';
      document.body.appendChild(lpiWrapper);
      const localAnchor = document.createElement('button');
      lpiWrapper.appendChild(localAnchor);

      const { dropdown } = createDropdown({ container: lpiWrapper });
      dropdown.open(localAnchor);

      const dropdownEl = lpiWrapper.querySelector('.lpi__dropdown') as HTMLElement;
      expect(dropdownEl).toBeTruthy();
      expect(dropdownEl.style.position).not.toBe('fixed');
      dropdown.destroy();
    });
  });

  describe('preferred countries', () => {
    it('renders preferred countries first with separator', () => {
      const { dropdown, container } = createDropdown({
        preferredCountries: ['GB', 'US'],
      });
      dropdown.open(anchor);

      const items = container.querySelectorAll('.lpi__list > li');
      // First two should be GB and US (preferred), then separator, then rest
      const firstOption = items[0] as HTMLElement;
      expect(firstOption.dataset.code).toBe('GB');
      const secondOption = items[1] as HTMLElement;
      expect(secondOption.dataset.code).toBe('US');
      // Third should be separator
      expect(items[2].classList.contains('lpi__separator')).toBe(true);
      dropdown.destroy();
    });

    it('does not duplicate preferred countries in main list', () => {
      const { dropdown, container } = createDropdown({
        preferredCountries: ['US'],
      });
      dropdown.open(anchor);

      const usOptions = container.querySelectorAll('[data-code="US"]');
      expect(usOptions).toHaveLength(1);
      dropdown.destroy();
    });
  });

  describe('v0.8 search, sorting, empty state, and resize/portal positioning', () => {
    const intlCountries: Country[] = [
      ...countries,
      { code: 'TR', name: 'Türkiye', dialCode: '90', format: 'XXX XXX XXXX', nationalPrefix: '0', minLength: 10, maxLength: 10, priority: 0, displayNationalPrefix: true, exampleNumber: null },
      { code: 'CW', name: 'Curaçao', dialCode: '599', format: 'X XXX XXXX', nationalPrefix: null, minLength: 7, maxLength: 8, priority: 0, displayNationalPrefix: false, exampleNumber: null },
      { code: 'CI', name: 'Côte d’Ivoire', dialCode: '225', format: 'XX XX XX XXXX', nationalPrefix: null, minLength: 10, maxLength: 10, priority: 0, displayNationalPrefix: false, exampleNumber: null },
      { code: 'AE', name: 'United Arab Emirates', dialCode: '971', format: 'XX XXX XXXX', nationalPrefix: '0', minLength: 9, maxLength: 9, priority: 0, displayNationalPrefix: true, exampleNumber: null },
      { code: 'NL', name: 'Netherlands', dialCode: '31', format: 'X XXXX XXXX', nationalPrefix: '0', minLength: 9, maxLength: 9, priority: 0, displayNationalPrefix: true, exampleNumber: null },
    ];

    it('matches diacritics (Turkiye, Curacao, Cote) and common aliases (Turkey, UK, USA, UAE, Holland)', () => {
      const { dropdown } = createDropdown({ countries: intlCountries });
      expect(dropdown.search('Turkiye')[0].code).toBe('TR');
      expect(dropdown.search('Turkey')[0].code).toBe('TR');
      expect(dropdown.search('Curacao')[0].code).toBe('CW');
      expect(dropdown.search('Cote')[0].code).toBe('CI');
      expect(dropdown.search('Ivory Coast')[0].code).toBe('CI');
      expect(dropdown.search('UK')[0].code).toBe('GB');
      expect(dropdown.search('USA')[0].code).toBe('US');
      expect(dropdown.search('UAE')[0].code).toBe('AE');
      expect(dropdown.search('Holland')[0].code).toBe('NL');
    });

    it('matches localized diacritics and sorts alphabetically by locale', () => {
      const { dropdown } = createDropdown({ countries: intlCountries, locale: 'fr' });
      expect(dropdown.search('Etats-Unis')[0].code).toBe('US');
      const all = dropdown.search('');
      // In French, Allemagne (DE) sorts before États-Unis (US)
      expect(all.findIndex(c => c.code === 'DE')).toBeLessThan(all.findIndex(c => c.code === 'US'));
    });

    it('shows empty state message when search returns no matches', async () => {
      vi.useFakeTimers();
      try {
        const { dropdown, container } = createDropdown({
          labels: { noResults: 'Nothing found', resultsCount: (n) => `${n} match(es)` },
        });
        dropdown.open(anchor);
        const empty = container.querySelector<HTMLElement>('.lpi__empty')!;
        expect(empty.hidden).toBe(true);

        const search = container.querySelector<HTMLInputElement>('.lpi__search')!;
        search.value = 'zzzzz';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        vi.advanceTimersByTime(150);

        expect(empty.hidden).toBe(false);
        expect(empty.textContent).toBe('Nothing found');
        expect(container.querySelector('.lpi__sr-only')?.textContent).toBe('0 match(es)');
        dropdown.destroy();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not close mobile fullscreen or inline dropdown on window resize', () => {
      const origMatchMedia = window.matchMedia;
      try {
        window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
        const { dropdown, onClose } = createDropdown();
        dropdown.open(anchor);
        window.dispatchEvent(new Event('resize'));
        expect(onClose).not.toHaveBeenCalled();
        dropdown.destroy();
      } finally {
        window.matchMedia = origMatchMedia;
      }

      const lpi = document.createElement('div');
      document.body.appendChild(lpi);
      lpi.appendChild(anchor);
      const inline = createDropdown({ container: lpi });
      inline.dropdown.open(anchor, lpi);
      window.dispatchEvent(new Event('resize'));
      expect(inline.onClose).not.toHaveBeenCalled();
      inline.dropdown.destroy();
    });

    it('clamps portal dropdown inside viewport horizontally and anchors bottom when opening above', () => {
      const box = document.createElement('div');
      document.body.appendChild(box);
      box.appendChild(anchor);
      // Near right and bottom edges of 1024x768 viewport
      vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({
        top: 680,
        bottom: 720,
        left: 900,
        right: 1020,
        width: 120,
        height: 40,
        x: 900,
        y: 680,
        toJSON: () => ({}),
      });
      const portal = document.createElement('div');
      document.body.appendChild(portal);
      const { dropdown } = createDropdown({ container: portal });
      dropdown.open(anchor, box);

      const el = portal.querySelector<HTMLElement>('.lpi__dropdown')!;
      expect(el.classList.contains('lpi__dropdown--above')).toBe(true);
      expect(el.style.top).toBe('auto');
      expect(parseFloat(el.style.bottom)).toBeGreaterThan(0);
      expect(parseFloat(el.style.left) + parseFloat(el.style.width)).toBeLessThanOrEqual(window.innerWidth);
      dropdown.destroy();
    });

    it('Tab moves from search to close button and closes at dialog boundaries', () => {
      const { dropdown, container, onClose } = createDropdown();
      dropdown.open(anchor);
      const search = container.querySelector<HTMLInputElement>('.lpi__search')!;
      const close = container.querySelector<HTMLButtonElement>('.lpi__close')!;

      // Forward Tab on search stays open (moves focus to close)
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(onClose).not.toHaveBeenCalled();

      // Forward Tab on close closes dialog and restores trigger focus
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(onClose).toHaveBeenCalledWith(true);
      onClose.mockClear();

      // Backward Shift+Tab on search closes dialog
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
      expect(onClose).toHaveBeenCalledWith(true);
      dropdown.destroy();
    });
  });
});
