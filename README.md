# xREA

**Anti-REA — an anti-reverse-engineering toolkit for web apps and software.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![xREA — Seal the Gates against reverse engineering](docs/presentation/assets/hero-banner.svg)

xREA is an MIT-licensed TypeScript toolkit that raises the cost of reverse
engineering and casual cloning. It combines selective build-time obfuscation,
runtime tamper signals, and an optional self-hosted verification service.

> **Status: pre-alpha.** The configuration contract (`@xrea/config-schema`), the
> CLI and Vite build pipeline (`@xrea/cli`), the single-IIFE runtime shield with
> probes, scoring, deferred actions, integrity checks, and decoys
> (`@xrea/runtime-shield`), and the optional verification server
> (`@xrea/verification-server`, v0 with development-grade in-memory persistence)
> are implemented and tested. When `verification.enabled` is configured, the
> runtime shield can verify licence tokens against the endpoint and batch
> signal reports, and the interface may still change before the first release.
> xREA raises the cost of reverse engineering — it does not make software
> impossible to analyse or copy.

## What it does

Client-side code is inspectable by anyone who receives it. xREA attacks the
economics of automated analysis instead of claiming to prevent it:

- **Selective obfuscation** of explicitly allowlisted modules, with per-build
  variation so two deploys do not produce identical output.
- **Runtime tamper signals** that record DevTools, timing, and integrity
  observations without trusting any single signal as a verdict.
- **Optional server-side authority** for licence validity, revocation, and
  anomaly detection when client-side checks are bypassed.

The core principle is **deny evidence, don't just obscure code**: where a verdict
can live on a server you control, put it there. Client-side obfuscation is a cost
multiplier, not a vault.

## The six-step siege workflow

![Scan, triage, logic review, protect, report, and verify — the xREA workflow](docs/presentation/assets/steps-flow.svg)

## Architecture

xREA has three layers, each usable on its own:

1. **Build-time** — a CLI (`xrea`) and Vite plugin. The pipeline wraps
   [`javascript-obfuscator`](https://github.com/javascript-obfuscator/javascript-obfuscator)
   rather than reimplementing it, derives a per-build/per-module seed for
   polymorphism, emits an integrity manifest, and injects the runtime shield.
   Only files matched by the explicit `targets` allowlist are transformed — never
   whole bundles, dependencies, or files outside the project root. A WASM path
   for the most sensitive logic is planned.

2. **Runtime** — a single zero-dependency IIFE with no host-app assumptions. It
   collects DevTools/debugger timing, environment, and self-integrity signals
   against the build manifest, ships decoy checks, and separates detection from
   response: signals are aggregated and a deferred, probabilistic action is
   selected from validated config. No network access unless you configure a
   verification endpoint.

3. **Verification (optional)** — a self-hostable Node/Hono API for Ed25519-signed
   licence tokens, domain locking, revocation lists, and server-side anomaly
   detection. The server is authoritative for licence validity and capabilities,
   but it is fully optional: the CLI and runtime shield must work offline and
   without it. When `verification.enabled` is set, the runtime shield can check a
   licence token from a meta tag or cookie against `<endpoint>/v1/license/verify`
   and batch signal reports to `<endpoint>/v1/report`. v0 keeps state in memory;
   durable storage is planned.

## Install

xREA is pre-alpha and not published to a package registry yet. Install from
source:

```bash
git clone https://github.com/Pexel09/xREA.git
cd xREA
bun install
bun run build
```

`bun run build` is required after installing from source: it produces the
`dist/` artifacts for every workspace package, including the `xrea` executable
and the `@xrea/config-schema` / `@xrea/runtime-shield` modules the CLI imports.
Installation alone does not create them.

Requirements: Bun 1.4+ (primary toolchain) and Node.js 20+ (Vite plugin and
optional verification server).

> **New to the project?** Follow the step-by-step guide in
[docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) - it walks you from an
empty machine to your first merged change in about 15 minutes.

## Quick start

The configuration contract is implemented in
[`@xrea/config-schema`](packages/config-schema/); the CLI, Vite plugin, and
runtime shield are implemented in their packages. The example below validates
today.

```ts
// shield.config.ts
import { defineConfig } from '@xrea/config-schema';

export default defineConfig({
  schemaVersion: 1,
  targets: [
    {
      name: 'licensing',
      files: ['src/features/licensing/**/*.ts'],
      preset: 'balanced',
    },
  ],
  runtime: {
    enabled: true,
    injection: 'external',
    probes: {
      devtools: true,
      timing: true,
      integrity: true,
      automation: false,
      decoys: 4,
    },
    response: {
      mode: 'deferred',
      delay: { minMs: 3000, maxMs: 45_000 },
      cooldownMs: 21_600_000,
      actions: [{ type: 'noop', atScore: 0, probability: 1 }],
    },
  },
});
```

A build runs through the built CLI entry point. From this checkout, after
`bun install` and `bun run build`, run it against the bundled example app at
[`packages/cli/test/fixtures/app`](packages/cli/test/fixtures/app): its
`index.html` is the Vite entry point, `src/main.ts` imports the licensing
feature, and its `shield.config.ts` allowlists `src/features/licensing/**`:

```bash
node packages/cli/dist/cli.js build --cwd packages/cli/test/fixtures/app --config shield.config.ts
```

This writes the production bundle (with the licensing target transformed and
the runtime asset injected) to the fixture's `dist/` directory and the build
manifest/report under its `.xrea/builds/<buildId>/` directory; both are
gitignored. The example's licensing secret string does not appear in the
emitted JavaScript.

In an application project that installs `@xrea/cli` as a dependency, `bun
install` links its `xrea` binary into that project's `node_modules/.bin`, so
the same build runs as:

```bash
bunx xrea build --config shield.config.ts
```

The Vite plugin is exposed as `@xrea/cli/vite`. Webpack and Rollup adapters are
planned after Vite.

## Distributions

The same engine ships through three channels:

- **CLI / Vite plugin** (`@xrea/cli`) for build-time protection.
- **Desktop app** (`@xrea/desktop-app`, Tauri) for scanning, reviewing, and
  protecting a project with a GUI, plus a multi-project sidebar.
- **Claude Code Agent Skill** (`skills/xrea/`) for AI-assisted sessions:
  `SKILL.md` describes the scan → triage → protect → verify → honest-report
  workflow, `scripts/` wraps the same scanner, and `references/` loads
  severity rules and per-stack notes on demand. `.claude-plugin/` carries the
  plugin and marketplace manifests.

The scanner honours a project `.xreaignore` file (path, glob, or `path:line`,
each with a required `# reason`), and its headless CLI accepts
`--fail-on critical|high|medium|low` plus `--format json|text` for CI gating.
Dependency CVE lookups against OSV are opt-in (`XREA_OSV=1`), so scans make no
outbound requests by default.

## Inside the desktop app

| Overview | Results |
| --- | --- |
| ![Overview screen](docs/presentation/assets/stitch_overview_viewport.jpg) | ![Results screen](docs/presentation/assets/stitch_results.jpg) |
| ![Protect screen](docs/presentation/assets/stitch_protect.jpg) | ![Reports screen](docs/presentation/assets/stitch_reports.jpg) |

## Repository layout

```text
.
├── .github/                 # Publish guard workflow
├── .husky/                  # Local pre-commit and pre-push guardrails
├── packages/
│   ├── cli/                 # @xrea/cli — CLI and Vite plugin
│   ├── desktop-app/         # @xrea/desktop-app — Tauri GUI + local scanner
│   ├── runtime-shield/      # @xrea/runtime-shield — injected IIFE
│   ├── verification-server/ # @xrea/verification-server — optional API
│   └── config-schema/       # @xrea/config-schema — Zod config contract
├── skills/xrea/             # Claude Code Agent Skill (scan → protect → verify)
├── .claude-plugin/          # Claude Code plugin + marketplace manifests
├── .gitattributes
├── .gitignore
├── bun.lock
├── CONTRIBUTING.md
├── DISCLAIMER.md
├── SECURITY.md
├── tsconfig.base.json
├── package.json
├── turbo.json
├── LICENSE
└── README.md
```

## Honest limitations

- **Client code is never secret.** Anyone who can run it can inspect it. xREA
  makes analysis slower and more expensive; it cannot make it impossible.
- **Obfuscation is not encryption.** Never ship secrets, private keys, or logic
  whose disclosure would be catastrophic. Move sensitive decisions server-side.
- **Detection has false positives.** DevTools and timing signals can be triggered
  by accessibility tools, proxies, virtual machines, and browser updates.
  Responses are configurable for a reason; avoid destructive defaults.
- **Integrity checks can be patched.** They deter casual modification, not a
  skilled attacker with full control of the runtime.
- **The server is the strongest layer — if you secure it.** Self-hosting the
  verification service means you own its availability, key management, and data
  protection.
- **There is a cost.** Obfuscation increases build time and bundle size, and
  aggressive transforms can break code. Start with a narrow allowlist and test.
- **No warranty.** Use xREA only on software you own or are authorized to
  protect. Read [DISCLAIMER.md](DISCLAIMER.md).

## Documentation

- [Presentation](docs/presentation/README.md) — a visual tour of the project:
  the six-step siege workflow, the numbers behind the toolkit, and the desktop
  app screens exactly as designed in the Stitch design system.
- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, conventions, and review expectations.
- [SECURITY.md](SECURITY.md) — vulnerability reporting and scope.
- [DISCLAIMER.md](DISCLAIMER.md) — responsible-use terms.
- [`packages/config-schema`](packages/config-schema/) — the implemented configuration
  contract for `shield.config.ts`.
- [`packages/verification-server`](packages/verification-server/) — the optional
  self-hosted verification API (private workspace package, not published).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for
setup, conventions, and review expectations.

## Security

Report vulnerabilities in xREA itself through a private GitHub security
advisory. See [SECURITY.md](SECURITY.md) for scope and response expectations. Do
not open a public issue for an undisclosed vulnerability.

## License

[MIT](LICENSE) © 2026 90someting
