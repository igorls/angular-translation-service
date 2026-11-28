/**
 * Safely reads a stored language preference from `localStorage` and validates
 * that it is present in `supportedLangs`.
 */
export function readStorageLanguage(
    storageKey: string | undefined,
    supportedLangs: readonly string[],
): string | undefined {
    if (!storageKey || typeof localStorage === 'undefined') return undefined;
    try {
        const stored = localStorage.getItem(storageKey);
        if (stored && supportedLangs.includes(stored)) {
            return stored;
        }
    } catch {
        // Storage may throw SecurityError in sandboxed/private contexts
    }
    return undefined;
}

/**
 * Safely persists a language preference to `localStorage`.
 */
export function writeStorageLanguage(
    storageKey: string | undefined,
    lang: string,
): void {
    if (!storageKey || typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(storageKey, lang);
    } catch {
        // Ignore QuotaExceededError / SecurityError
    }
}

/**
 * Matches a single BCP-47 language tag against `supportedLangs`:
 * 1. Exact match (case-insensitive, returning the canonical tag from `supportedLangs`)
 * 2. Base-language match (e.g. `'pt'` or `'pt-PT'` -> `'pt-BR'`, `'en-GB'` -> `'en'`)
 */
export function matchSupportedLanguage(
    candidate: string,
    supportedLangs: readonly string[],
): string | undefined {
    if (!candidate) return undefined;
    const lower = candidate.toLowerCase();

    const exact = supportedLangs.find((l) => l.toLowerCase() === lower);
    if (exact) return exact;

    const baseLang = lower.split('-')[0];
    if (!baseLang) return undefined;

    return supportedLangs.find((l) => {
        const lLower = l.toLowerCase();
        return lLower === baseLang || lLower.startsWith(baseLang + '-');
    });
}

/**
 * Matches the browser's `navigator.languages` (falling back to `navigator.language`)
 * against `supportedLangs` in preference order.
 */
export function detectBrowserLanguage(
    supportedLangs: readonly string[],
): string | undefined {
    if (typeof navigator === 'undefined') return undefined;

    const languages =
        Array.isArray(navigator.languages) && navigator.languages.length > 0
            ? navigator.languages
            : navigator.language
                ? [navigator.language]
                : [];

    for (const browserLang of languages) {
        const match = matchSupportedLanguage(browserLang, supportedLangs);
        if (match) return match;
    }

    return undefined;
}

/**
 * Detects the user's preferred language from available sources.
 *
 * Detection chain (first match wins):
 * 1. Cookie (if key provided)
 * 2. localStorage (if key provided)
 * 3. navigator.languages / navigator.language
 * 4. Default language
 */
export function detectLanguage(
    supportedLangs: string[],
    defaultLang: string,
    options?: { cookieKey?: string; storageKey?: string },
): string {
    // 1. Cookie
    if (options?.cookieKey && typeof document !== 'undefined') {
        try {
            const match = document.cookie.match(
                new RegExp(`(?:^|;\\s*)${options.cookieKey}=([^;]*)`),
            );
            if (match?.[1] && supportedLangs.includes(match[1])) {
                return match[1];
            }
        } catch {
            // Ignore cookie access errors in restricted contexts
        }
    }

    // 2. localStorage
    const stored = readStorageLanguage(options?.storageKey, supportedLangs);
    if (stored) return stored;

    // 3. Browser detection (navigator.languages -> navigator.language)
    const browserMatch = detectBrowserLanguage(supportedLangs);
    if (browserMatch) return browserMatch;

    // 4. Default
    return defaultLang;
}
