import {
    Injectable,
    Signal,
    computed,
    isDevMode,
    signal,
    inject,
    type WritableSignal,
} from '@angular/core';
import {
    TRANSLATION_CONFIG,
    CURRENT_LANGUAGE,
    type PluralForms,
    type TranslationConfig,
    type TranslationKey,
    type TranslationLoader,
    type TranslationNamespace,
    type TranslationNamespaces,
    type TranslationParams,
} from './types';
import { createRecursiveProxy } from './recursive-proxy';
import {
    detectBrowserLanguage,
    readStorageLanguage,
    writeStorageLanguage,
} from './language-detection';
import { isPluralForms, selectPluralForm } from './plural';

/** Type alias for the nested dictionary structure */
type DictionaryMap = Map<string, Map<string, Record<string, unknown>>>;

/**
 * Walk a nested dictionary using dotted path segments, preferring the
 * **longest literal key match** at each level.
 *
 * That lets packs store event/id keys with dots inside a single object
 * property (`{ "lead.captured": "…" }`) while call sites still write
 * `ns:group.lead.captured`. Nested objects continue to work: when both a
 * longer literal and a nested segment exist, the longer own-property wins.
 */
export function resolveDottedPath(
    root: Record<string, unknown>,
    path: string,
): unknown {
    if (!path) return root;
    const segments = path.split('.');
    let current: unknown = root;
    let i = 0;
    while (i < segments.length) {
        if (current == null || typeof current !== 'object') return undefined;
        const record = current as Record<string, unknown>;
        let matched = false;
        // Longest match first so "lead.captured" wins over "lead" + "captured".
        for (let end = segments.length; end > i; end--) {
            const candidate = segments.slice(i, end).join('.');
            if (Object.prototype.hasOwnProperty.call(record, candidate)) {
                current = record[candidate];
                i = end;
                matched = true;
                break;
            }
        }
        if (!matched) return undefined;
    }
    return current;
}

/**
 * Core translation service providing reactive i18n for Angular applications.
 *
 * API surface:
 * - select(scope)   → Signal<T | undefined> — scope proxy for template access
 * - translate(key)  → Signal<string>         — single key signal (cached)
 * - plural(key, n)  → Signal<string>         — reactive CLDR plural resolution
 * - instant(key)    → string                 — imperative, non-reactive
 * - instantPlural(key, n) → string           — imperative CLDR plural resolution
 * - setLang(lang)   → Promise<void>          — atomic language switch
 * - ensureNamespaces(ns[]) → Promise<void>   — pre-load namespaces (retries on prior failure)
 */
@Injectable({ providedIn: 'root' })
export class TranslationService {
    private readonly config: TranslationConfig;

    /** Resolved translation loader (from `config.loader` or `config.loaderFactory`) */
    private readonly loader: TranslationLoader;

    /** Separator between namespace and key path (default ':') */
    private readonly sep: string;

    /** Current language signal */
    readonly lang: WritableSignal<string>;

    /** All supported language codes from configuration */
    readonly supportedLangs: readonly string[];

    /**
     * Flat namespace dictionaries: lang -> namespace -> data.
     * Stored as a signal so computed() reads automatically track mutations.
     */
    private readonly dictionaries: WritableSignal<DictionaryMap>;

    /** In-flight namespace fetches dedup: `${lang}:${namespace}` -> Promise<data | null> */
    private readonly inFlightLoads = new Map<string, Promise<Record<string, unknown> | null>>();

    /** All namespaces ever requested (not just loaded) — fixes setLang() race condition (DT v3 #4) */
    private readonly requestedNamespaces = new Set<string>();

    /** Namespaces that already emitted the instant-before-request dev warning */
    private readonly instantUnrequestedNamespaceWarnings = new Set<string>();

    /** Whether core namespaces have been loaded */
    readonly ready: Signal<boolean>;

    /** Signal cache for translate() — keyed by base key only */
    private readonly signalCache = new Map<string, Signal<string>>();

    /** Signal cache for select() — keyed by namespace */
    private readonly scopeCache = new Map<string, Signal<Record<string, unknown> | undefined>>();

    /** Memoized scope proxies keyed by underlying dictionary object and path */
    private readonly scopeProxyCache = new WeakMap<object, Map<string, Record<string, unknown>>>();

    /** Monotonic epoch to guard against concurrent setLang() races */
    private langSwitchEpoch = 0;

