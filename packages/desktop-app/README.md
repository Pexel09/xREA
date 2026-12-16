# @xrea/desktop-app

xREA desktop app for Windows — a polished GUI companion to the xREA CLI.
It wraps the existing TypeScript engine (`@xrea/cli`, `@xrea/config-schema`,
`@xrea/runtime-shield`) so developers can scan a project for leaks and
vulnerabilities, review the results, and apply protection (selective
obfuscation + runtime shield) before shipping.

> **Status: Phase 9 — project groups, `.xreaignore`, CI scan gates, agent guidance.** Scans run
> through the compiled bridge sidecar (gitleaks + semgrep). The Logic review
> screen implements the full consent flow (provider picker with local Ollama
> by default, per-project consent records, exact-diff preview with secret
> lines redacted), and the approved **local Ollama pass** now runs through
> the sidecar: only the reviewed preview text is sent, to
> `http://localhost:11434` on this device, and model output is validated
> against the preview before it can become a finding. Cloud providers stay
> gated to Phase 7 (API key storage in Credential Manager). The Protect
> screen turns selected findings into reviewed `shield.config.ts` targets and
> runs the shared `@xrea/cli` build (seeded obfuscation + runtime shield).
> Phase 7 adds Reports (persisted run history + exportable JSON with the
> build's file-hash manifest) and Settings (LLM defaults, Credential Manager
> API keys, protection preset, telemetry opt-in), which also un-gates cloud
> logic passes behind the same per-project consent. Phase 8 adds the
> multi-project registry (SQLite via `tauri-plugin-sql`), native folder
> drag-and-drop, debounced file watching with a stale badge, four-tier finding
> severity, and the 0-100 clone-risk score with trend, before → after, and
> per-project exportable history. Phase 9 adds the grouped project tree
> (collapsible groups, rename, move, drag-to-reorder, search), `.xreaignore`
> support, `--fail-on` / `--format` scan flags, and post-Protect rules written
> into CLAUDE.md/AGENTS.md. This package is private.

## Architecture

```text
React frontend (src/)          Tauri shell (src-tauri/, Rust)        Engine (TypeScript)
─────────────────────          ──────────────────────────────        ───────────────────
UI only — never imports the    Thin native shell: window, folder      Bridge sidecar (compiled
engine packages directly.      picker, process supervision: spawns   from src/analysis/, NDJSON
Every native call goes         the bridge sidecar and forwards its   over stdout) → @xrea/cli,
through a typed bridge in      NDJSON lines as Tauri events.         @xrea/config-schema,
src/bridge/, validated         No analysis logic lives in Rust.      @xrea/runtime-shield (+ the
with Zod at the boundary.                                       gitleaks/semgrep binaries)
```

Invariants:

- **One component per file** in the frontend.
- **Zero duplicated logic** between CLI and GUI — the GUI wraps the shared
  engine; it does not reimplement it. (There is no `packages/core` in this
  repo; the engine is `@xrea/cli` + `@xrea/config-schema`.)
- **No cloud calls by default.** Scans stay local unless you explicitly opt in
  to dependency CVE lookups (`XREA_OSV=1`). The logic pass runs locally
  (Ollama) by default; any cloud provider requires explicit per-project opt-in
  with a preview of exactly what would be sent.
- **Secrets never in plaintext config.** API keys will be stored via Windows
  Credential Manager through Tauri secure storage (Phase 7).
- **Protection is config-driven** — what's obfuscated and how the runtime
  shield responds always comes from the validated `shield.config.ts` contract.
- Scope for now: **Windows + web/JavaScript projects only.**

## Prerequisites

