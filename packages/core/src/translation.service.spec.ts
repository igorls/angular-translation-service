import '@angular/compiler';
import { describe, it, expect, beforeEach, mock } from 'bun:test';
import {
    ApplicationRef,
    InjectionToken,
    Injector,
    computed,
    createEnvironmentInjector,
    inject,
    type EnvironmentInjector,
} from '@angular/core';
import { TranslationService } from './translation.service';
import { provideTranslation } from './provide-translation';
import { TRANSLATION_CONFIG, type TranslationConfig } from './types';

/**
 * Creates a mock loader that returns pre-configured dictionaries.
 */
function createMockLoader(data: Record<string, Record<string, Record<string, unknown>>>) {
    return mock((lang: string, namespace: string) => {
        const langData = data[lang];
        if (!langData || !langData[namespace]) {
            return Promise.reject(new Error(`No data for ${lang}/${namespace}`));
        }
        return Promise.resolve(structuredClone(langData[namespace]));
    });
}

function createService(
    overrides: Partial<TranslationConfig> & { loader: TranslationConfig['loader'] },
    ssrLang?: string,
): TranslationService {
    const config: TranslationConfig = {
        defaultLang: 'en',
        supportedLangs: ['en', 'pt-BR', 'es'],
        coreNamespaces: ['common'],
        namespaceSeparator: ':',
        detectLanguage: false,
        ...overrides,
    };
    return TranslationService.create(config, ssrLang);
}