    /**
     * Angular DI constructor.
     * For testing, use TranslationService.create() instead.
     */
    constructor() {
        this.config = inject(TRANSLATION_CONFIG);
        this.loader = this.resolveLoader(this.config);
        const ssrLang = inject(CURRENT_LANGUAGE, { optional: true });
        this.sep = this.config.namespaceSeparator ?? ':';
        this.supportedLangs = Object.freeze([...this.config.supportedLangs]);
        this.dictionaries = signal(new Map());
        this.lang = signal(this._resolveInitialLang(ssrLang ?? undefined));
        this.ready = computed(() => {
            const dicts = this.dictionaries();
            const currentLang = this.lang();
            const langDict = dicts.get(currentLang);
            if (!langDict) return false;
            return this.config.coreNamespaces.every((ns) => langDict.has(ns));
        });
    }

    /**
     * Creates a TranslationService instance without Angular DI.
     * Used for unit testing.
     */
    static create(config: TranslationConfig, ssrLang?: string): TranslationService {
        const instance = Object.create(TranslationService.prototype) as TranslationService;

        (instance as any).config = config;
        (instance as any).loader = instance.resolveLoader(config);
        (instance as any).sep = config.namespaceSeparator ?? ':';
        (instance as any).supportedLangs = Object.freeze([...config.supportedLangs]);
        (instance as any).dictionaries = signal(new Map() as DictionaryMap);
        (instance as any).inFlightLoads = new Map<string, Promise<Record<string, unknown> | null>>();
        (instance as any).requestedNamespaces = new Set<string>();
        (instance as any).instantUnrequestedNamespaceWarnings = new Set<string>();
        (instance as any).signalCache = new Map<string, Signal<string>>();
        (instance as any).scopeCache = new Map<string, Signal<Record<string, unknown> | undefined>>();
        (instance as any).scopeProxyCache = new WeakMap<object, Map<string, Record<string, unknown>>>();
        (instance as any).langSwitchEpoch = 0;
        (instance as any).lang = signal(instance._resolveInitialLang(ssrLang));
        (instance as any).ready = computed(() => {
            const dicts = instance.dictionaries();
            const currentLang = instance.lang();
            const langDict = dicts.get(currentLang);
            if (!langDict) return false;
            return config.coreNamespaces.every((ns: string) => langDict.has(ns));
        });

        return instance;
    }

    /**
     * Returns a scope signal for template access.
     *
     * - Core namespaces (preloaded): never undefined
     * - Lazy namespaces: undefined until loaded, then proxy-wrapped data
     *
     * @example
     * protected common = this.i18n.select('common');
     * // template: @let t = common(); {{ t.nav.title }}
     */
    select<N extends TranslationNamespace>(scope: N): Signal<TranslationNamespaces[N] | undefined> {
        if (this.scopeCache.has(scope)) {
            return this.scopeCache.get(scope)! as Signal<TranslationNamespaces[N] | undefined>;
        }

        // Trigger loading if not yet loaded
        this.ensureNamespaces([scope]);

        const scopeSignal = computed(() => {
            const dicts = this.dictionaries(); // auto-tracked by signal
            const currentLang = this.lang();
            const langDict = dicts.get(currentLang);
            const data = langDict?.get(scope);

            if (!data) {
                // Not loaded yet — return undefined (falsy, solves Truthiness Trap)
                return undefined;
            }

            // Wrap in memoized proxy for safe deep access
            return this.wrapWithProxy(data, scope);
        });

        this.scopeCache.set(scope, scopeSignal);
        return scopeSignal as Signal<TranslationNamespaces[N] | undefined>;
    }

    /**
     * Returns a signal for a single translation key.
     * Base key signal is cached; parameterized calls return uncached computed.
     *
     * Key format: 'namespace:dotted.path' (e.g., 'common:nav.title')
     */
    translate<K extends TranslationKey>(
        key: K,
        params?: TranslationParams<K>,
    ): Signal<string> {
        // If parameterized, return uncached computed to prevent memory leaks and resolve plurals
        if (params) {
            const namespace = this.getNamespaceFromKey(key);
            if (namespace) {
                this.ensureNamespaces([namespace]);
            }
            return computed(() => {
                const value = this.resolveKey(key, params);
                return this.interpolate(value, params);
            });
        }

        return this.getOrCreateBaseSignal(key);
    }

