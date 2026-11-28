import { InjectionToken } from '@angular/core';

/**
 * CLDR cardinal plural categories supported by `Intl.PluralRules`.
 */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/**
 * Plural form map stored in a translation dictionary (e.g. `{ "=0"?: string, one?: string, many?: string, other: string }`).
 */
export interface PluralForms {
    zero?: string;
    one?: string;
    two?: string;
    few?: string;
    many?: string;
    other: string;
    '=0'?: string;
    [exact: `=${number}`]: string | undefined;
}

/**
 * Context provided to the missingKeyHandler callback.
 */
export interface MissingKeyContext {
    /** Current language code */
    lang: string;
    /** Namespace the key was looked up in */
    namespace: string;
}

/**
 * Context provided to the loadErrorHandler callback when a namespace load fails.
 */
export interface LoadErrorContext {
    /** Target language requested for the namespace */
    lang: string;
    /** Namespace that failed to load */
    namespace: string;
    /** Specific locale in the fallback chain whose loader call rejected */
    attemptedLang: string;
}

/**
 * Declaration-merge hook for generated i18n types.
 *
 * `ats generate` augments this interface with:
 * - `keys`: a union of all known `namespace:path.to.key` strings
 * - `namespaces`: the generated namespace schema map
 * - `params`: per-key placeholder parameter map
 *
 * Without augmentation, the public API falls back to permissive string keys.
 */
export interface TranslationKeyRegistry {}

/** Translation key type. Strict when generated types are registered; `string` otherwise. */
export type TranslationKey = TranslationKeyRegistry extends { keys: infer Keys }
    ? Extract<Keys, string>
    : string;

/** Namespace schema map. Strict when generated types are registered; generic otherwise. */
export type TranslationNamespaces = TranslationKeyRegistry extends { namespaces: infer Namespaces }
    ? Namespaces
    : Record<string, Record<string, unknown>>;

/** Namespace name type. Strict when generated types are registered; `string` otherwise. */
export type TranslationNamespace = Extract<keyof TranslationNamespaces, string>;

/** Placeholder params for a key. Strict when generated types are registered; permissive by default. */
export type TranslationParams<K extends string = string> =
    TranslationKeyRegistry extends { params: infer Params }
        ? K extends keyof Params
            ? Params[K] extends Record<string, string | number>
                ? Params[K]
                : Record<string, string | number>
            : Record<string, string | number>
        : Record<string, string | number>;

/**
 * Factory function invoked inside Angular's DI injection context to create a `TranslationLoader`.
 */
export type TranslationLoaderFactory = () => TranslationLoader;

/**
 * Configuration for provideTranslation().
 */
export interface TranslationConfig {
    /** Default language code (e.g., 'en') */
    defaultLang: string;

    /** All supported language codes */
    supportedLangs: string[];

    /** Fallback chain for regional locales (e.g., { 'es-AR': ['es', 'en'] }) */
    fallbackChain?: Record<string, string[]>;

    /** Namespaces preloaded before app renders (via APP_INITIALIZER) */
    coreNamespaces: string[];

    /** Namespace separator character (default: ':') */
    namespaceSeparator?: string;

    /** Translation loader function (optional if `loaderFactory` is provided) */
    loader?: TranslationLoader;

    /**
     * DI-aware factory that runs inside Angular's injection context to create the loader.
     * Allows calling `inject(...)` for services such as `HttpClient` or error reporters.
     */
    loaderFactory?: TranslationLoaderFactory;

    /** localStorage key for persisting language preference */
    storageKey?: string;

    /** Whether to auto-detect language from browser/cookie */
    detectLanguage?: boolean;

    /**
     * Called when a key is missing from a **loaded** namespace.
     * Return a string to display in place of the missing key.
     * Default: returns the raw key (e.g., 'common:nav.missing').
     *
     * Not called during loading — while a namespace is in flight,
     * the library returns '' to prevent FOUC.
     */
    missingKeyHandler?: (key: string, context: MissingKeyContext) => string;

    /**
     * Called whenever a loader invocation rejects or throws for a namespace.
     * Failed namespaces remain unloaded so a subsequent `ensureNamespaces()` can retry.
     */
    loadErrorHandler?: (error: unknown, context: LoadErrorContext) => void;
}

/**
 * Loader function signature.
 * Given a language and namespace, returns the translation dictionary.
 */
export type TranslationLoader = (
    lang: string,
    namespace: string,
) => Promise<Record<string, unknown>>;

/**
 * InjectionToken for the translation config.
 */
export const TRANSLATION_CONFIG = new InjectionToken<TranslationConfig>(
    'TRANSLATION_CONFIG',
);

/**
 * InjectionToken for SSR language detection (provided by server).
 */
export const CURRENT_LANGUAGE = new InjectionToken<string>(
    'CURRENT_LANGUAGE',
);
