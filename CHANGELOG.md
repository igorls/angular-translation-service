# Changelog

## cli 0.5.1 / core 0.4.0 (2026-11-29)

CLI 0.5.0 was never published: this release carries its changes and the 0.5.1 fix.

### Core 0.4.0

- **CLDR plurals.** A key can hold plural forms (`zero`, `one`, `two`, `few`, `many`, `other`, and exact `=N`).
  `plural(key, n)` (a signal) and `instantPlural(key, n)` pick the form with `Intl.PluralRules` for the active
  language, and a missing optional form falls back to `other`.
- **Loading.**
  - `loaderFactory` creates the loader inside Angular's injection context, so it can `inject()` services such as
    `HttpClient`.
  - `loadErrorHandler(error, { lang, namespace, attemptedLang })` hears every failed load. A namespace that failed
    stays unloaded, and the next `ensureNamespaces()` tries it again.
  - Concurrent loads of the same namespace share one fetch.
- **`setLang()` is atomic.** It skips namespaces already loaded for the language, then commits the new namespaces
  and the language in one step. A switch superseded by a newer one is dropped.
- **Initial language.** The order is the SSR token, then the saved preference, then `navigator.languages` and
  `navigator.language`, each checked against the supported languages. Reading storage can no longer throw.
- **Zoneless apps.** Updates go through signals, with no forced `ApplicationRef.tick()`.
- **Scope proxies are memoized** per dictionary and path.
- **Typed parameters.** `TranslationParams` gives each key's placeholder parameters when generated types are
  registered.

### CLI 0.5.0

- `ats check --strict` exits with code 1 when it reports findings.
- `check` skips generated files by their generator header, not by name, and ignores dotfiles such as
  `.ats-hashes.json`.
- `ats validate` checks CLDR plural parity per locale. It reports missing forms, a mismatched `=0`, extra forms and
  empty forms.
- `ats generate` writes the plural form types and each key's `TranslationParams`.

### CLI 0.5.1