    /**
     * Returns a reactive signal resolving a CLDR plural key for the given `count`.
     */
    plural<K extends TranslationKey>(
        key: K,
        count: number,
        params?: TranslationParams<K>,
    ): Signal<string> {
        const namespace = this.getNamespaceFromKey(key);
        if (namespace) {
            this.ensureNamespaces([namespace]);
        }
        const mergedParams: Record<string, string | number> = {
            count,
            n: count,
            ...(params ?? {}),
        };
        return computed(() => {
            const value = this.resolveKey(key, mergedParams, count);
            return this.interpolate(value, mergedParams);
        });
    }

    /**
     * Returns the translation string synchronously (non-reactive).
     * Use for imperative code like toasts, logging, etc.
     */
    instant<K extends TranslationKey>(key: K, params?: TranslationParams<K>): string {
        this.requestNamespaceForInstantIfNeeded(key);
        const value = this.resolveKey(key, params);
        return params ? this.interpolate(value, params) : value;
    }

    /**
     * Returns a CLDR pluralized translation string synchronously (non-reactive).
     */
    instantPlural<K extends TranslationKey>(
        key: K,
        count: number,
        params?: TranslationParams<K>,
    ): string {
        this.requestNamespaceForInstantIfNeeded(key);
        const mergedParams: Record<string, string | number> = {
            count,
            n: count,
            ...(params ?? {}),
        };
        const value = this.resolveKey(key, mergedParams, count);
        return this.interpolate(value, mergedParams);
    }

    /**
     * Selects the CLDR plural form from a `PluralForms` object for `count`
     * using the current active language (or an explicit `lang` override).
     */
    selectPlural(forms: PluralForms, count: number, lang = this.lang()): string {
        return selectPluralForm(forms, count, lang) ?? '';
    }

    /**
     * Switch language at runtime.
     * Skips namespaces already loaded for `lang` and commits any newly loaded
     * namespaces + the language signal update in a single synchronous step.
     */
    async setLang(lang: string): Promise<void> {
        if (!this.config.supportedLangs.includes(lang)) {
            console.warn(
                `[angular-translation-service] Language "${lang}" is not in supportedLangs`,
            );
            return;
        }

        const epoch = ++this.langSwitchEpoch;
        const targetNamespaces = this.getKnownNamespaces();
        const existingTargetDict = this.dictionaries().get(lang);
        const missing = targetNamespaces.filter((ns) => !existingTargetDict?.has(ns));

        let loadedEntries: Array<[string, Record<string, unknown>]> = [];
        if (missing.length > 0) {
            const fetched = await Promise.all(
                missing.map(async (ns): Promise<[string, Record<string, unknown> | null]> => [
                    ns,
                    await this.fetchNamespace(lang, ns),
                ]),
            );
            loadedEntries = fetched.filter(
                (entry): entry is [string, Record<string, unknown>] => entry[1] !== null,
            );
        }

        // Single atomic update: commit all loaded namespaces for `lang` before switching `lang`
        if (loadedEntries.length > 0) {
            this.dictionaries.update((prev) => {
                const next = new Map(prev);
                const langDict = next.get(lang) ?? new Map();
                const nextLangDict = new Map(langDict);
                for (const [ns, data] of loadedEntries) {
                    nextLangDict.set(ns, data);
                }
                next.set(lang, nextLangDict);
                return next;
            });
        }

        // Ignore stale switches if a newer setLang() call superseded this one
        if (epoch !== this.langSwitchEpoch) return;

        writeStorageLanguage(this.config.storageKey, lang);
        if (this.lang() !== lang) {
            this.lang.set(lang);
        }
    }

    /**
     * Pre-load additional namespaces. Auto-deduplicates concurrent loads and
     * retries namespaces whose previous load failed.
     */
    async ensureNamespaces(namespaces: string[]): Promise<void> {
        // Track all requested namespaces (fixes setLang race condition — DT v3 #4)
        namespaces.forEach((ns) => this.requestedNamespaces.add(ns));

        const currentLang = this.lang();
        const dicts = this.dictionaries();
        const missing = namespaces.filter((ns) => {
            const langDict = dicts.get(currentLang);
            return !langDict?.has(ns);
        });

        if (missing.length === 0) return;

        await this.loadNamespaces(currentLang, missing);
    }

