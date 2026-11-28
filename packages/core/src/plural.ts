/**
 * CLDR plural resolution utilities built on Intl.PluralRules.
 */

import type { PluralCategory, PluralForms } from './types';

export const CLDR_PLURAL_CATEGORIES: readonly PluralCategory[] = [
    'zero',
    'one',
    'two',
    'few',
    'many',
    'other',
] as const;

const CLDR_CATEGORY_SET = new Set<string>(CLDR_PLURAL_CATEGORIES);
const EXACT_PLURAL_KEY_RE = /^=\d+$/;

const pluralRulesCache = new Map<string, Intl.PluralRules>();

/**
 * Returns true if the key is an exact numeric plural selector such as `=0` or `=1`.
 */
export function isExactPluralKey(key: string): boolean {
    return EXACT_PLURAL_KEY_RE.test(key);
}

/**
 * Returns true if a dictionary value represents a CLDR plural forms map
 * (e.g. `{ "=0": "None", "one": "{n} item", "other": "{n} items" }`).
 */
export function isPluralForms(value: unknown): value is PluralForms {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }

    const entries = Object.entries(value);
    if (entries.length === 0) return false;

    let hasCldrCategory = false;
    for (const [key, val] of entries) {
        if (typeof val !== 'string') return false;
        if (CLDR_CATEGORY_SET.has(key)) {
            hasCldrCategory = true;
        } else if (!EXACT_PLURAL_KEY_RE.test(key)) {
            return false;
        }
    }

    return hasCldrCategory;
}

/**
 * Returns a cached `Intl.PluralRules` instance for the given locale,
 * falling back to `'en'` if the tag is invalid.
 */
export function getPluralRules(lang: string): Intl.PluralRules {
    const cached = pluralRulesCache.get(lang);
    if (cached) return cached;

    let rules: Intl.PluralRules;
    try {
        rules = new Intl.PluralRules(lang);
    } catch {
        rules = new Intl.PluralRules('en');
    }
    pluralRulesCache.set(lang, rules);
    return rules;
}

/**
 * Returns the CLDR cardinal plural categories used by `lang`.
 */
export function getPluralCategories(lang: string): PluralCategory[] {
    return getPluralRules(lang).resolvedOptions().pluralCategories as PluralCategory[];
}

/**
 * Selects the best plural template string from `forms` for `count` in `lang`:
 * 1. Exact numeric match (`=${count}`, e.g. `"=0"`) when present
 * 2. CLDR category from `Intl.PluralRules(lang).select(count)`
 * 3. Fallback to `forms.other`
 */
export function selectPluralForm(
    forms: PluralForms,
    count: number,
    lang: string,
): string | undefined {
    const exactKey = `=${count}` as keyof PluralForms;
    const exactForm = forms[exactKey];
    if (typeof exactForm === 'string') {
        return exactForm;
    }

    const category = getPluralRules(lang).select(count) as PluralCategory;
    const categoryForm = forms[category];
    if (typeof categoryForm === 'string') {
        return categoryForm;
    }

    return typeof forms.other === 'string' ? forms.other : undefined;
}
