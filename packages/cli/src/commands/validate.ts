/**
 * ats validate — Cross-language structural validation
 *
 * Compares translation files across languages to find:
 * - Missing keys (in default lang but not target, or missing CLDR plural categories)
 * - Extra keys (in target but not default, or disallowed CLDR plural categories)
 * - Type mismatches (string vs plural/object shape differences)
 * - Empty values (including empty plural forms)
 */

import { readdirSync, existsSync, statSync } from 'fs';
import { join, resolve } from 'path';
import {
    loadNamespaces,
    collectFlatKeys,
    collectEmptyKeyPaths,
    comparePluralExactForms,
    getNestedValue,
    isNamespaceJsonFile,
    isPluralObject,
    validatePluralObjectForLocale,
} from './utils';
import { resolveDefaultLang } from './resolve-default-lang';

interface ValidateOptions {
    input: string;
    defaultLang?: string;
    strict?: boolean;
}

export interface ValidationResult {
    lang: string;
    namespace: string;
    missing: string[];
    extra: string[];
    empty: string[];
}

export async function validateTranslations(options: ValidateOptions): Promise<ValidationResult[]> {
    const inputDir = resolve(options.input);

    if (!existsSync(inputDir)) {
        console.error(`❌ Input directory not found: ${inputDir}`);
        process.exit(1);
    }

    // Discover language directories (ignoring dotfiles)
    const langDirs = readdirSync(inputDir).filter((entry) => {
        if (entry.startsWith('.')) return false;
        const fullPath = join(inputDir, entry);
        try {
            return existsSync(fullPath)
                && statSync(fullPath).isDirectory()
                && readdirSync(fullPath).some(isNamespaceJsonFile);
        } catch {
            return false;
        }
    }).sort();

    if (langDirs.length < 2) {
        console.error(`❌ Need at least 2 language directories in ${inputDir}. Found: ${langDirs.join(', ') || 'none'}`);
        process.exit(1);
    }

    const defaultLang = resolveDefaultLang(langDirs, options.defaultLang);
    const targetLangs = langDirs.filter((l) => l !== defaultLang);

    console.log(`🔍 Validating translations...`);
    console.log(`   Reference: ${defaultLang}`);
    console.log(`   Targets:   ${targetLangs.join(', ')}`);
    console.log('');

    const defaultNs = loadNamespaces(join(inputDir, defaultLang));
    const results: ValidationResult[] = [];
    let totalIssues = 0;

    // Validate reference locale's own CLDR plural forms and empty values
    for (const [ns, defaultData] of defaultNs) {
        const refMissing: string[] = [];
        const refExtra: string[] = [];
        for (const key of collectFlatKeys(defaultData)) {
            const val = getNestedValue(defaultData, key);
            if (isPluralObject(val)) {
                const pluralCheck = validatePluralObjectForLocale(val, defaultLang, key);
                refMissing.push(...pluralCheck.missing);
                refExtra.push(...pluralCheck.extra);
            }
        }
        const refEmpty = collectEmptyKeyPaths(defaultData);
        const refIssues = refMissing.length + refExtra.length + refEmpty.length;
        if (refIssues > 0) {
            totalIssues += refIssues;
            const refResult: ValidationResult = {
                lang: defaultLang,
                namespace: ns,
                missing: refMissing,
                extra: refExtra,
                empty: refEmpty,
            };
            results.push(refResult);
            logValidationResult(refResult);
        }
    }

    for (const targetLang of targetLangs) {
        const targetNs = loadNamespaces(join(inputDir, targetLang));

        for (const [ns, defaultData] of defaultNs) {
            const targetData = targetNs.get(ns);
            const defaultKeys = collectFlatKeys(defaultData);

            const result: ValidationResult = {
                lang: targetLang,
                namespace: ns,
                missing: [],
                extra: [],
                empty: [],
            };

            if (!targetData) {
                // Entire namespace missing
                result.missing = defaultKeys;
            } else {
                const targetKeys = collectFlatKeys(targetData);
                const defaultSet = new Set(defaultKeys);
                const targetSet = new Set(targetKeys);

                // Missing + CLDR plural parity
                for (const key of defaultKeys) {
                    if (!targetSet.has(key)) {
                        result.missing.push(key);
                        continue;
                    }

                    const defaultVal = getNestedValue(defaultData, key);
                    const targetVal = getNestedValue(targetData, key);
                    const defaultPlural = isPluralObject(defaultVal);
                    const targetPlural = isPluralObject(targetVal);

                    if (defaultPlural && targetPlural) {
                        const localeCheck = validatePluralObjectForLocale(targetVal, targetLang, key);
                        const exactCheck = comparePluralExactForms(defaultVal, targetVal, key);
                        result.missing.push(...localeCheck.missing, ...exactCheck.missing);
                        result.extra.push(...localeCheck.extra, ...exactCheck.extra);
                    } else if (defaultPlural && !targetPlural) {
                        result.missing.push(key);
                    } else if (!defaultPlural && targetPlural) {
                        result.extra.push(key);
                    }
                }

                // Extra: in target but not default
                for (const key of targetKeys) {
                    if (!defaultSet.has(key)) result.extra.push(key);
                }

                // Empty values (including plural forms)
                result.empty.push(...collectEmptyKeyPaths(targetData));
            }

            const issues = result.missing.length + result.extra.length + result.empty.length;
            totalIssues += issues;

            if (issues > 0) {
                results.push(result);
                logValidationResult(result);
            }
        }

        // Check for namespaces in target that don't exist in default
        for (const [ns] of targetNs) {
            if (!defaultNs.has(ns)) {
                console.log(`📦 ${targetLang}/${ns}.json`);
                console.log(`   ⚠️  Extra namespace not in ${defaultLang}`);
                console.log('');
                totalIssues++;
            }
        }
    }

    if (totalIssues === 0) {
        console.log(`✅ All translations are structurally valid across ${langDirs.length} languages.`);
    } else {
        console.log(`⚠️  Found ${totalIssues} issue(s) across ${results.length} file(s).`);
    }

    if (options.strict && totalIssues > 0) {
        process.exit(1);
    }

    return results;
}

function logValidationResult(result: ValidationResult): void {
    console.log(`📦 ${result.lang}/${result.namespace}.json`);
    if (result.missing.length > 0) {
        console.log(`   ❌ Missing: ${result.missing.length} keys`);
        for (const key of result.missing.slice(0, 10)) {
            console.log(`      - ${key}`);
        }
        if (result.missing.length > 10) {
            console.log(`      ... and ${result.missing.length - 10} more`);
        }
    }
    if (result.extra.length > 0) {
        console.log(`   ⚠️  Extra: ${result.extra.length} keys`);
        for (const key of result.extra.slice(0, 10)) {
            console.log(`      - ${key}`);
        }
    }
    if (result.empty.length > 0) {
        console.log(`   📭 Empty: ${result.empty.length} values`);
        for (const key of result.empty.slice(0, 10)) {
            console.log(`      - ${key}`);
        }
    }
    console.log('');
}
