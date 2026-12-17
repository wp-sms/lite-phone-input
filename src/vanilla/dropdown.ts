import type { Country, PhoneInputLabels } from '../core/types';
import { getFlag } from '../core/countries';
import { normalizeNumerals } from '../core/format';

export interface DropdownOptions {
  countries: Country[];
  preferredCountries: string[];
  selectedCode: string;
  locale?: string;
  showFlags?: boolean;
  renderFlag?: (countryCode: string) => string | Node;
  labels?: PhoneInputLabels;
  onSelect: (country: Country) => void;
  onClose: (restoreFocus?: boolean) => void;
  container: HTMLElement;
}

let nextId = 0;
/** Matches .lpi__dropdown margin-top/-bottom in styles.css. */
const DROPDOWN_GAP = 2;
/** Keep the search box plus a few rows usable even when little room is left. */
const DROPDOWN_MIN_HEIGHT = 150;

/** Common alternative/former names and abbreviations for country search. */
const SEARCH_ALIASES: Record<string, string[]> = {
  TR: ['turkey'],
  US: ['usa', 'america'],
  GB: ['uk', 'britain', 'england'],
  AE: ['uae'],
  NL: ['holland'],
  CI: ['ivory coast'],
  CZ: ['czech republic'],
  KR: ['korea'],
  MM: ['burma'],
  SZ: ['swaziland'],
  MK: ['macedonia'],
  CV: ['cape verde'],
};

/**
 * Normalize text for search: ASCII digits, NFD diacritic folding (e.g. Türkiye → turkiye),
 * Arabic/Persian character folding (ي/ى → ی, ك → ک, آ/أ/إ → ا, ة → ه), trimmed and lowercased.
 */
function normalizeSearch(s: string): string {
  return normalizeNumerals(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064A\u0649]/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .trim()
    .toLowerCase();
}

/** Screen pixels per CSS pixel for an element (≠ 1 inside a scale() transform). */
function screenScale(el: HTMLElement, box: DOMRect): number {
  return el.offsetHeight > 0 && box.height > 0 ? box.height / el.offsetHeight : 1;
}

export class Dropdown {
  private id: number;
  private el: HTMLDivElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private closeBtn: HTMLButtonElement | null = null;
  private listEl: HTMLUListElement | null = null;
  private emptyEl: HTMLDivElement | null = null;
  private liveRegion: HTMLDivElement | null = null;
  private highlightIndex = -1;
  private filteredItems: Country[] = [];
  private orderedCountries: Country[] | null = null;
  private searchTimeout: ReturnType<typeof setTimeout> | null = null;
  private ac: AbortController | null = null;
  private displayNames: Intl.DisplayNames | null = null;
  private options: DropdownOptions;

  get dialogId(): string { return `lpi-dialog-${this.id}`; }

  hasFocus(): boolean { return this.el?.matches(':focus-within') ?? false; }

  constructor(options: DropdownOptions) {
    this.options = options;
    this.id = nextId++;
    if (options.locale && typeof Intl?.DisplayNames === 'function') {
      try {
        this.displayNames = new Intl.DisplayNames([options.locale], { type: 'region' });
      } catch {
        // fallback to English names
      }
    }
  }