    // ── Private Methods ──────────────────────────────────────────────

    private resolveLoader(config: TranslationConfig): TranslationLoader {
        const loader = config.loader ?? config.loaderFactory?.();
        if (!loader) {
            throw new Error(
                '[angular-translation-service] Either `loader` or `loaderFactory` must be provided.',
            );
        }
        return loader;
    }

    private _resolveInitialLang(ssrLang?: string): string {
        // 1. SSR token — must be in supportedLangs
        if (ssrLang && this.config.supportedLangs.includes(ssrLang)) {
            return ssrLang;
        }

        // 2. Persisted preference (wrapped in try/catch)
        const stored = readStorageLanguage(this.config.storageKey, this.config.supportedLangs);
        if (stored) {
            return stored;
        }

        // 3. Browser detection over navigator.languages -> navigator.language
        if (this.config.detectLanguage) {
            const browserMatch = detectBrowserLanguage(this.config.supportedLangs);
            if (browserMatch) {
                return browserMatch;
            }
        }

        // 4. Default
        return this.config.defaultLang;
    }

    private async loadNamespaces(
        lang: string,
        namespaces: string[],
    ): Promise<void> {
        const promises = namespaces.map((ns) => this.loadSingleNamespace(lang, ns));
        await Promise.all(promises);
    }

    private async loadSingleNamespace(
        lang: string,
        namespace: string,
    ): Promise<void> {
        const merged = await this.fetchNamespace(lang, namespace);
        if (!merged) return;

        // Immutable update — creates new Map references so signal subscribers are notified.
        // Angular's signal-based CD handles scheduling without forcing appRef.tick().
        this.dictionaries.update((prev) => {
            const next = new Map(prev);
            const langDict = next.get(lang) ?? new Map();
            const nextLangDict = new Map(langDict);
            nextLangDict.set(namespace, merged);
            next.set(lang, nextLangDict);
            return next;
        });
    }

    private fetchNamespace(
        lang: string,
        namespace: string,
    ): Promise<Record<string, unknown> | null> {
        const dedupKey = `${lang}:${namespace}`;
        const existing = this.inFlightLoads.get(dedupKey);
        if (existing) {
            return existing;
        }

        const loadPromise = this.doFetch(lang, namespace, dedupKey);
        this.inFlightLoads.set(dedupKey, loadPromise);
        return loadPromise;
    }

    private async doFetch(
        lang: string,
        namespace: string,
        dedupKey: string,
    ): Promise<Record<string, unknown> | null> {
        try {
            // Build fallback chain: [lang, ...fallbacks]
            const chain = [lang, ...(this.config.fallbackChain?.[lang] ?? [])];
            const uniqueChain = [...new Set(chain)];

            // Fetch all in parallel (invoke synchronously to start immediately, catching sync throws)
            const invokeLoader = (l: string): Promise<Record<string, unknown>> => {
                try {
                    return Promise.resolve(this.loader(l, namespace));
                } catch (err) {
                    return Promise.reject(err);
                }
            };
            const results = await Promise.allSettled(uniqueChain.map(invokeLoader));

            // Notify loadErrorHandler for any rejected attempt
            for (let i = 0; i < results.length; i++) {
                const result = results[i];
                if (result.status === 'rejected') {
                    this.config.loadErrorHandler?.(result.reason, {
                        lang,
                        namespace,
                        attemptedLang: uniqueChain[i],
                    });
                }
            }

            // Check if at least one fetch succeeded
            const hasData = results.some((r) => r.status === 'fulfilled');
            if (!hasData) {
                // All fetches failed — leave namespace unloaded so a later ensureNamespaces() can retry
                return null;
            }

            // Deep merge: fallback first, then more specific locale overwrites
            let merged: Record<string, unknown> = {};
            for (let i = results.length - 1; i >= 0; i--) {
                const result = results[i];
                if (result.status === 'fulfilled') {
                    merged = this.deepMerge(merged, result.value);
                }
            }

            return merged;
        } catch (err) {
            this.config.loadErrorHandler?.(err, {
                lang,
                namespace,
                attemptedLang: lang,
            });
            console.error(
                `[angular-translation-service] Failed to load ${lang}/${namespace}:`,
                err,
            );
            return null;
        } finally {
            this.inFlightLoads.delete(dedupKey);
        }
    }

