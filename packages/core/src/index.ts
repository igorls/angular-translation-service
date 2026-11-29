// angular-translation-service — Public API

// Core service
export { TranslationService, resolveDottedPath } from './translation.service';

// Provider function
export { provideTranslation } from './provide-translation';
export type {
    LoadErrorContext,
    MissingKeyContext,
    PluralCategory,
    PluralForms,
    TranslationConfig,
    TranslationKey,
    TranslationKeyRegistry,
    TranslationLoaderFactory,
    TranslationNamespace,
    TranslationNamespaces,
    TranslationParams,
} from './types';
export { TRANSLATION_CONFIG, CURRENT_LANGUAGE } from './types';

// Plural utilities
export {
    CLDR_PLURAL_CATEGORIES,
    getPluralCategories,
    getPluralRules,
    isExactPluralKey,
    isPluralForms,
    selectPluralForm,
} from './plural';

// Language detection utilities
export {
    detectBrowserLanguage,
    detectLanguage,
    matchSupportedLanguage,
    readStorageLanguage,
    writeStorageLanguage,
} from './language-detection';

// Pipe
export { TranslatePipe } from './translate.pipe';

// Proxy utility
export { createRecursiveProxy } from './recursive-proxy';

// Loader utilities
export { httpLoader, importLoader } from './loader';
export type { TranslationLoader } from './loader';
