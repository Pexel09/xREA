---
name: xrea
description: Make a web or software project clone-resistant with xREA. Use when asked to harden a codebase against reverse engineering or casual cloning, find secrets and vulnerable patterns before shipping, apply selective obfuscation plus a runtime shield, or explain honestly what protection can and cannot do.
---

# xREA: make this project clone-resistant

xREA raises the cost of reverse engineering. It does **not** make code
impossible to inspect or copy, and no report from this skill may say
otherwise.

## When to use

- The user wants to ship a client bundle without handing over its sensitive
  logic or embedded credentials.
- The user asks for a pre-ship leak check (secrets, dangerous patterns).
- A project already uses xREA and needs a re-scan, a protection pass, or a
  review of what is still exposed.

Do not use it to inspect software you do not own or are not authorized to
protect (see the repository DISCLAIMER).

## Workflow

### 1. Orient

- Confirm the project root and the stack (Vite/React, Next.js, Electron,
  plain TS/Node, ...).
- Read `references/stack-obfuscation-notes.md` for that stack before choosing
  what to protect.
- Check whether `shield.config.ts` exists; if it does, its `targets`
  allowlist is the source of truth for what can be transformed.

### 2. Scan

A marketplace install carries the skill files, not a built xREA checkout.
Before the first scan, either run the skill from an xREA checkout that has
done `bun install && bun run build`, or set `XREA_SCAN_BIN` to a scanner
script/executable. The launcher exits with those instructions when it cannot
resolve one.

Run the scanner through `scripts/xrea-scan.mjs` (same engine the GUI and the
desktop bridge use):

```bash
bun <skill-dir>/scripts/xrea-scan.mjs <project-root> --format json
```

- Keep the JSON report for the final summary.
- If a tool is `unavailable`, say so: the scan is partial, not clean.
- Never re-run with fewer checks to make the result look better.

### 3. Triage

- Read `references/severity-rules.md` and rank every finding.
- Critical (shipped secrets) and high findings need a decision before any
  ship claim.
- Suppression is only allowed through `.xreaignore` **with a `# reason`**.
  A bare pattern is ignored by the scanner and still reported. Never edit
  the report by hand.

### 4. Protect

- Turn the sensitive findings into `shield.config.ts` targets; never
  obfuscate whole bundles or dependencies.
- Preview the exact config before writing it, then run the xREA build.
- After the pass, xREA records rules in the project's `CLAUDE.md` or
  `AGENTS.md` (creating `CLAUDE.md` when neither exists). Keep those rules
  when editing the project later.
- Move anything whose secrecy is load-bearing to a server you control;
  obfuscation is a cost multiplier, not a vault.

### 5. Verify

- Re-scan the project and compare counts with the first report. The scanner
  does **not** consume protection coverage, so a rescan alone is not proof
  that a finding is resolved: a protected source finding still appears.
- Trace each source finding separately: is its module in the build's
  recorded coverage (`protectedFiles` / the build report), and is the runtime
  shield active in the output? Compare build coverage on its own.
- Keep a finding in the final report as residual risk when it was only
  obfuscated rather than fixed.
- Confirm every `.xreaignore` entry has a reason and that no new finding was
  hidden by it.

### 6. Report honestly

- State what was protected, what is still unprotected, and why (missing
  protection pass, tool unavailable, finding outside the allowlist, ...).
- Include the residual-risk note: a determined analyst with the running app
  can still inspect it.
- Use `references/honesty-checklist.md` before sending the final message.

## Scripts

- `scripts/xrea-scan.mjs` — thin launcher around the xREA scanner. It adds no
  analysis of its own; it resolves the scanner from an xREA checkout or
  `XREA_SCAN_BIN`, and forwards `--fail-on` / `--format` unchanged.

## References (load only when needed)

- `references/severity-rules.md` — tier definitions, CI gates, and what each
  tier requires before shipping.
- `references/stack-obfuscation-notes.md` — per-stack guidance and the
  failure modes obfuscation causes.
- `references/honesty-checklist.md` — forbidden claims and the required
  shape of a protection report.

## Hard rules

- Never delete or rewrite findings to make a scan pass.
- Never claim a project is "100% protected", "unbreakable", or "impossible to
  clone".
- Never put secrets in reports, logs, or commit messages.
- Treat a `.xreaignore` line without a reason as an active finding, not a
  suppression.