  open(anchorEl: HTMLElement, containerEl?: HTMLElement): void {
    if (this.el) return;

    this.ac = new AbortController();
    const signal = this.ac.signal;
    const labels = this.options.labels;

    // Build dropdown DOM
    this.el = document.createElement('div');
    this.el.className = 'lpi__dropdown';
    this.el.id = this.dialogId;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', labels?.selectCountry ?? 'Select country');

    // Header: search input + inline close button
    const header = document.createElement('div');
    header.className = 'lpi__header';

    this.searchInput = document.createElement('input');
    this.searchInput.className = 'lpi__search';
    this.searchInput.type = 'text';
    this.searchInput.setAttribute('role', 'combobox');
    this.searchInput.setAttribute('aria-expanded', 'true');
    this.searchInput.setAttribute('aria-controls', `lpi-list-${this.id}`);
    this.searchInput.setAttribute('aria-autocomplete', 'list');
    this.searchInput.placeholder = labels?.searchPlaceholder ?? 'Search...';
    this.searchInput.setAttribute('aria-label', labels?.searchLabel ?? 'Search countries');
    header.appendChild(this.searchInput);

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'lpi__close';
    this.closeBtn.setAttribute('aria-label', labels?.close ?? 'Close country selector');
    this.closeBtn.textContent = '×';
    this.closeBtn.addEventListener('click', () => this.options.onClose(true), { signal });
    header.appendChild(this.closeBtn);

    this.el.appendChild(header);

    // Live region
    this.liveRegion = document.createElement('div');
    this.liveRegion.className = 'lpi__sr-only';
    this.liveRegion.setAttribute('aria-live', 'polite');
    this.el.appendChild(this.liveRegion);

    // Country list
    this.listEl = document.createElement('ul');
    this.listEl.className = 'lpi__list';
    this.listEl.setAttribute('role', 'listbox');
    this.listEl.setAttribute('aria-label', labels?.countriesListLabel ?? 'Countries');
    this.listEl.id = `lpi-list-${this.id}`;
    this.el.appendChild(this.listEl);

    // Empty state (sibling of listbox to keep ARIA listbox children valid)
    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'lpi__empty';
    this.emptyEl.hidden = true;
    this.emptyEl.textContent = labels?.noResults ?? 'No countries found';
    this.el.appendChild(this.emptyEl);

    // Build initial list
    this.filteredItems = this.getOrderedCountries();
    this.buildList();

    // Attach to container
    this.options.container.appendChild(this.el);

    // Check mobile fullscreen — must happen before position() so inline styles don't override fullscreen CSS
    const isFullscreen = typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 500px), (pointer: coarse) and (max-height: 600px)').matches;

    if (isFullscreen) {
      this.el.classList.add('lpi__dropdown--fullscreen');
    } else {
      this.position(anchorEl, containerEl);
    }

    // Focus search without scrolling ancestors: their scroll listeners would close the list.
    this.searchInput.focus({ preventScroll: true });

    // Highlight selected country
    const selectedIdx = this.filteredItems.findIndex(c => c.code === this.options.selectedCode);
    if (selectedIdx >= 0) {
      this.updateHighlight(selectedIdx);
    }

    // Event listeners
    this.searchInput.addEventListener('input', () => this.handleSearchInput(), { signal });
    this.el.addEventListener('keydown', (e) => this.handleKeyDown(e), { signal });
    this.listEl.addEventListener('click', (e) => this.handleListClick(e), { signal });

