import { describe, it, expect } from 'bun:test';
import {
    detectLanguage,
    readStorageLanguage,
    writeStorageLanguage,
} from './language-detection';

describe('detectLanguage', () => {
    // ── localStorage detection ────────────────────────────────────────

    it('should return stored language from localStorage', () => {
        const originalLocalStorage = globalThis.localStorage;
        const store: Record<string, string> = { 'app-lang': 'pt-BR' };
        (globalThis as any).localStorage = {
            getItem: (key: string) => store[key] ?? null,
            setItem: (key: string, val: string) => { store[key] = val; },
        };

        const result = detectLanguage(
            ['en', 'pt-BR', 'es'],
            'en',
            { storageKey: 'app-lang' },
        );
        expect(result).toBe('pt-BR');

        (globalThis as any).localStorage = originalLocalStorage;
    });

    it('should skip localStorage if stored language is not supported', () => {
        const store: Record<string, string> = { 'app-lang': 'fr' };
        (globalThis as any).localStorage = {
            getItem: (key: string) => store[key] ?? null,
        };

        const result = detectLanguage(
            ['en', 'pt-BR'],
            'en',
            { storageKey: 'app-lang' },
        );
        expect(result).toBe('en'); // falls through to default

        delete (globalThis as any).localStorage;
    });

    // ── Browser language detection ────────────────────────────────────

    it('should detect exact match from navigator.language', () => {
        const origNav = globalThis.navigator;
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'pt-BR', languages: ['pt-BR', 'en'] },
            writable: true,
            configurable: true,
        });

        const result = detectLanguage(['en', 'pt-BR', 'es'], 'en');
        expect(result).toBe('pt-BR');

        Object.defineProperty(globalThis, 'navigator', {
            value: origNav,
            writable: true,
            configurable: true,
        });
    });

    it('should match base language when exact is not supported', () => {
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'pt', languages: ['pt'] },
            writable: true,
            configurable: true,
        });

        const result = detectLanguage(['en', 'pt-BR', 'es'], 'en');
        expect(result).toBe('pt-BR'); // pt matches pt-BR

        Object.defineProperty(globalThis, 'navigator', {
            value: undefined,
            writable: true,
            configurable: true,
        });
    });

    // ── Default fallback ──────────────────────────────────────────────

    it('should return default language when nothing matches', () => {
        // No localStorage, no navigator
        const result = detectLanguage(['en', 'pt-BR'], 'en');
        expect(result).toBe('en');
    });

    // ── navigator.languages & try/catch storage (U8) ──────────────────

    it('should iterate navigator.languages in preference order', () => {
        const origNav = globalThis.navigator;
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'fr-FR', languages: ['fr-FR', 'de-DE', 'pt-PT', 'en'] },
            writable: true,
            configurable: true,
        });

        try {
            const result = detectLanguage(['en', 'pt-BR'], 'en');
            expect(result).toBe('pt-BR');
        } finally {
            Object.defineProperty(globalThis, 'navigator', {
                value: origNav,
                writable: true,
                configurable: true,
            });
        }
    });

    it('should match navigator.languages case-insensitively', () => {
        const origNav = globalThis.navigator;
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'en-US', languages: ['pt-br', 'en-US'] },
            writable: true,
            configurable: true,
        });

        try {
            const result = detectLanguage(['en', 'pt-BR'], 'en');
            expect(result).toBe('pt-BR');
        } finally {
            Object.defineProperty(globalThis, 'navigator', {
                value: origNav,
                writable: true,
                configurable: true,
            });
        }
    });

    it('should swallow localStorage read/write errors gracefully', () => {
        const originalLocalStorage = globalThis.localStorage;
        (globalThis as any).localStorage = {
            getItem: () => {
                throw new Error('SecurityError');
            },
            setItem: () => {
                throw new Error('QuotaExceededError');
            },
        };

        try {
            expect(readStorageLanguage('app-lang', ['en', 'pt-BR'])).toBeUndefined();
            expect(() => writeStorageLanguage('app-lang', 'pt-BR')).not.toThrow();
            expect(detectLanguage(['en', 'pt-BR'], 'en', { storageKey: 'app-lang' })).toBe('en');
        } finally {
            (globalThis as any).localStorage = originalLocalStorage;
        }
    });
});
