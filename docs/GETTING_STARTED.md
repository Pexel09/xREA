# Getting Started (for new contributors)

This is the short path from an empty machine to your first useful change.
The [README](../README.md) explains what xREA is and why; this file just
tells you what to type.

## What xREA is, in one sentence

A TypeScript toolkit that makes software more expensive to reverse engineer:
it obfuscates allowlisted modules at build time, injects a runtime shield
that records tamper signals, and offers an optional self-hosted licence
verification server.

## Prerequisites

| Tool | Version | Why |
| --- | --- | --- |
| [Bun](https://bun.sh) | 1.4+ | Package manager, test runner, CLI runtime |
| Node.js | 20+ | Vite plugin and verification server |
| Git | any recent | Obviously |

Windows, macOS, and Linux all work. On Windows, use PowerShell.

## Step-by-step setup (10 minutes)

```bash
# 1. Clone and install (installs ALL workspace packages)
git clone https://github.com/Pexel09/xREA.git
cd xREA
bun install

# 2. Build every package once (required: creates dist/ artifacts)
bun run build

# 3. Verify everything is healthy
bun run check        # typecheck + tests for the whole monorepo
```

If `bun run check` passes, your machine is set up correctly. It should take
1-2 minutes. Some CLI build integration tests can time out on a busy
machine; rerunning them alone usually fixes it:

```bash
cd packages/cli && bun run test -- src/build.integration.test.ts
```

## Where things live

```
packages/
  cli/                  xrea command + Vite plugin (build-time layer)
  config-schema/        Zod schema for shield.config.ts (the contract)
  runtime-shield/       Zero-dependency runtime IIFE (tamper signals)
  verification-server/  Optional self-hosted licence API (Node/Hono)
  desktop-app/          Tauri + React GUI (scan, protect, reports)
  landing/              Marketing site
```

Rule of thumb: config shape questions go to `config-schema`, obfuscation
behavior to `cli`, runtime detection to `runtime-shield`, anything visual
to `desktop-app`.

## Run the desktop app locally

```bash
cd packages/desktop-app
bun run dev            # web preview in a browser (fastest loop)
bun run tauri:dev      # real desktop window with OS keychain storage
```

The browser preview stores API keys in localStorage; the packaged app stores
them in the OS credential store. Tests cover both paths.

## Run a single package's checks (faster than the whole repo)

```bash
cd packages/<name>
bun run typecheck
bun run test
```

## Your first change, end to end

1. Pick a small issue (a failing test, a doc typo, one screen tweak).
2. Create a branch: `git switch -c your-name/short-description`.
3. Make the change. Keep it small - one behavior per PR.
4. Add or update a test next to the code you changed (`*.test.ts` pattern,
   vitest).
5. Run that package's `typecheck` and `test` (see above).
6. Commit with Conventional Commits style:
   `fix(cli): handle empty allowlist gracefully`
   Types: feat, fix, refactor, perf, docs, test, chore, build, ci, style.
7. Push and open a PR describing: the problem, the approach, the trade-offs.

## Project conventions (the short version)

- TypeScript strict mode; one module per file.
- Validate all user input/configuration with Zod at the boundary.
- The runtime shield stays a single zero-dependency IIFE - never add imports
  or host-app assumptions to it.
- Obfuscation only ever touches files in the explicit `targets` allowlist.
- New runtime dependencies need a discussion first; prefer the standard
  library.
- Never target software you do not own or have permission to protect
  ([DISCLAIMER.md](../DISCLAIMER.md)). Security issues go to
  [SECURITY.md](../SECURITY.md), not public issues.

## Where to ask questions

Open a GitHub issue with the `question` label, or comment on an existing
one. For anything bigger than a bug fix, open the issue *before* writing
code so scope can be agreed early.