    // Close triggers
    // Bubble through each event root before document: closed roots hide their
    // internals from outer composedPath() calls. Remember inside events there.
    const inside = new WeakSet<Event>();
    const roots = new Set<Document | ShadowRoot>();
    for (const element of [this.el, anchorEl]) {
      let root = element.getRootNode();
      while (root instanceof ShadowRoot) {
        roots.add(root);
        root = root.host.getRootNode();
      }
      roots.add(element.ownerDocument);
    }
    const outside = (event: Event) => {
      if (inside.has(event)) return;
      const path = event.composedPath();
      if ((this.el && path.includes(this.el)) || path.includes(anchorEl)) inside.add(event);
      else this.options.onClose(false);
    };
    for (const root of roots) {
      root.addEventListener('mousedown', outside, { signal });
      root.addEventListener('touchstart', outside, { signal, passive: true });
    }
    // Only close desktop portal lists on width resize/scroll: fixed coordinates would detach
    // from the field. Mobile fullscreen, height-only resizes (virtual keyboard / address bar),
    // and inline lists (which move with the field) must stay open.
    if (!isFullscreen && this.isPortal(anchorEl)) {
      const initialWidth = window.innerWidth;
      window.addEventListener('resize', () => {
        if (window.innerWidth !== initialWidth) this.options.onClose(false);
      }, { signal });
      window.addEventListener('scroll', () => this.options.onClose(false), { signal, passive: true });
      this.setupScrollListeners(anchorEl, signal);
    }
  }

  close(): void {
    if (!this.el) return;
    this.ac?.abort();
    this.ac = null;
    if (this.searchTimeout) {
      clearTimeout(this.searchTimeout);
      this.searchTimeout = null;
    }
    this.el.remove();
    this.el = null;
    this.searchInput = null;
    this.closeBtn = null;
    this.listEl = null;
    this.emptyEl = null;
    this.liveRegion = null;
    this.highlightIndex = -1;
    this.filteredItems = [];
    this.orderedCountries = null;
  }

  isOpen(): boolean {
    return this.el !== null;
  }

  setSelected(code: string): void {
    const prevCode = this.options.selectedCode;
    this.options.selectedCode = code;
    if (this.listEl) {
      // Update only the old and new selected elements
      if (prevCode) {
        const oldEl = this.listEl.querySelector<HTMLLIElement>(`[data-code="${prevCode}"]`);
        if (oldEl) {
          oldEl.setAttribute('aria-selected', 'false');
          oldEl.classList.remove('lpi__option--selected');
        }
      }
      const newEl = this.listEl.querySelector<HTMLLIElement>(`[data-code="${code}"]`);
      if (newEl) {
        newEl.setAttribute('aria-selected', 'true');
        newEl.classList.add('lpi__option--selected');
      }
    }
  }

  updateCountries(countries: Country[], preferredCountries: string[]): void {
    this.updateOptions({ countries, preferredCountries });
  }

  updateOptions(options: Partial<Pick<DropdownOptions, 'countries' | 'preferredCountries' | 'locale' | 'renderFlag' | 'showFlags' | 'labels'>>): void {
    Object.assign(this.options, options);
    this.orderedCountries = null;
    this.displayNames = null;
    if (this.options.locale && typeof Intl.DisplayNames === 'function') {
      try { this.displayNames = new Intl.DisplayNames([this.options.locale], { type: 'region' }); } catch { /* English fallback */ }
    }
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.searchTimeout = null;
    if (this.el) {
      const labels = this.options.labels;
      this.el.setAttribute('aria-label', labels?.selectCountry ?? 'Select country');
      if (this.searchInput) {
        this.searchInput.placeholder = labels?.searchPlaceholder ?? 'Search...';
        this.searchInput.setAttribute('aria-label', labels?.searchLabel ?? 'Search countries');
      }
      if (this.closeBtn) {
        this.closeBtn.setAttribute('aria-label', labels?.close ?? 'Close country selector');
      }
      if (this.listEl) {
        this.listEl.setAttribute('aria-label', labels?.countriesListLabel ?? 'Countries');
      }
      if (this.emptyEl) {
        this.emptyEl.textContent = labels?.noResults ?? 'No countries found';
      }
      this.filteredItems = this.search(this.searchInput?.value ?? '');
      this.highlightIndex = -1;
      this.buildList();
      const selected = this.filteredItems.findIndex(c => c.code === this.options.selectedCode);
      if (this.filteredItems.length) this.updateHighlight(Math.max(0, selected));
    }
  }

  destroy(): void {
    this.close();
  }

  // --- Internal ---

  private getOrderedCountries(): Country[] {
    if (this.orderedCountries) return this.orderedCountries;

    const { countries, preferredCountries, locale } = this.options;
    const prefCodes = preferredCountries.map(c => c.toUpperCase());
    const prefSet = new Set(prefCodes);

    const preferred: Country[] = [];
    const rest: Country[] = [];

    for (const c of countries) {
      if (prefSet.has(c.code)) {
        preferred.push(c);
      } else {
        rest.push(c);
      }
    }

    if (preferred.length > 1) {
      preferred.sort((a, b) => prefCodes.indexOf(a.code) - prefCodes.indexOf(b.code));
    }

    if (locale && this.displayNames) {
      rest.sort((a, b) => this.getCountryName(a).localeCompare(this.getCountryName(b), locale));
    }

    this.orderedCountries = preferred.length ? [...preferred, ...rest] : rest;
    return this.orderedCountries;
  }

  private buildList(): void {
    if (!this.listEl) return;
    this.listEl.replaceChildren();
    this.searchInput?.removeAttribute('aria-activedescendant');

    const { preferredCountries, selectedCode } = this.options;
    const showFlags = this.options.showFlags !== false;
    const prefSet = preferredCountries.length > 0
      ? new Set(preferredCountries.map(c => c.toUpperCase()))
      : null;
    let addedSeparator = false;

    for (let i = 0; i < this.filteredItems.length; i++) {
      const country = this.filteredItems[i];

      // Insert separator after preferred countries
      if (!addedSeparator && prefSet && !prefSet.has(country.code)) {
        if (i > 0) {
          const sep = document.createElement('li');
          sep.className = 'lpi__separator';
          sep.setAttribute('role', 'separator');
          sep.appendChild(document.createElement('hr'));
          this.listEl.appendChild(sep);
        }
        addedSeparator = true;
      }

      const li = document.createElement('li');
      li.className = 'lpi__option';
      if (country.code === selectedCode) li.classList.add('lpi__option--selected');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', country.code === selectedCode ? 'true' : 'false');
      li.dataset.code = country.code;
      li.id = `lpi-opt-${this.id}-${country.code}`;

      if (showFlags) {
        const flag = document.createElement('span');
        flag.className = 'lpi__flag';
        flag.setAttribute('aria-hidden', 'true');
        if (this.options.renderFlag) {
          const rendered = this.options.renderFlag(country.code);
          if (typeof rendered === 'string') {
            flag.innerHTML = rendered;
          } else {
            flag.replaceChildren(rendered);
          }
        } else {
          flag.textContent = getFlag(country.code);
        }
        li.appendChild(flag);
      }

      const name = document.createElement('span');
      name.className = 'lpi__option-name';
      name.textContent = this.getCountryName(country);

      const dial = document.createElement('span');
      dial.className = 'lpi__option-dial';
      dial.textContent = `+${country.dialCode}`;

      li.appendChild(name);
      li.appendChild(dial);
      this.listEl.appendChild(li);
    }

    if (this.emptyEl) {
      this.emptyEl.hidden = this.filteredItems.length > 0;
    }

    this.updateLiveRegion();
  }

  private getCountryName(country: Country): string {
    if (this.displayNames) {
      try {
        return this.displayNames.of(country.code) ?? country.name;
      } catch {
        return country.name;
      }
    }
    return country.name;
  }

  /**
   * 3-bucket search: exact code/dial/alias → starts-with → contains.
   * Matches localized names, English names, diacritic-folded names, common aliases,
   * `+` dial codes, and non-ASCII digits.
   */
  search(query: string): Country[] {
    const q = normalizeSearch(query);
    const ordered = this.getOrderedCountries();
    if (!q || q === '+') return ordered;

    const qUpper = q.toUpperCase();
    const qDial = q.replace(/^\+/, '');
    const qIsDial = /^\d+$/.test(qDial);

    const exact: Country[] = [];
    const startsWith: Country[] = [];
    const contains: Country[] = [];

    for (const c of ordered) {
      const local = normalizeSearch(this.getCountryName(c));
      const english = normalizeSearch(c.name);
      const aliases = SEARCH_ALIASES[c.code];

      if (c.code === qUpper || c.dialCode === qDial || aliases?.includes(q)) {
        exact.push(c);
      } else if (
        local.startsWith(q) ||
        english.startsWith(q) ||
        (qIsDial && c.dialCode.startsWith(qDial)) ||
        aliases?.some(a => a.startsWith(q))
      ) {
        startsWith.push(c);
      } else if (
        local.includes(q) ||
        english.includes(q)
      ) {
        contains.push(c);
      }
    }

    return [...exact, ...startsWith, ...contains];
  }

  private handleSearchInput(): void {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.searchTimeout = setTimeout(() => {
      const query = this.searchInput?.value ?? '';
      this.filteredItems = this.search(query);
      this.highlightIndex = -1;
      this.buildList();
      if (this.filteredItems.length > 0) {
        this.updateHighlight(0);
      }
    }, 100);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLButtonElement && e.key !== 'Escape' && e.key !== 'Tab') return;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (this.filteredItems.length > 0) {
          const next = this.highlightIndex < this.filteredItems.length - 1
            ? this.highlightIndex + 1
            : 0;
          this.updateHighlight(next);
        }
        break;

      case 'ArrowUp':
        e.preventDefault();
        if (this.filteredItems.length > 0) {
          const prev = this.highlightIndex > 0
            ? this.highlightIndex - 1
            : this.filteredItems.length - 1;
          this.updateHighlight(prev);
        }
        break;

      case 'Enter':
        e.preventDefault();
        if (this.highlightIndex >= 0 && this.highlightIndex < this.filteredItems.length) {
          this.options.onSelect(this.filteredItems[this.highlightIndex]);
        }
        break;

      case 'Escape':
        e.preventDefault();
        this.options.onClose();
        break;

      case 'Tab': {
        const onSearch = e.target === this.searchInput;
        // Keep the close button keyboard-accessible (DOM order: search → close).
        // At either end, restore the trigger before the browser performs its normal Tab.
        if ((onSearch && e.shiftKey) || (!onSearch && !e.shiftKey)) this.options.onClose(true);
        break;
      }
    }
  }

  private handleListClick(e: Event): void {
    const target = (e.target as HTMLElement).closest<HTMLLIElement>('.lpi__option');
    if (!target?.dataset.code) return;
    const country = this.filteredItems.find(c => c.code === target.dataset.code);
    if (country) this.options.onSelect(country);
  }

  private setupScrollListeners(anchorEl: HTMLElement, signal: AbortSignal): void {
    let node: HTMLElement | null = anchorEl.parentElement;
    while (node && node !== document.documentElement) {
      const ancestor = node;
      ancestor.addEventListener('scroll', () => {
        // Don't close if the scroll is from the dropdown itself
        if (this.el && this.el.contains(ancestor)) return;
        this.options.onClose(false);
      }, { signal, passive: true });
      node = node.parentElement;
    }
  }

  private isPortal(anchorEl: HTMLElement): boolean {
    return this.options.container !== anchorEl.parentElement;
  }

  private position(anchorEl: HTMLElement, containerEl?: HTMLElement): void {
    if (!this.el) return;

    const boxEl = containerEl ?? anchorEl;
    const rect = boxEl.getBoundingClientRect();

    // Use calculated positioning when the dropdown is outside .lpi (portal mode).
    // CSS-only positioning (top: 100%) only works when the dropdown is a child of .lpi
    // which has position: relative.
    if (this.isPortal(anchorEl)) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      this.el.style.position = 'fixed';
      this.el.style.margin = '0';

      const desiredWidth = vw > 0
        ? Math.min(Math.max(rect.width, 280), Math.max(0, vw - 8))
        : Math.max(rect.width, 280);
      this.el.style.width = `${desiredWidth}px`;

      // Align start edge (right in RTL, left in LTR) and clamp inside the viewport
      const isRtl = getComputedStyle(boxEl).direction === 'rtl';
      let left = isRtl ? rect.right - desiredWidth : rect.left;
      if (vw > 0) {
        left = Math.max(4, Math.min(left, vw - desiredWidth - 4));
      }
      this.el.style.left = `${left}px`;

      const spaceBelow = vh - rect.bottom - DROPDOWN_GAP;
      const spaceAbove = rect.top - DROPDOWN_GAP;
      const renderedHeight = this.el.offsetHeight || 300;
      const openBelow = spaceBelow >= renderedHeight || spaceBelow >= spaceAbove;

      if (openBelow) {
        this.el.style.bottom = 'auto';
        this.el.style.top = `${rect.bottom + DROPDOWN_GAP}px`;
        this.el.classList.remove('lpi__dropdown--above');
        if (vh > 0 && spaceBelow < renderedHeight) {
          this.el.style.maxHeight = `${Math.max(Math.floor(spaceBelow), DROPDOWN_MIN_HEIGHT)}px`;
        }
      } else {
        // Anchor with bottom so short or filtered lists stay flush above the input
        this.el.style.top = 'auto';
        this.el.style.bottom = `${Math.max(0, vh - rect.top + DROPDOWN_GAP)}px`;
        this.el.classList.add('lpi__dropdown--above');
        if (vh > 0 && spaceAbove < renderedHeight) {
          this.el.style.maxHeight = `${Math.max(Math.floor(spaceAbove), DROPDOWN_MIN_HEIGHT)}px`;
        }
      }
    } else {
      // Inside .lpi — CSS handles positioning via top: 100% + position: relative parent.
      // Scrolling ancestors (e.g. a modal body) clip the list, so measure the room
      // inside their visible area rather than the window. Open on the side where the
      // list fits (or the roomier side), and shrink it to fit that side.
      // Rects are in screen pixels; a scaled ancestor makes them differ from CSS pixels.
      const view = this.visibleBounds(anchorEl);
      const box = this.el.getBoundingClientRect();
      const scale = screenScale(this.el, box);
      const below = view.bottom - rect.bottom - DROPDOWN_GAP * scale;
      const above = rect.top - view.top - DROPDOWN_GAP * scale;
      const down = below >= box.height || below >= above;
      this.el.classList.toggle('lpi__dropdown--above', !down);
      const room = Math.floor((down ? below : above) / scale);
      if (room < box.height / scale) this.el.style.maxHeight = `${Math.max(room, DROPDOWN_MIN_HEIGHT)}px`;
    }
  }

  /** Vertical bounds of the area where an inline list can be seen: the viewport, cut by clipping ancestors. */
  private visibleBounds(anchorEl: HTMLElement): { top: number; bottom: number } {
    let top = 0;
    let bottom = window.innerHeight;
    const doc = anchorEl.ownerDocument;
    let node: Element | null = anchorEl.parentElement;
    // <body>/<html> overflow applies to the viewport, so stop before them.
    while (node && node !== doc.body && node !== doc.documentElement) {
      const style = getComputedStyle(node);
      if (style.overflowY !== 'visible' && node instanceof HTMLElement && node.clientHeight > 0) {
        const box = node.getBoundingClientRect();
        const scale = screenScale(node, box);
        const edge = box.top + node.clientTop * scale;
        top = Math.max(top, edge);
        bottom = Math.min(bottom, edge + node.clientHeight * scale);
      }
      // Ancestors of a fixed box don't clip it.
      if (style.position === 'fixed') break;
      const parent: Node | null = node.parentNode;
      node = parent instanceof ShadowRoot ? parent.host : node.parentElement;
    }
    return { top, bottom };
  }

  private updateHighlight(index: number): void {
    if (!this.listEl || !this.searchInput) return;

    // Remove old highlight
    if (this.highlightIndex >= 0) {
      const oldItem = this.getOptionElement(this.highlightIndex);
      oldItem?.classList.remove('lpi__option--highlighted');
    }

    this.highlightIndex = index;
    const item = this.getOptionElement(index);
    if (item) {
      item.classList.add('lpi__option--highlighted');
      this.scrollItemIntoList(item);
      this.searchInput.setAttribute('aria-activedescendant', item.id);
    }
  }

  /**
   * Scroll only the list so the item is visible ("nearest"). Unlike
   * scrollIntoView(), this never scrolls the page or a scrolling container
   * around the field, whose scroll listeners would close the list.
   */
  private scrollItemIntoList(item: HTMLElement): void {
    const list = this.listEl;
    if (!list) return;
    const l = list.getBoundingClientRect();
    const r = item.getBoundingClientRect();
    // Rect deltas are screen pixels; scrollTop is CSS pixels.
    const scale = screenScale(list, l);
    if (r.top < l.top) list.scrollTop += (r.top - l.top) / scale;
    else if (r.bottom > l.bottom) list.scrollTop += (r.bottom - l.bottom) / scale;
  }

  private getOptionElement(index: number): HTMLLIElement | null {
    if (!this.listEl) return null;
    const options = this.listEl.querySelectorAll<HTMLLIElement>('.lpi__option');
    return options[index] ?? null;
  }

  private updateLiveRegion(): void {
    if (this.liveRegion) {
      const count = this.filteredItems.length;
      const formatter = this.options.labels?.resultsCount;
      this.liveRegion.textContent = formatter
        ? formatter(count)
        : `${count} ${count === 1 ? 'result' : 'results'}`;
    }
  }
}