- `ats generate` writes `TranslationKey` and the registry's `keys` as `I18nKeys[keyof I18nKeys]` instead of
  aliasing `I18nTranslationKey`. The type is the same, but the old lines read as a hard-coded key to secret scanners
  (gitleaks' generic-api-key rule), so every generated file was flagged. Regenerate to pick it up.

## cli 0.4.7 / docs (2026-07-16)

### Docs

- Fixed incorrect APIs and flags across **SKILL.md**, root/core/CLI READMEs, and the docs site:
  - language switch is `setLang()` (not `use()`)
  - pipe/service keys use `namespace:path`
  - SSR option is `langFromRequest` (not `resolveLanguage`)
  - `ats translate` uses `--locale` / `--default-lang` (not `--from`/`--to`)
  - editor default port **4800**; MCP default model **qwen3.5:9b**
- Documented canonical layout: CLI defaults to `src/i18n`; `httpLoader` serves from `public/i18n`
- Documented `ats scan`, `--default-lang`, `missingKeyHandler`, TransferState ownership in core
- Corrected recursive proxy string coercion (returns `''`) and SSR wording
- Homepage badge: Angular **v19+** (matches peer range)
- Docs URL points at GitHub Pages only (removed dead pages.dev link text)
- New **Guides** page (`/guides`): troubleshooting, ngx-translate migration, core↔CLI version matrix
- Nav + Getting Started link to Guides; READMEs/SKILL point at the guides URL
- Re-translated docs locale packs (de, es, fr, ja, pt-BR, ru, zh) for new/corrected strings
- Fixed root `.gitignore` so `apps/docs/` is not ignored (`docs/` → `/docs/`)

### CLI (0.4.7)

- Aligned command defaults to `src/i18n` / `src/i18n/en` (was mixed with `src/assets/i18n`)
- `ats translate` accepts `-i, --input` (was hardcoded to `src/i18n`)

## core 0.3.4 / cli 0.4.6 (2026-07-14)

### Core

- **Fixed resolution of dictionary keys that contain literal dots.** Paths like
  `operator:apiAccess.webhooks.eventLabels.lead.captured` now resolve when the
  pack stores `"lead.captured"` as a single object property (not nested
  `lead.captured` objects). Resolution uses longest-match at each path level so
  nested objects continue to work as before.
- Exported `resolveDottedPath` helper used by the service (available for tests /
  advanced tooling).

### CLI

- `getNestedValue` uses the same longest-match rules so `ats check` / validate
  stay consistent with runtime resolution.

## 0.4.4 / core 0.3.2 (2026-06-22)

### Core

- Added Angular 22 to the supported peer dependency range.
- Updated the Angular packaging toolchain to Angular 22, ng-packagr 22, and TypeScript 6.
- Explicitly builds the library with the package tsconfig while preserving partial compilation output for npm consumers.

### Docs

- Updated the docs app to Angular 22.

### CLI

- Patch release to keep the `publish:all` workflow publishable alongside the core compatibility release.

## 0.4.1 (2026-03-11)

### CLI

- **Fixed editor UI not loading in published package** — The 8 JS module files powering the editor were loaded via runtime `readFileSync` but never included in the npm tarball. The editor HTML/CSS rendered but the UI was completely non-interactive.
  - Added `scripts/bundle-js-modules.ts` pre-build step that inlines all JS modules as string constants in a generated TypeScript file.
  - Modified `ui/index.ts` to import embedded modules instead of reading from disk.
  - Updated `build:cli` script to run the pre-build step automatically.

## 0.4.0 (2026-03-11)

### CLI — MCP Server

- **New tool: `update_key`** — Set a single translation key for a single language without affecting other languages or keys.
- **New tool: `translate_stale`** — Detects and re-translates keys where the source (default) language value has changed since the last translation. Uses djb2 content hashing with `.ats-hashes.json` sidecar files per target language.
- **Fixed `add_key` overwrite behavior** — Now only writes to languages explicitly specified in the `values` map. Previously wrote empty strings to all unspecified languages, destroying existing translations.
- **Source hash tracking** — `translate_keys` and `translate_missing` now automatically record source-value hashes after each batch, enabling end-to-end stale translation detection.
- Tool count: 14 → 16 (added `update_key`, `translate_stale`).

### Docs

- Added `ats mcp` section to CLI documentation page with command usage, 7-option table, tool categories, IDE config JSON snippet, and feature list.
- Updated "LLM Translation" feature card on homepage to mention MCP server.
- Translated all new content to 8 languages (de, en, es, fr, ja, pt-BR, ru, zh).

## 0.3.0 (2026-03-10)

### CLI

- **Editor modular refactor**: Split monolithic `editor-server.ts` and `editor-ui.ts` into modular architecture — separate handler, route, type, and ESM UI modules.
- **Scan export redesign**: Export is now agent-optimized JSON instead of Markdown.
  - Semantic text-derived `suggestedKey` slugs with stop-word filtering and collision detection.
  - `hasInlineCode` boolean for detecting API documentation content.
  - Dynamic multi-line `context` window sized by text length.
  - Code example entries (`<pre>`/`<code>` blocks) pre-filtered server-side.
  - Default `minScore` raised to 5 for cleaner output.
- **Scanner hardening** (via Gemini Deep Think architecture review):
  - Disqualify Angular template bindings (`(click)=`, `[prop]=`, `*ngIf=`).
  - Disqualify unclosed HTML tag fragments and raw attribute assignments.
  - Identical strings in the same namespace reuse the same `suggestedKey`.
- **Custom dropdowns**: Replaced native `<select>` elements with themed custom dropdown components.
- **Lucide icons**: Replaced emoji icons with Lucide SVG icons throughout the editor UI.
- **AI provider support**: Added provider selection dropdown (Ollama, OpenAI, etc.) in the editor sidebar.
- **Default language highlight**: Default language sorted to top of progress list with visual separator.

### Docs

- Added `SKILL.md` agent documentation for AI-assisted i18n workflows.
- Internationalized homepage with translations for 8 languages (de, en, es, fr, ja, pt-BR, ru, zh).
- Added `<pm-tabs>` package manager tab component.

### Meta

- Added `CHANGELOG.md`.
- Added `README.md` for both `@angular-translation-service/core` and `@angular-translation-service/cli`.

## 0.2.1 (2026-03-10)

### Breaking

- **Core package renamed** from `angular-translation-service` to `@angular-translation-service/core`.
  All imports must be updated: `from '@angular-translation-service/core'` and `from '@angular-translation-service/core/ssr'`.

### CLI

- Ported editor server from `Bun.serve()` to Node.js `http.createServer()` — editor now works with any runtime.
- Fixed all remaining `bunx` references in source code and error messages.

### Docs

- Added `<pm-tabs>` component showing tabbed npm/pnpm/bun install commands.
- Added SVG favicon.
- Updated all code examples to use `@angular-translation-service/core`.

### Meta

- Added README.md for `@angular-translation-service/core` and `@angular-translation-service/cli` packages.
- Updated root README.md with scoped package names and npm badges.

## 0.2.0 (2026-03-10)

### CLI

- **BREAKING**: The CLI no longer requires Bun. It now runs on any JavaScript runtime (Node.js, Bun, Deno).
- Changed build target from `--target bun` to `--target node` for universal compatibility.
- Fixed `bin` entry to point directly at the compiled `dist/index.js` bundle.
- Removed broken `bin/ats.ts` indirection layer.
- Users can now run the CLI via:
  - `npx ats <command>` (with `@angular-translation-service/cli` as a devDependency)
  - `ats <command>` (with a global install)
  - `npx @angular-translation-service/cli <command>` (one-off, no install)

### Core

- Made `TranslatePipe` impure and trigger change detection via `ApplicationRef` for zoneless Angular support.
- Fixed FOUC (flash of untranslated content) by returning empty strings during loading.
- Integrated zero-config `TransferState` for seamless SSR/SSG hydration.

### Docs

- Updated all CLI examples from `bunx ats` to `npx @angular-translation-service/cli`.
- Updated CI integration example to use `actions/setup-node` instead of `oven-sh/setup-bun`.
- Installation section now documents global install, devDependency, and one-off usage patterns.

## 0.1.0 (2026-03-08)

Initial release.

- Signal-based `TranslationService` with `translate()`, `instant()`, and `select()` APIs
- Lazy-loading of translation namespaces with HTTP auto-discovery
- `TranslatePipe` for template usage
- SSR support via `angular-translation-service/ssr` sub-entry with `TransferState` hydration
- CLI tools: `generate`, `check`, `validate`, `clean`, `translate`, `scan`, `editor`
- Documentation app with full API reference