    private getOrCreateBaseSignal(key: string): Signal<string> {
        if (this.signalCache.has(key)) {
            return this.signalCache.get(key)!;
        }

        // Auto-trigger namespace loading
        const namespace = this.getNamespaceFromKey(key);
        if (namespace) {
            this.ensureNamespaces([namespace]);
        }

        const sig = computed(() => this.resolveKey(key));
        this.signalCache.set(key, sig);
        return sig;
    }

    private requestNamespaceForInstantIfNeeded(key: string): void {
        const namespace = this.getNamespaceFromKey(key);
        if (!namespace) return;

        const wasRequested = this.requestedNamespaces.has(namespace);
        if (wasRequested || this.isNamespaceLoadedForCurrentLang(namespace)) return;

        if (isDevMode() && !this.instantUnrequestedNamespaceWarnings.has(namespace)) {
            this.instantUnrequestedNamespaceWarnings.add(namespace);
            console.warn(
                `[angular-translation-service] instant("${key}") called before namespace "${namespace}" was requested. ` +
                `Call ensureNamespaces(["${namespace}"]) or use translate() for reactive lazy loading.`,
            );
        }

        void this.ensureNamespaces([namespace]);
    }

    private getNamespaceFromKey(key: string): string | undefined {
        const sepIndex = key.indexOf(this.sep);
        if (sepIndex === -1) return undefined;
        const namespace = key.substring(0, sepIndex);
        return namespace || undefined;
    }

    private isNamespaceLoadedForCurrentLang(namespace: string): boolean {
        const langDict = this.dictionaries().get(this.lang());
        return langDict?.has(namespace) ?? false;
    }

    private resolveKey(
        key: string,
        params?: Record<string, string | number>,
        explicitCount?: number,
    ): string {
        const dicts = this.dictionaries(); // auto-tracked by signal
        const currentLang = this.lang();

        const sepIndex = key.indexOf(this.sep);
        if (sepIndex === -1) return key; // no namespace separator found

        const namespace = key.substring(0, sepIndex);
        const path = key.substring(sepIndex + 1);

        const langDict = dicts.get(currentLang);
        if (!langDict?.has(namespace)) {
            // Namespace not loaded yet — return empty string to prevent FOUC
            return '';
        }

        const nsData = langDict.get(namespace);
        if (nsData == null || typeof nsData !== 'object') {
            return this.handleMissingKey(key, currentLang, namespace);
        }

        // Resolve dotted path with longest-match at each level so JSON keys that
        // contain literal dots (e.g. eventLabels["lead.captured"]) resolve when
        // the call site uses `ns:eventLabels.lead.captured`. Nested objects still
        // win when present as intermediate segments.
        const resolved = resolveDottedPath(nsData as Record<string, unknown>, path);
        if (typeof resolved === 'string') return resolved;

        if (isPluralForms(resolved)) {
            const count = explicitCount ?? this.extractPluralCount(params);
            if (count !== undefined) {
                const selected = selectPluralForm(resolved, count, currentLang);
                if (selected !== undefined) return selected;
            }
        }

        // Leaf is not a resolvable string — treat as missing key
        return this.handleMissingKey(key, currentLang, namespace);
    }

    private extractPluralCount(params?: Record<string, string | number>): number | undefined {
        if (!params) return undefined;
        if (typeof params.count === 'number') return params.count;
        if (typeof params.n === 'number') return params.n;
        const numericValues = Object.values(params).filter((v): v is number => typeof v === 'number');
        return numericValues.length === 1 ? numericValues[0] : undefined;
    }

    /**
     * Handles a key that is missing from a loaded namespace.
     * Invokes `missingKeyHandler` if configured, otherwise returns the raw key.
     */
    private handleMissingKey(key: string, lang: string, namespace: string): string {
        if (this.config.missingKeyHandler) {
            return this.config.missingKeyHandler(key, { lang, namespace });
        }
        return key;
    }

    private interpolate(
        text: string,
        params: Record<string, string | number>,
    ): string {
        // [\w-]+ supports hyphenated params like {user-name} (DT v3 #8)
        return text.replace(/\{\{?\s*([\w-]+)\s*\}?\}/g, (_, key) => {
            return params[key]?.toString() ?? `{${key}}`;
        });
    }

