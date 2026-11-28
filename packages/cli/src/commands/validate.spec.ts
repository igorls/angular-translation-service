import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { validateTranslations } from './validate';

const TEST_DIR = '/tmp/ats-test-validate';

describe('validateTranslations', () => {
    beforeEach(() => {
        rmSync(TEST_DIR, { recursive: true, force: true });
    });

    afterEach(() => {
        rmSync(TEST_DIR, { recursive: true, force: true });
    });

    function setupLanguages(
        data: Record<string, Record<string, Record<string, unknown>>>,
    ) {
        for (const [lang, namespaces] of Object.entries(data)) {
            const langDir = join(TEST_DIR, lang);
            mkdirSync(langDir, { recursive: true });
            for (const [ns, content] of Object.entries(namespaces)) {
                writeFileSync(
                    join(langDir, `${ns}.json`),
                    JSON.stringify(content, null, 2),
                );
            }
        }
    }

    it('should report no issues when translations are in sync', async () => {
        setupLanguages({
            en: { common: { title: 'Hello', nav: { home: 'Home' } } },
            'pt-BR': { common: { title: 'Olá', nav: { home: 'Início' } } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        expect(results).toHaveLength(0);
    });

    it('should detect missing keys in target language', async () => {
        setupLanguages({
            en: { common: { title: 'Hello', subtitle: 'World', nav: { home: 'Home' } } },
            'pt-BR': { common: { title: 'Olá' } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        expect(results).toHaveLength(1);
        expect(results[0].missing).toContain('subtitle');
        expect(results[0].missing).toContain('nav.home');
    });

    it('should detect extra keys in target language', async () => {
        setupLanguages({
            en: { common: { title: 'Hello' } },
            'pt-BR': { common: { title: 'Olá', orphan: 'Extra key' } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        expect(results).toHaveLength(1);
        expect(results[0].extra).toContain('orphan');
    });

    it('should detect empty values', async () => {
        setupLanguages({
            en: { common: { title: 'Hello', subtitle: 'World' } },
            'pt-BR': { common: { title: 'Olá', subtitle: '' } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        expect(results).toHaveLength(1);
        expect(results[0].empty).toContain('subtitle');
    });

    it('should handle missing entire namespace in target', async () => {
        setupLanguages({
            en: { common: { title: 'Hello' }, settings: { theme: 'Dark' } },
            'pt-BR': { common: { title: 'Olá' } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        // settings namespace is missing entirely from pt-BR
        const settingsResult = results.find((r) => r.namespace === 'settings');
        expect(settingsResult).toBeDefined();
        expect(settingsResult!.missing).toContain('theme');
    });

    it('should validate across multiple target languages', async () => {
        setupLanguages({
            en: { common: { title: 'Hello', subtitle: 'World' } },
            'pt-BR': { common: { title: 'Olá' } },
            es: { common: { title: 'Hola', subtitle: 'Mundo' } },
        });

        const results = await validateTranslations({ input: TEST_DIR });
        // pt-BR is missing subtitle, es is complete
        const ptResult = results.find((r) => r.lang === 'pt-BR');
        expect(ptResult).toBeDefined();
        expect(ptResult!.missing).toContain('subtitle');

        const esResult = results.find((r) => r.lang === 'es');
        expect(esResult).toBeUndefined(); // No issues for es
    });

    it('should use --default-lang as reference instead of alphabetically first', async () => {
        // fr is the reference, de and en are targets
        setupLanguages({
            fr: { common: { title: 'Bonjour', subtitle: 'Monde', footer: 'Pied de page' } },
            de: { common: { title: 'Hallo', subtitle: 'Welt' } },
            en: { common: { title: 'Hello', subtitle: 'World' } },
        });

        // Without defaultLang, 'de' would be reference (alphabetical),
        // and it would NOT detect missing 'footer' key in en/de.
        const resultsAlphabetical = await validateTranslations({ input: TEST_DIR });
        // de is reference, 'footer' is NOT in de, so it's not considered missing from en/fr
        const frAlpha = resultsAlphabetical.find((r) => r.lang === 'fr');
        // fr has 'footer' which is extra relative to de
        expect(frAlpha).toBeDefined();
        expect(frAlpha!.extra).toContain('footer');

        // With defaultLang: 'fr', it should detect 'footer' is missing from de and en
        const resultsExplicit = await validateTranslations({ input: TEST_DIR, defaultLang: 'fr' });
        const deResult = resultsExplicit.find((r) => r.lang === 'de');
        expect(deResult).toBeDefined();
        expect(deResult!.missing).toContain('footer');

        const enResult = resultsExplicit.find((r) => r.lang === 'en');
        expect(enResult).toBeDefined();
        expect(enResult!.missing).toContain('footer');
    });

    it('should exit with code 1 in --strict mode when issues exist (U1)', async () => {
        setupLanguages({
            en: { common: { title: 'Hello', missing: 'Missing' } },
            'pt-BR': { common: { title: 'Olá' } },
        });

        const originalExit = process.exit;
        let exitCode: number | undefined;
        process.exit = ((code?: number) => { exitCode = code; }) as any;

        try {
            await validateTranslations({ input: TEST_DIR, defaultLang: 'en', strict: true });
            expect(exitCode).toBe(1);
        } finally {
            process.exit = originalExit;
        }
    });

    it('should ignore dotfiles like .ats-hashes.json (U3)', async () => {
        setupLanguages({
            en: { common: { title: 'Hello' } },
            'pt-BR': { common: { title: 'Olá' } },
        });
        writeFileSync(join(TEST_DIR, 'pt-BR', '.ats-hashes.json'), JSON.stringify({ 'common:title': 'hash' }));

        const results = await validateTranslations({ input: TEST_DIR, defaultLang: 'en' });
        expect(results).toHaveLength(0);
    });

    it('should validate CLDR plurals per locale (en vs pt-BR) (U4)', async () => {
        setupLanguages({
            en: {
                common: {
                    items: { '=0': 'None', one: '1', other: '{n}' },
                },
            },
            'pt-BR': {
                common: {
                    items: { '=0': 'Nenhum', one: '1', many: '{n}', other: '{n}' },
                },
            },
        });

        const validResults = await validateTranslations({ input: TEST_DIR, defaultLang: 'en' });
        expect(validResults).toHaveLength(0);

        // Now remove pt-BR 'many' and add invalid 'few'
        writeFileSync(
            join(TEST_DIR, 'pt-BR', 'common.json'),
            JSON.stringify({ items: { '=0': 'Nenhum', one: '1', few: 'poucos', other: '{n}' } }),
        );
        const invalidResults = await validateTranslations({ input: TEST_DIR, defaultLang: 'en' });
        expect(invalidResults).toHaveLength(1);
        expect(invalidResults[0].missing).toContain('items.many');
        expect(invalidResults[0].extra).toContain('items.few');
    });
});