- [Bun](https://bun.sh) 1.4+ and Node.js 20+ (repo toolchain)
- [WebView2 runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)
  (preinstalled on Windows 11; required on older Windows)
- For the native shell only: [Rust](https://rustup.rs) (stable) and the
  **MSVC C++ Build Tools** workload from Visual Studio Build Tools.
  The web frontend builds and tests without Rust (`bun run dev`).
- For real scans in the desktop app: **gitleaks is bundled** with the app
  (`bun run download:tools` fetches the pinned binary into
  `src-tauri/binaries/tools/`; its license ships alongside). **[semgrep](https://semgrep.dev)
  must be on `PATH`** — its native core is too large to bundle sensibly.
  Without semgrep the scan still completes and reports it as `unavailable`
  (partial mode); the live integration tests skip the same way. Override
  locations with `XREA_GITLEAKS_PATH` / `XREA_SEMGREP_PATH` / `XREA_TOOLS_DIR`.

## Develop

From the repository root: `bun install && bun run build` once, then:

```bash
# Web-only preview (browser, bridge falls back locally) — from this folder:
bun run dev          # http://localhost:1420
bun run typecheck
bun run test
bun run build        # typecheck + production web build into dist/

# Headless analysis:
bun run scan:headless -- fixtures/sample-project
# Prints the JSON scan report to stdout.
# Exit codes: 0 = complete scan and no configured severity gate met (findings
# alone do not fail a default invocation) · 2 = partial scan · 1 = bad root or gate hit

# CI gating and formats:
bun run scan:headless -- fixtures/sample-project --fail-on high --format json
# --fail-on critical|high|medium|low exits 1 when an unresolved finding at or
# above that severity remains. --format json|text picks the output shape
# (JSON stays the default). Findings suppressed by .xreaignore are listed in
# ignoredItems with the reason that suppressed them.

# Bridge sidecar (generated, gitignored; tauri dev/build run it automatically):
bun run build:bridge   # → src-tauri/binaries/xrea-bridge-<target-triple>.exe

# Full desktop app (needs Rust + MSVC Build Tools, gitleaks + semgrep on PATH):
bun run tauri:dev
bun run tauri:build  # NSIS installer

# Environment overrides: XREA_SCAN_ROOT (default project), XREA_BRIDGE_PATH (sidecar),
# XREA_OLLAMA_BASE_URL (default http://localhost:11434),
# XREA_OSV=1 (opt in to dependency CVE lookups against api.osv.dev; off by default)
```

## Structure

```text
packages/desktop-app/
├── index.html
├── vite.config.ts          # Tauri-friendly dev server (fixed port 1420)
├── vitest.config.ts
├── tsconfig.json           # strict, Bundler resolution, DOM lib
├── tsconfig.build.json
├── package.json
├── fixtures/
│   ├── sample-project/     # deliberately unsafe sample app (fake secret + bad patterns)
│   └── protect-sample/     # minimal Vite app for protect integration tests
├── src/
│   ├── main.tsx            # React entry
│   ├── App.tsx             # shell: sidebar/top bar + mock scan state machine
│   ├── index.css           # Tailwind v4 + true-black tokens, severity colours
│   ├── mock/               # browser-preview sample project + findings
│   ├── findings/findingView.ts  # UI finding shape (real items + mock)
│   ├── hooks/useScan.ts    # scan state machine over the selected transport
│   ├── hooks/useLlmConsent.ts
│   ├── projects/           # registry model, SQLite/local transports,
│   │                       # clone-risk score, project hook, file watch
│   ├── protect/configTargets.ts  # findings → shield targets (pure, shared)
│   ├── history/runHistory.ts     # persisted scan/logic/protect history
│   ├── reports/reportDocument.ts # exportable report builder
│   ├── reports/riskHistoryDocument.ts # per-project before/after export
│   ├── settings/settingsStore.ts # defaults (no secrets)
│   ├── llm/                # providers, consent, preview, Ollama client, logic findings
│   ├── components/         # Icon, Sidebar, TopBar, KpiStrip, ProgressRing,
│   │                       # StatusBadge, SeverityBadge, FindingRow, …
│   ├── screens/            # Dashboard, Scan, Results, LogicReview, Protect, Reports, Settings (+ tests)
│   ├── test/setup.ts       # Testing Library cleanup
│   ├── analysis/           # headless engine wrappers — no UI, no network
│   │   ├── reportModel.ts  # pure Zod schemas/types (browser-safe)
│   │   ├── result.ts       # Node helpers (IDs, paths) + re-exports
│   │   ├── commandRunner.ts# shell-free process runner (timeout + output cap)
│   │   ├── toolAvailability.ts
│   │   ├── gitleaks.ts     # secrets: detect --no-git, redacted mapping
│   │   ├── semgrep.ts      # vulns: bundled offline ruleset, --no-git-ignore
│   │   ├── rulesText.ts    # embedded semgrep ruleset (materialized at runtime)
│   │   ├── listProjectFiles.ts
│   │   ├── bridgeMain.ts   # NDJSON sidecar: scan / preview / logic modes
│   │   ├── scan.ts         # scanProject(): merge + tolerate missing tools
│   │   ├── headless.ts     # CLI entry (exit 0/2/1 contract above)
│   │   └── *.test.ts       # unit (fake runners) + liveTools (real binaries)
│   └── bridge/
│       ├── appVersion.ts   # typed, Zod-validated Tauri command wrapper
│       ├── appVersion.test.ts
│       ├── scanClient.ts   # scan transport: Tauri sidecar events / browser mock
│       ├── scanClient.test.ts
│       ├── previewClient.ts# exact-diff preview: sidecar / browser mock
│       ├── previewClient.test.ts
│       ├── logicClient.ts  # logic-pass transport: sidecar / browser mock
│       ├── logicClient.test.ts
│       ├── protectClient.ts# config preview + protect runs: sidecar / mock
│       ├── protectClient.test.ts
│       ├── keyStore.ts     # Credential Manager keys (mock: session memory)
│       └── reportClient.ts # manifest read + report save (dialog / Blob)
└── src-tauri/
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json     # window, bundle (NSIS), dev/build hooks
    ├── migrations/
    │   └── 001_projects.sql # projects + risk_scores + protected_files
    ├── capabilities/
    │   └── default.json    # core:default + dialog + sql — widen per phase, on purpose
    ├── icons/              # generated from icons/source.png (`tauri icon`)
    └── src/
        ├── main.rs
        └── lib.rs          # app_version command (Phase 1 bridge proof)
```

## Dependencies

Stack-approved only; anything new needs explicit approval first.

| Package | Why |
| --- | --- |
| `react`, `react-dom` | Frontend UI |
| `@tauri-apps/api` | Typed `invoke` bridge to Rust commands |
| `@tauri-apps/plugin-dialog` | Native folder picker (Rust crate `tauri-plugin-dialog`) |
| `@tauri-apps/plugin-sql` | Local project registry + clone-risk history (Rust crate `tauri-plugin-sql`, SQLite) |
| `zod` | Boundary validation (same `^4` line as the rest of the repo) |
| `vite`, `@vitejs/plugin-react` | Frontend dev/build |
| `tailwindcss`, `@tailwindcss/vite` | Styling (Tailwind v4) |
| `@tauri-apps/cli` | `tauri dev/build/icon` |
| `@types/react`, `@types/react-dom` | Types |
| `@testing-library/react`, `jsdom` | **Test-only** component tests (never bundled) |

Rust side: `tauri` v2, `serde`, `serde_json`, `tauri-build`,
`tauri-plugin-dialog` (folder picker + save dialog), `tauri-plugin-sql`
(SQLite registry), `notify` (debounced project file watching), and `keyring`
v3 (Windows Credential Manager). Capabilities are granted per phase in
`capabilities/default.json` and widened only as features need them.

## Analysis behavior (Phase 2)

- **Secrets (gitleaks):** `detect --no-git` over the project files on disk.
  Only rule/file/line/column are kept — the matched secret text is dropped
  at the parser and never appears in reports, logs, or errors (tested).
- **Vulnerabilities (semgrep):** local bundled ruleset
  (`src/analysis/rulesText.ts`, JS/TS: `eval`, `Function`, `innerHTML`,
  `document.write`, `Math.random`, weak hashes) — fully offline, no registry
  calls, telemetry/version checks disabled. `--no-git-ignore` plus explicit
  heavy-directory excludes mean **untracked files are scanned too**;
  uncommitted code is exactly where pre-ship leaks hide. Semgrep's built-in
  default still skips `test/` trees for patterns (secrets there are covered
  by gitleaks). `filesScanned` in the summary makes coverage visible.
- **Missing tools degrade, never crash:** each tool reports
  `ok | unavailable | error | timeout` with its version when present.
- **Dependency CVEs (OSV) are opt-in:** ordinary scans make no outbound
  requests. Set `XREA_OSV=1` to query the public OSV API for exact pinned
  versions from `package-lock.json` / `package.json`; only
  `{ package: { name, ecosystem: "npm" }, version }` coordinates leave the
  machine, and failures fail open with a warning.
- **`.xreaignore`:** one entry per line as a path, glob, or `path:line`,
  followed by a required inline `# reason`. A finding is skipped only when it
  matches an entry *and* that entry has a reason; a bare pattern produces a
  warning and the finding is still reported. Ignored findings stay in the
  report (`ignoredItems`) so every suppression is auditable.
- Deterministic output: stable item IDs (hash of kind/tool/rule/file/line)
  and a fixed sort (file → line → column → kind → rule).

## UI notes (Phases 3–4)

- Screens: **Overview** (scan action, KPI strip, last scan, protection
  status), **Scan** (progress ring, live counters, file-by-file ledger,
  cancel, in-panel errors with retry), **Results** (severity-coded findings,
  expandable detail, per-finding protection checkboxes, partial-scan notice).
  Deep-linkable via `#overview` / `#scan` / `#results`.
- **Data source:** in the desktop app, scans are real — the Rust shell spawns
  the compiled bridge sidecar (`bun run build:bridge`), which enumerates the
  project, runs gitleaks + semgrep, and streams NDJSON progress/results back
  over Tauri events (Zod-validated in `src/bridge/scanClient.ts`). The project
  is chosen with the native folder picker; the default is
  `fixtures/sample-project` (`XREA_SCAN_ROOT` overrides). In a plain browser
  preview there is no Tauri shell, so the same screens replay the mock sample
  project (20 files, 7 findings) and the UI labels it as mock.
- Logic flags show `—` until the logic pass runs; a scan where a tool is
  unavailable completes as partial and says so on Results.
- **Logic review (Phase 5):** pick a provider (Ollama local by default — zero
  network beyond loopback), review the exact excerpt diff that would be sent
  (secret lines redacted, totals shown), and save per-project consent (an
  explicit checkbox is required for cloud providers, whose retention summary
  is shown first). Consent records live in WebView2 local storage and contain
  no secrets. The run button enables only with matching saved consent **and**
  a built preview; it sends only that preview text, via the sidecar, to
  Ollama on this device. Returned findings are validated against the preview
  (unknown files/lines dropped) and merge into Results with the scan findings.
  Cloud providers run only with a key configured in Settings (Credential
  Manager) plus the same consent + preview gates.
- **Reports & Settings (Phase 7):** every scan, logic pass and protection is
  recorded in local history (capped at 50) and exportable as JSON — findings,
  protection outcome, and the build manifest's file hashes when readable.
  Settings holds LLM defaults (used as Logic review starting points), the
  protection preset for new targets, and a telemetry opt-in that is off and
  sends nothing in this build. API keys go to Windows Credential Manager via
  Rust `keyring` commands (`has_api_key` / `set_api_key` / `delete_api_key`);
  the key is read by the Rust shell at call time and handed to the bridge
  over stdin — it never enters the frontend, config, or reports.
- **Protect (Phase 6):** selected findings become `shield.config.ts` targets
  (feature-directory findings group into one target; top-level files are
  literal targets). The full proposed config is previewed before anything is
  written; an existing config keeps a `.bak` backup, and targets from
  findings are merged (never duplicated). The build runs the shared CLI
  (`--json`) as a child of the sidecar, preferring the project's own
  `@xrea/cli` install, then the shipped `cli-bundle.js` (both produced by
  `bun run build:bridge`). Generated configs are plain objects — no import
  the target project must resolve. Outcome shows build id, transformed
  modules per target, config hash and manifest path. A successful pass also
  writes an idempotent rules section into the project's `CLAUDE.md` (or
  `AGENTS.md` when that is the file in use; `CLAUDE.md` is created when
  neither exists) so later AI-assisted edits do not reintroduce the fixed
  findings; a guidance-file problem is reported as a warning, never as a
  failed protection.
- **Project registry & clone risk (Phase 8):** projects live in local SQLite
  (`projects`, `risk_scores`, `protected_files`) through `tauri-plugin-sql`;
  the sidebar lists every added project and switches between them. Paths are
  verified on launch, and a missing/moved folder is flagged with a Locate
  action instead of an error. Projects can be organized into collapsible
  groups (`project_groups`): ungrouped projects are pinned above groups,
  group collapse state and manual order persist in SQLite, and the sidebar
  supports search, rename (display name only), move-to-group, and
  drag-to-reorder within or across groups. Removing a project only drops the
  registry row; the folder on disk is never deleted. The active project is watched with `notify`
  (500 ms debounce) and a fingerprint is stored per scan, so edits raise a
  "Stale — rescan?" badge and never trigger a silent rescan. Findings carry
  four tiers (critical secrets first, then high vulnerabilities, medium logic
  leaks, low minor issues). The clone-risk score (0-100, lower is safer)
  combines unresolved findings (60 points max), the share of sensitive files
  still unprotected (25), and whether the runtime shield is active (15).
  Every scan and
  protection pass stores a timestamped row; the dashboard shows the score
  with a trend sparkline, a protection pass headlines its before → after, and
  Reports exports each project's history.
- Design: true-black flat (one ground, lightness-step surfaces, colour on
  data only), Inter via Google Fonts with a system-ui fallback when offline.
  Unscanned figures show `—`, never a fake zero.
- Try it: `bun run dev` (browser preview on http://localhost:1420) or
  `bun run preview` for the production build.

## Release notes

- Version is `0.1.0` across the triad (`package.json` / `Cargo.toml` /
  `tauri.conf.json` — keep them in sync when bumping). `identifier`
  (`app.xrea.desktop`) is a placeholder to finalize before public release.
- CSP is set in `tauri.conf.json` (strict production policy, permissive
  `devCsp` for Vite HMR). Rust compiles verified via `cargo check`/`cargo build`;
  a full `tauri:dev` launch is the remaining manual smoke step on a dev machine.
- Icon source: `src-tauri/icons/source.png` (1024×1024). Regenerate the set
  with `bun run tauri -- icon src-tauri/icons/source.png`.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Scaffold Tauri app + `packages/desktop-app` structure | ✅ Done |
| 2 | Wire engine analysis wrappers (gitleaks/semgrep), headless tests | ✅ Done — `bun run scan:headless` |
| 3 | Dashboard + Scan screens with mock data (UX review) | ✅ Done — mock UI |
| 4 | Wire Scan screen to the real analysis pipeline | ✅ Done — sidecar bridge |
| 5 | LLM model picker + consent flow (confirm UX before any API call) | ✅ Done — consent UX + local Ollama pass |
| 6 | Protect screen wired to obfuscation/shield pipeline | ✅ Done — config generation + CLI build |
| 7 | Reports + Settings (incl. Credential Manager key storage) | ✅ Done |
| 8 | Project registry, file watching, 4-tier severity, clone-risk score | ✅ Done — SQLite + sparkline + before/after |
| 9 | Project groups/tree UI, `.xreaignore`, CI scan gates, agent guidance | ✅ Done — migration 002 + skill packaging |

## License

MIT — see the repository root `LICENSE`.