describe('TranslationService', () => {
    // ── Language Initialization ───────────────────────────────────────

    describe('language initialization', () => {
        it('should default to defaultLang', () => {
            const loader = createMockLoader({ en: { common: { title: 'Hi' } } });
            const service = createService({ loader });
            expect(service.lang()).toBe('en');
        });

        it('should use SSR language when provided', () => {
            const loader = createMockLoader({ 'pt-BR': { common: { title: 'Oi' } } });
            const service = createService({ loader }, 'pt-BR');
            expect(service.lang()).toBe('pt-BR');
        });
    });

    // ── ensureNamespaces ──────────────────────────────────────────────

    describe('ensureNamespaces', () => {
        it('should load a namespace via the loader', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);
            expect(loader).toHaveBeenCalledWith('en', 'common');
        });

        it('should deduplicate concurrent loads for the same namespace', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });

            const p1 = service.ensureNamespaces(['common']);
            const p2 = service.ensureNamespaces(['common']);
            await Promise.all([p1, p2]);

            expect(loader).toHaveBeenCalledTimes(1);
        });

        it('should not reload already-loaded namespaces', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });

            await service.ensureNamespaces(['common']);
            await service.ensureNamespaces(['common']);

            expect(loader).toHaveBeenCalledTimes(1);
        });
    });

    // ── translate() ───────────────────────────────────────────────────

    describe('translate()', () => {
        it('should return a signal resolving to the translated string', async () => {
            const loader = createMockLoader({ en: { common: { greeting: 'Hello' } } });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig = service.translate('common:greeting');
            expect(sig()).toBe('Hello');
        });

        it('should return empty string when namespace is not loaded (FOUC prevention)', () => {
            const loader = createMockLoader({});
            const service = createService({ loader });

            const sig = service.translate('missing:key.path');
            expect(sig()).toBe('');
        });

        it('should resolve nested dotted paths', async () => {
            const loader = createMockLoader({
                en: { common: { nav: { home: 'Home', about: 'About' } } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            expect(service.translate('common:nav.home')()).toBe('Home');
            expect(service.translate('common:nav.about')()).toBe('About');
        });

        it('should resolve literal keys that contain dots (longest match)', async () => {
            const loader = createMockLoader({
                en: {
                    operator: {
                        apiAccess: {
                            webhooks: {
                                eventLabels: {
                                    'lead.captured': 'A new lead was captured',
                                    'handoff.requested': 'A handoff was requested',
                                },
                            },
                        },
                    },
                },
            });
            const service = createService({ loader, coreNamespaces: [] });
            await service.ensureNamespaces(['operator']);

            expect(service.instant('operator:apiAccess.webhooks.eventLabels.lead.captured')).toBe(
                'A new lead was captured',
            );
            expect(
                service.translate('operator:apiAccess.webhooks.eventLabels.handoff.requested')(),
            ).toBe('A handoff was requested');
        });

        it('should prefer nested objects when intermediate segments exist', async () => {
            const loader = createMockLoader({
                en: {
                    common: {
                        nav: {
                            home: 'Nested Home',
                            'home.page': 'Literal home.page',
                        },
                    },
                },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            // "nav.home" resolves via nested object (nav → home), not a missing literal.
            expect(service.instant('common:nav.home')).toBe('Nested Home');
            // Longer literal still wins when requested as nav.home.page → "home.page" key.
            expect(service.instant('common:nav.home.page')).toBe('Literal home.page');
        });

        it('should cache base key signals', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig1 = service.translate('common:title');
            const sig2 = service.translate('common:title');
            expect(sig1).toBe(sig2);
        });

        it('should interpolate params using {{ }} syntax', async () => {
            const loader = createMockLoader({
                en: { common: { greeting: 'Hello, {{name}}!' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig = service.translate('common:greeting', { name: 'Igor' });
            expect(sig()).toBe('Hello, Igor!');
        });

        it('should interpolate params using { } syntax', async () => {
            const loader = createMockLoader({
                en: { common: { greeting: 'Hello, {name}!' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig = service.translate('common:greeting', { name: 'Igor' });
            expect(sig()).toBe('Hello, Igor!');
        });

        it('should return uncached signal for parameterized calls (memory leak prevention)', async () => {
            const loader = createMockLoader({
                en: { common: { greeting: 'Hello, {name}!' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig1 = service.translate('common:greeting', { name: 'A' });
            const sig2 = service.translate('common:greeting', { name: 'B' });
            expect(sig1).not.toBe(sig2);
        });

        it('should auto-trigger namespace loading from key prefix', async () => {
            const loader = createMockLoader({
                en: { settings: { theme: 'Dark' } },
            });
            const service = createService({ loader, coreNamespaces: [] });

            const sig = service.translate('settings:theme');

            // Wait for the async load to complete
            await new Promise((r) => setTimeout(r, 20));
            expect(sig()).toBe('Dark');
        });
    });

    // ── instant() ─────────────────────────────────────────────────────

    describe('instant()', () => {
        it('should return the translation string synchronously', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello World' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:title')).toBe('Hello World');
        });

        it('should return empty string when namespace is not loaded (FOUC prevention)', () => {
            const loader = createMockLoader({});
            const service = createService({ loader });
            const originalWarn = console.warn;
            const warnSpy = mock(() => { });
            console.warn = warnSpy;

            try {
                expect(service.instant('missing:key')).toBe('');
                expect(warnSpy).toHaveBeenCalledTimes(1);
            } finally {
                console.warn = originalWarn;
            }
        });

        it('should warn once and auto-request a never-requested lazy namespace', async () => {
            const loader = createMockLoader({
                en: { settings: { theme: 'Dark' } },
            });
            const service = createService({ loader, coreNamespaces: [] });
            const originalWarn = console.warn;
            const warnSpy = mock(() => { });
            console.warn = warnSpy;

            try {
                expect(service.instant('settings:theme')).toBe('');
                expect(warnSpy).toHaveBeenCalledTimes(1);
                expect(loader).toHaveBeenCalledWith('en', 'settings');

                await new Promise((r) => setTimeout(r, 20));

                expect(service.instant('settings:theme')).toBe('Dark');
                expect(warnSpy).toHaveBeenCalledTimes(1);
            } finally {
                console.warn = originalWarn;
            }
        });

        it('should not warn or duplicate loads for an already-requested namespace', async () => {
            let resolveLoad: ((value: Record<string, unknown>) => void) | undefined;
            const loader = mock((_lang: string, _namespace: string) =>
                new Promise<Record<string, unknown>>((resolve) => {
                    resolveLoad = resolve;
                }),
            );
            const service = createService({ loader, coreNamespaces: [] });
            const originalWarn = console.warn;
            const warnSpy = mock(() => { });

            const sig = service.translate('settings:theme');
            expect(sig()).toBe('');
            expect(loader).toHaveBeenCalledTimes(1);

            console.warn = warnSpy;
            try {
                expect(service.instant('settings:theme')).toBe('');
                expect(warnSpy).not.toHaveBeenCalled();
                expect(loader).toHaveBeenCalledTimes(1);

                resolveLoad?.({ theme: 'Dark' });
                await new Promise((r) => setTimeout(r, 20));

                expect(sig()).toBe('Dark');
            } finally {
                console.warn = originalWarn;
            }
        });

        it('should return the raw key when namespace IS loaded but key is missing', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:nonexistent.key')).toBe('common:nonexistent.key');
        });

        it('should invoke missingKeyHandler for missing keys in loaded namespaces', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({
                loader,
                missingKeyHandler: (key, ctx) => `[MISSING: ${ctx.namespace}/${key}]`,
            });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:nonexistent')).toBe('[MISSING: common/common:nonexistent]');
        });

        it('should interpolate params', async () => {
            const loader = createMockLoader({
                en: { common: { count: '{n} items' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:count', { n: 42 })).toBe('42 items');
        });
    });

    // ── select() ──────────────────────────────────────────────────────

    describe('select()', () => {
        it('should return undefined before namespace loads (Truthiness Trap fix)', () => {
            const loader = createMockLoader({});
            const service = createService({ loader, coreNamespaces: [] });

            const scope = service.select('unloaded');
            expect(scope()).toBeUndefined();
        });

        it('should return data after namespace loads', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const scope = service.select('common');
            expect(scope()).toBeDefined();
            expect((scope() as any).title).toBe('Hello');
        });

        it('should return proxy-wrapped data for safe deep access', async () => {
            const loader = createMockLoader({
                en: { common: { nav: { home: 'Home' } } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const scope = service.select('common');
            const data = scope()!;
            expect((data as any).nav.home).toBe('Home');
        });

        it('should return safe proxy for missing keys', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const scope = service.select('common');
            const data = scope()!;
            expect(() => (data as any).nonexistent.deeply.nested).not.toThrow();
        });

        it('should cache select() signals for same namespace', () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({ loader });

            const a = service.select('common');
            const b = service.select('common');
            expect(a).toBe(b);
        });
    });

    // ── setLang() ─────────────────────────────────────────────────────

    describe('setLang()', () => {
        it('should switch the language signal', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
                'pt-BR': { common: { title: 'Olá' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            expect(service.lang()).toBe('en');
            await service.setLang('pt-BR');
            expect(service.lang()).toBe('pt-BR');
        });

        it('should reload cached namespaces for new language', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
                'pt-BR': { common: { title: 'Olá' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            await service.setLang('pt-BR');

            expect(loader).toHaveBeenCalledWith('pt-BR', 'common');
        });

        it('should update translate() signals after lang switch', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
                'pt-BR': { common: { title: 'Olá' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const sig = service.translate('common:title');
            expect(sig()).toBe('Hello');

            await service.setLang('pt-BR');
            expect(sig()).toBe('Olá');
        });

        it('should warn and skip unsupported languages', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });
            const originalWarn = console.warn;
            const warnSpy = mock(() => { });
            console.warn = warnSpy;

            try {
                await service.setLang('fr');

                expect(service.lang()).toBe('en');
                expect(warnSpy).toHaveBeenCalled();
            } finally {
                console.warn = originalWarn;
            }
        });
    });

    // ── ready signal ──────────────────────────────────────────────────

    describe('ready signal', () => {
        it('should be false before core namespaces load', () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });
            expect(service.ready()).toBe(false);
        });

        it('should be true after all core namespaces load', async () => {
            const loader = createMockLoader({ en: { common: { title: 'Hello' } } });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);
            expect(service.ready()).toBe(true);
        });
    });

    // ── Fallback Language Chains ──────────────────────────────────────

    describe('fallback chains', () => {
        it('should deep-merge fallback translations', async () => {
            const loader = createMockLoader({
                en: { common: { nav: { home: 'Home', about: 'About', contact: 'Contact' } } },
                'pt-BR': { common: { nav: { home: 'Início' } } },
            });
            const service = createService({
                loader,
                defaultLang: 'pt-BR',
                fallbackChain: { 'pt-BR': ['en'] },
                coreNamespaces: ['common'],
            });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:nav.home')).toBe('Início');
            expect(service.instant('common:nav.about')).toBe('About');
            expect(service.instant('common:nav.contact')).toBe('Contact');
        });

        it('should handle deeply nested fallback merging', async () => {
            const loader = createMockLoader({
                en: { common: { settings: { theme: { dark: 'Dark', light: 'Light' } } } },
                es: { common: { settings: { theme: { dark: 'Oscuro' } } } },
                'es-AR': { common: {} },
            });
            const service = createService({
                loader,
                defaultLang: 'es-AR',
                supportedLangs: ['en', 'es', 'es-AR'],
                fallbackChain: { 'es-AR': ['es', 'en'] },
                coreNamespaces: ['common'],
            });
            await service.ensureNamespaces(['common']);

            expect(service.instant('common:settings.theme.dark')).toBe('Oscuro');
            expect(service.instant('common:settings.theme.light')).toBe('Light');
        });
    });

    // ── Colon Separator ───────────────────────────────────────────────

    describe('colon separator', () => {
        it('should parse namespace:key.path correctly', async () => {
            const loader = createMockLoader({
                en: { app: { errors: { not_found: 'Not found' } } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['app']);

            expect(service.instant('app:errors.not_found')).toBe('Not found');
        });

        it('should return full key when no separator found', () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' } },
            });
            const service = createService({ loader });

            expect(service.instant('no_namespace')).toBe('no_namespace');
        });
    });

    // ── CLDR Plurals (U4) ─────────────────────────────────────────────

    describe('CLDR plurals (U4)', () => {
        const pluralDicts = {
            en: {
                common: {
                    items: {
                        '=0': 'No items',
                        one: '{count} item',
                        other: '{count} items',
                    },
                    plainPlural: {
                        one: '1 file',
                        other: '{n} files',
                    },
                },
            },
            'pt-BR': {
                common: {
                    items: {
                        '=0': 'Nenhum item',
                        one: '{count} item',
                        many: '{count} de itens',
                        other: '{count} itens',
                    },
                    plainPlural: {
                        one: '1 arquivo',
                        many: '{n} de arquivos',
                        other: '{n} arquivos',
                    },
                },
            },
            pl: {
                common: {
                    items: {
                        one: '{count} element',
                        few: '{count} elementy',
                        many: '{count} elementów',
                        other: '{count} elementu',
                    },
                },
            },
        };

        it('should prefer exact =0 over CLDR category and interpolate count', async () => {
            const loader = createMockLoader(pluralDicts);
            const service = createService({
                loader,
                supportedLangs: ['en', 'pt-BR', 'pl'],
            });
            await service.ensureNamespaces(['common']);

            expect(service.instantPlural('common:items', 0)).toBe('No items');
            expect(service.instantPlural('common:items', 1)).toBe('1 item');
            expect(service.instantPlural('common:items', 3)).toBe('3 items');
            expect(service.plural('common:items', 2)()).toBe('2 items');
        });

        it('should resolve pt-BR CLDR categories (one, many, other) + =0', async () => {
            const loader = createMockLoader(pluralDicts);
            const service = createService({
                loader,
                defaultLang: 'pt-BR',
                supportedLangs: ['en', 'pt-BR', 'pl'],
            });
            await service.ensureNamespaces(['common']);

            // In pt-BR, Intl.PluralRules selects 'one' for 0, so =0 must take precedence
            expect(service.instantPlural('common:items', 0)).toBe('Nenhum item');
            expect(service.instantPlural('common:items', 1)).toBe('1 item');
            expect(service.instantPlural('common:items', 2)).toBe('2 itens');
            expect(service.instantPlural('common:items', 1_000_000)).toBe('1000000 de itens');
            // Without =0, 0 resolves to pt-BR's CLDR category ('one')
            expect(service.instantPlural('common:plainPlural', 0)).toBe('1 arquivo');
        });

        it('should resolve Polish CLDR categories (one, few, many)', async () => {
            const loader = createMockLoader(pluralDicts);
            const service = createService({
                loader,
                defaultLang: 'pl',
                supportedLangs: ['en', 'pt-BR', 'pl'],
            });
            await service.ensureNamespaces(['common']);

            expect(service.instantPlural('common:items', 1)).toBe('1 element');
            expect(service.instantPlural('common:items', 2)).toBe('2 elementy');
            expect(service.instantPlural('common:items', 5)).toBe('5 elementów');
        });

        it('should resolve plural objects in translate()/instant() when count param is supplied', async () => {
            const loader = createMockLoader(pluralDicts);
            const service = createService({
                loader,
                supportedLangs: ['en', 'pt-BR', 'pl'],
            });
            await service.ensureNamespaces(['common']);

            expect(service.translate('common:items', { count: 0 })()).toBe('No items');
            expect(service.instant('common:items', { count: 4 })).toBe('4 items');
        });

        it('should keep missing optional plural keys undefined on select() proxies', async () => {
            const loader = createMockLoader(pluralDicts);
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const scope = service.select('common');
            const forms = (scope() as any).plainPlural;
            expect(forms['=0']).toBeUndefined();
            expect(forms.one).toBe('1 file');
            expect(forms.other).toBe('{n} files');
        });
    });

    // ── Loader Error Hook, Retry, and DI Factory (U5) ─────────────────

    describe('loader error handling, retry, and DI loaderFactory (U5)', () => {
        it('should invoke loadErrorHandler on async rejection and synchronous throw', async () => {
            const errors: Array<{ error: unknown; lang: string; namespace: string; attemptedLang: string }> = [];
            let callCount = 0;
            const loader = mock((lang: string, ns: string) => {
                callCount++;
                if (callCount === 1) {
                    return Promise.reject(new Error('network error'));
                }
                throw new Error('sync boom');
            });

            const service = createService({
                loader,
                loadErrorHandler: (error, ctx) => {
                    errors.push({ error, ...ctx });
                },
            });

            await service.ensureNamespaces(['pane']);
            await service.ensureNamespaces(['mesh']);

            expect(errors).toHaveLength(2);
            expect(errors[0]).toMatchObject({
                lang: 'en',
                namespace: 'pane',
                attemptedLang: 'en',
            });
            expect((errors[0].error as Error).message).toBe('network error');
            expect(errors[1]).toMatchObject({
                lang: 'en',
                namespace: 'mesh',
                attemptedLang: 'en',
            });
            expect((errors[1].error as Error).message).toBe('sync boom');
        });

        it('should retry a failed namespace on a later ensureNamespaces() and populate signals', async () => {
            let shouldFail = true;
            const loader = mock((_lang: string, _ns: string) => {
                if (shouldFail) {
                    return Promise.reject(new Error('chunk missing'));
                }
                return Promise.resolve({ heading: 'Loaded after retry' });
            });

            const service = createService({ loader, coreNamespaces: [] });
            const scope = service.select('pane');
            const keySig = service.translate('pane:heading');

            await new Promise((r) => setTimeout(r, 10));
            expect(scope()).toBeUndefined();
            expect(keySig()).toBe('');

            shouldFail = false;
            await service.ensureNamespaces(['pane']);

            expect(loader).toHaveBeenCalledTimes(2);
            expect((scope() as any).heading).toBe('Loaded after retry');
            expect(keySig()).toBe('Loaded after retry');
        });

        it('should run loaderFactory inside Angular DI injection context', async () => {
            const PREFIX_TOKEN = new InjectionToken<string>('PREFIX_TOKEN');
            const rootInjector = Injector.create({
                providers: [{ provide: PREFIX_TOKEN, useValue: 'DI:' }],
            });

            const envProviders = provideTranslation({
                defaultLang: 'en',
                supportedLangs: ['en'],
                coreNamespaces: ['common'],
                loaderFactory: () => {
                    const prefix = inject(PREFIX_TOKEN);
                    return async (_lang, _ns) => ({ greeting: `${prefix} hello` });
                },
            });

            const envInjector = createEnvironmentInjector(
                [envProviders, TranslationService],
                rootInjector as EnvironmentInjector,
            );

            try {
                const resolvedConfig = envInjector.get(TRANSLATION_CONFIG);
                expect(typeof resolvedConfig.loader).toBe('function');

                const service = envInjector.get(TranslationService);
                await service.ensureNamespaces(['common']);
                expect(service.instant('common:greeting')).toBe('DI: hello');
            } finally {
                envInjector.destroy();
            }
        });
    });

    // ── Zoneless No-Tick (U6) ─────────────────────────────────────────

    describe('zoneless change detection (U6)', () => {
        it('should not call appRef.tick() after namespace loads or setLang', async () => {
            const tickSpy = mock(() => {});
            const rootInjector = Injector.create({
                providers: [
                    { provide: ApplicationRef, useValue: { tick: tickSpy } },
                    {
                        provide: TRANSLATION_CONFIG,
                        useValue: {
                            defaultLang: 'en',
                            supportedLangs: ['en', 'pt-BR'],
                            coreNamespaces: ['common'],
                            loader: createMockLoader({
                                en: { common: { title: 'Hello' } },
                                'pt-BR': { common: { title: 'Olá' } },
                            }),
                        } satisfies TranslationConfig,
                    },
                    TranslationService,
                ],
            });

            const service = rootInjector.get(TranslationService);
            await service.ensureNamespaces(['common']);
            await service.setLang('pt-BR');

            expect(service.instant('common:title')).toBe('Olá');
            expect(tickSpy).not.toHaveBeenCalled();
        });
    });

    // ── Memoized Scope Proxies (U7) ───────────────────────────────────

    describe('memoized scope proxies (U7)', () => {
        it('should return the same proxy instances for repeated reads of the same dictionary object', async () => {
            const loader = createMockLoader({
                en: { common: { nav: { home: 'Home', nested: { label: 'Nested' } } } },
                'pt-BR': { common: { nav: { home: 'Início', nested: { label: 'Aninhado' } } } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common']);

            const scope = service.select('common');
            const root1 = scope() as any;
            const root2 = scope() as any;
            expect(root1).toBe(root2);
            expect(root1.nav).toBe(root2.nav);
            expect(root1.nav.nested).toBe(root2.nav.nested);

            await service.setLang('pt-BR');
            const ptRoot = scope() as any;
            expect(ptRoot).not.toBe(root1);
            expect(ptRoot.nav).toBe((scope() as any).nav);
            expect(ptRoot.nav.home).toBe('Início');
        });
    });

    // ── Initial Language Resolution & Validation (U8) ─────────────────

    describe('initial language detection and validation (U8)', () => {
        it('should reject unsupported CURRENT_LANGUAGE and fall back to browser/default', () => {
            const loader = createMockLoader({});
            const service = createService({ loader, supportedLangs: ['en', 'pt-BR'] }, 'fr');
            expect(service.lang()).toBe('en');
        });

        it('should detect over navigator.languages when detectLanguage is true', () => {
            const origNav = globalThis.navigator;
            Object.defineProperty(globalThis, 'navigator', {
                value: { language: 'fr-FR', languages: ['fr-FR', 'pt-PT'] },
                writable: true,
                configurable: true,
            });

            try {
                const loader = createMockLoader({});
                const service = createService({
                    loader,
                    detectLanguage: true,
                    supportedLangs: ['en', 'pt-BR'],
                });
                expect(service.lang()).toBe('pt-BR');
            } finally {
                Object.defineProperty(globalThis, 'navigator', {
                    value: origNav,
                    writable: true,
                    configurable: true,
                });
            }
        });

        it('should survive throwing localStorage during init and setLang', async () => {
            const origStorage = globalThis.localStorage;
            (globalThis as any).localStorage = {
                getItem: () => {
                    throw new Error('SecurityError');
                },
                setItem: () => {
                    throw new Error('SecurityError');
                },
            };

            try {
                const loader = createMockLoader({
                    en: { common: { title: 'Hello' } },
                    'pt-BR': { common: { title: 'Olá' } },
                });
                const service = createService({ loader, storageKey: 'ats-lang' });
                expect(service.lang()).toBe('en');

                await service.ensureNamespaces(['common']);
                await service.setLang('pt-BR');
                expect(service.lang()).toBe('pt-BR');
            } finally {
                (globalThis as any).localStorage = origStorage;
            }
        });
    });

    // ── Atomic setLang & Skip Already-Loaded Namespaces (U10) ─────────

    describe('atomic setLang and skipping loaded namespaces (U10)', () => {
        it('should skip namespaces already loaded for the target language', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' }, pane: { heading: 'Pane' } },
                'pt-BR': { common: { title: 'Olá' }, pane: { heading: 'Painel' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common', 'pane']);
            expect(loader).toHaveBeenCalledTimes(2);

            await service.setLang('pt-BR');
            expect(loader).toHaveBeenCalledTimes(4);

            // Switching back to 'en' should make ZERO loader calls
            await service.setLang('en');
            expect(loader).toHaveBeenCalledTimes(4);
            expect(service.instant('common:title')).toBe('Hello');
            expect(service.instant('pane:heading')).toBe('Pane');
        });

        it('should commit multiple loaded namespaces and switch lang in one atomic update', async () => {
            const loader = createMockLoader({
                en: { common: { title: 'Hello' }, pane: { heading: 'Pane' }, mesh: { label: 'Mesh' } },
                'pt-BR': { common: { title: 'Olá' }, pane: { heading: 'Painel' }, mesh: { label: 'Malha' } },
            });
            const service = createService({ loader });
            await service.ensureNamespaces(['common', 'pane', 'mesh']);

            const events: string[] = [];
            const origUpdate = (service as any).dictionaries.update.bind((service as any).dictionaries);
            (service as any).dictionaries.update = (fn: any) => {
                events.push('dictionaries.update');
                return origUpdate(fn);
            };
            const origLangSet = service.lang.set.bind(service.lang);
            service.lang.set = (val: string) => {
                events.push(`lang.set(${val})`);
                return origLangSet(val);
            };

            const combined = computed(() =>
                `${service.lang()}|${service.translate('common:title')()}|${service.translate('pane:heading')()}|${service.translate('mesh:label')()}`,
            );
            expect(combined()).toBe('en|Hello|Pane|Mesh');

            await service.setLang('pt-BR');

            // One atomic dictionaries.update for all 3 namespaces followed immediately by lang.set
            expect(events).toEqual(['dictionaries.update', 'lang.set(pt-BR)']);
            expect(combined()).toBe('pt-BR|Olá|Painel|Malha');
        });
    });
});