    /**
     * Wraps loaded dictionary data in a memoized proxy that:
     * - Returns the same Proxy instance for a given dictionary object + path
     * - Returns real values for existing keys
     * - Returns `undefined` for missing keys on plural forms objects so `forms['=0'] ?? forms.other` works
     * - Returns `createRecursiveProxy` with full path for missing keys on regular objects
     * - Guards Angular internals from getting proxy-wrapped (DT v3 #6)
     */
    private wrapWithProxy(
        data: Record<string, unknown>,
        path: string,
    ): Record<string, unknown> {
        let byPath = this.scopeProxyCache.get(data);
        if (!byPath) {
            byPath = new Map<string, Record<string, unknown>>();
            this.scopeProxyCache.set(data, byPath);
        }
        const cachedProxy = byPath.get(path);
        if (cachedProxy) {
            return cachedProxy;
        }

        const self = this;
        const isPlural = isPluralForms(data);
        const proxy = new Proxy(data, {
            get(target, prop: string | symbol): unknown {
                if (typeof prop === 'symbol') {
                    if (prop === Symbol.toPrimitive) return () => '';
                    if (prop === Symbol.iterator) return function* () { };
                    if (prop === Symbol.toStringTag) return 'TranslationScope';
                    return undefined;
                }

                // Guard Angular internals — must return undefined (DT v3 #6)
                if (prop === 'then' || prop === 'catch' || prop === 'finally') return undefined;
                if (prop === '__ngContext__' || prop === '__ngSimpleChanges__') return undefined;
                if (prop.startsWith('ng') && prop[2] === prop[2]?.toUpperCase()) return undefined;

                const value = target[prop];
                const childPath = path ? `${path}.${prop}` : prop;

                if (value === undefined) {
                    // For plural form maps, missing optional forms (e.g. '=0', 'many') must remain
                    // undefined so callers can use `forms['=0'] ?? forms[cat] ?? forms.other`.
                    if (isPlural) return undefined;
                    // Key not in dictionary — return safe proxy with full path for debugging
                    return createRecursiveProxy(childPath);
                }

                if (typeof value === 'object' && value !== null) {
                    // Nested object — wrap recursively with path tracking + memoization
                    return self.wrapWithProxy(value as Record<string, unknown>, childPath);
                }

                // Leaf value (string, number, etc.)
                return value;
            },

            has(_target, _prop) {
                return true;
            },
        });

        byPath.set(path, proxy);
        return proxy;
    }

    // ── SSR Hooks ──────────────────────────────────────────────────────

    /**
     * Returns the current dictionary state for server-side snapshot.
     * Used by TranslationTransferState to serialize loaded translations
     * into TransferState before HTML serialization.
     */
    getDictionaries(): DictionaryMap {
        return this.dictionaries();
    }

    /**
     * Replaces the entire dictionary state for client-side hydration.
     * Used by TranslationTransferState to restore translations from
     * TransferState, preventing redundant HTTP loads and hydration mismatch.
     */
    setDictionaries(dicts: DictionaryMap): void {
        this.dictionaries.set(dicts);
    }

    /**
     * Returns all namespaces requested or already loaded for the active language.
     * Ensures setLang() handles both lazy in-flight namespaces and SSR-hydrated ones.
     */
    private getKnownNamespaces(): string[] {
        const known = new Set<string>(this.requestedNamespaces);
        const currentDict = this.dictionaries().get(this.lang());
        if (currentDict) {
            for (const ns of currentDict.keys()) {
                known.add(ns);
            }
        }
        return [...known];
    }

    /**
     * Recursively deep-merges two translation dictionaries.
     * Source values overwrite target values at leaf level.
     * Nested objects are merged recursively (not replaced).
     */
    private deepMerge(
        target: Record<string, unknown>,
        source: Record<string, unknown>,
    ): Record<string, unknown> {
        const result = { ...target };

        for (const key of Object.keys(source)) {
            const sourceVal = source[key];
            const targetVal = result[key];

            if (
                typeof sourceVal === 'object' && sourceVal !== null && !Array.isArray(sourceVal) &&
                typeof targetVal === 'object' && targetVal !== null && !Array.isArray(targetVal)
            ) {
                result[key] = this.deepMerge(
                    targetVal as Record<string, unknown>,
                    sourceVal as Record<string, unknown>,
                );
            } else {
                result[key] = sourceVal;
            }
        }

        return result;
    }
}
