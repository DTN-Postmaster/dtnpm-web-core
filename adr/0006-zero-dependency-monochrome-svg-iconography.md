# ADR 0006: Zero-Dependency Monochrome SVG Iconography (No UI Emojis)

- **Status**: Accepted
- **Scope**: `dtnpm-web-core` (`ui/src/components/Icon.tsx`), `dtnpm-mod-*`, `template-dtnpm-mod`

## Context
Unicode emojis in UI controls, tabs, headings, badges, and empty states depend on the host operating system's font stack. On minimal Linux or field EmComm systems without color emoji fonts they can render as missing-glyph tofu boxes; their fixed full-color styling also fails dark-mode contrast, shifts baseline alignment, and competes visually with genuine radio and BPSec alert colors.

## Decision
1. Ban Unicode emojis in production UI source files under `ui/src/**/*.tsx` (E2E Markdown test fixtures under `ui/tests/` remain permitted).
2. Standardize on a single canonical zero-dependency monochrome SVG component, `Icon` (`dtnpm-web-core/ui/src/components/Icon.tsx`), imported by extension modules via `@dtnpm/web-core-ui/components/Icon`.
3. Inline official Lucide icon geometry (ISC license) as native Preact JSX SVG primitives (no `dangerouslySetInnerHTML`), defaulting to `strokeWidth={2}` and `currentColor` for high legibility on field/EmComm displays in both light and dark modes.
4. Enforce the zero-emoji invariant deterministically in `scripts/check-adr-invariants.py` (executed in pre-commit hooks only when `ui/src/**/*.tsx` files are staged, and in full CI runs).

## Consequences
- 100% offline runtime and build-time iconography with zero new npm dependencies or lockfile churn.
- Predictable cross-OS rendering and visual restraint so semantic alert colors (`amber`, `rose`, `emerald`) stand out clearly.
- Adding a new icon requires appending its JSX primitives to `dtnpm-web-core/ui/src/components/Icon.tsx`.
