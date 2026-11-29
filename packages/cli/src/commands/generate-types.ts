/**
 * ats generate — Generate TypeScript interfaces from JSON translation files
 *
 * Ported from: duo-fusion-next/scripts/generate-i18n-types.ts
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, basename, resolve } from 'path';
import {
    GENERATED_FILE_HEADER,
    collectPlaceholdersForValue,
    isPluralObject,
    listNamespaceFiles,
} from './utils';

interface GenerateOptions {
    input: string;
    output: string;
    check?: boolean;
}

export async function generateTypes(options: GenerateOptions): Promise<void> {
    const inputDir = resolve(options.input);
    const outputFile = resolve(options.output);

    if (!existsSync(inputDir)) {
        console.error(`❌ Input directory not found: ${inputDir}`);
        process.exit(1);
    }

    console.log('🔄 Generating i18n types...');
    console.log(`   Input:  ${inputDir}`);
    console.log(`   Output: ${outputFile}`);

    const files = listNamespaceFiles(inputDir);

    if (files.length === 0) {
        console.error(`❌ No JSON files found in ${inputDir}`);
        process.exit(1);
    }

    const namespaces: string[] = [];
    const typeDefinitions: string[] = [];
    const flatKeyDefinitions: string[] = [];
    const paramDefinitions: string[] = [];

    for (const file of files) {
        const namespace = basename(file, '.json');
        namespaces.push(namespace);

        const content = JSON.parse(readFileSync(join(inputDir, file), 'utf-8'));
        const typeDef = generateTypeDefinition(content);
        const flatEntries = collectKeyValueEntries(content, namespace);

        const nsKey = formatPropertyKey(namespace);

        typeDefinitions.push(`  ${nsKey}: ${typeDef};`);

        const keyLiterals = flatEntries.map((entry) => `'${entry.key}'`).join(' | ') || 'never';
        flatKeyDefinitions.push(`  ${nsKey}: ${keyLiterals};`);

        for (const entry of flatEntries) {
            const placeholders = collectPlaceholdersForValue(entry.value);
            const paramsType = formatParamsType(placeholders);
            paramDefinitions.push(`  '${entry.key}': ${paramsType};`);
        }
    }

    const output = `${GENERATED_FILE_HEADER}
// Do not edit manually. Run: npx ats generate

export const I18N_NAMESPACES = [
${namespaces.map((n) => `  '${n}',`).join('\n')}
] as const;

export type I18nNamespace = typeof I18N_NAMESPACES[number];

export interface I18nPluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
  '=0'?: string;
  [exact: \`=\${number}\`]: string | undefined;
}

export interface I18nTypes {
${typeDefinitions.join('\n')}
}

export interface I18nKeys {
${flatKeyDefinitions.join('\n')}
}

export interface I18nParams {
${paramDefinitions.join('\n')}
}

export type I18nTranslationKey = I18nKeys[keyof I18nKeys];

export type TranslationKey = I18nKeys[keyof I18nKeys];

declare module '@angular-translation-service/core' {
  interface TranslationKeyRegistry {
    keys: I18nKeys[keyof I18nKeys];
    namespaces: I18nTypes;
    params: I18nParams;
  }
}
`;

    if (options.check) {
        // CI mode: assert file is in sync
        if (!existsSync(outputFile)) {
            console.error('❌ Generated types file does not exist. Run: npx ats generate');
            process.exit(1);
        }
        const existing = readFileSync(outputFile, 'utf-8');
        if (existing !== output) {
            console.error('❌ Generated types are out of sync with JSON source. Run: npx ats generate');
            process.exit(1);
        }
        console.log('✅ Types are in sync.');
        return;
    }

    writeFileSync(outputFile, output);
    console.log(`✅ Generated ${outputFile}`);
    console.log(`   ${namespaces.length} namespaces found.`);
}

function formatPropertyKey(key: string): string {
    return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? key : `'${key}'`;
}

function formatParamsType(placeholders: string[]): string {
    if (placeholders.length === 0) {
        return 'Record<string, never>';
    }
    const fields = placeholders.map((name) => `${formatPropertyKey(name)}: string | number`);
    return `{ ${fields.join('; ')} }`;
}

function collectKeyValueEntries(
    obj: unknown,
    prefix: string,
    isRoot = true,
): Array<{ key: string; value: unknown }> {
    if (typeof obj !== 'object' || obj === null) return [];
    const entries: Array<{ key: string; value: unknown }> = [];
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = isRoot ? `${prefix}:${key}` : `${prefix}.${key}`;
        if (typeof value === 'string' || typeof value === 'number' || isPluralObject(value)) {
            entries.push({ key: fullKey, value });
        } else if (typeof value === 'object' && value !== null) {
            entries.push(...collectKeyValueEntries(value, fullKey, false));
        }
    }
    return entries;
}

function generateTypeDefinition(obj: unknown, indent = 4): string {
    if (typeof obj !== 'object' || obj === null) return 'string';
    if (isPluralObject(obj)) return 'I18nPluralForms';

    const lines: string[] = [];
    const spaces = ' '.repeat(indent);

    for (const [key, value] of Object.entries(obj)) {
        const propName = formatPropertyKey(key);

        if (typeof value === 'string') {
            lines.push(`${spaces}${propName}: string;`);
        } else if (isPluralObject(value)) {
            lines.push(`${spaces}${propName}: I18nPluralForms;`);
        } else {
            lines.push(`${spaces}${propName}: ${generateTypeDefinition(value, indent + 2)};`);
        }
    }

    return `{\n${lines.join('\n')}\n${' '.repeat(indent - 2)}}`;
}
