# Contributing to xREA

Thanks for helping improve xREA. This project is early-stage, so small, focused
changes are easiest to review.

## Before you start

- For anything larger than a bug fix or documentation change, open an issue
  first so we can agree on scope.
- Do not use xREA, or contribute to it, in ways that target software you do not
  own or have permission to protect. See [DISCLAIMER.md](DISCLAIMER.md).
- Report security issues privately as described in [SECURITY.md](SECURITY.md),
  not in a public issue.

## Development setup

Requirements: [Bun](https://bun.sh) 1.x and Git.

New contributor or want the fast, guided path from clone to first merged
change? Read [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) first -
it covers the same setup below plus repo layout, desktop-app preview, and
the first-change checklist.

```bash
git clone https://github.com/<owner>/xREA.git
cd xREA
bun install
bun run build
bun test
```

The exact scripts live in the root `package.json` once the monorepo scaffold is
in place.

## Project conventions

- TypeScript, strict mode.
- One module per file.
- Validate all user configuration with Zod at the boundary.
- The runtime shield must stay a single, zero-dependency IIFE with no assumptions
  about the host application.
- Build-time transforms apply only to files in the configured allowlist.
- Tamper-response behavior is configuration-driven, never hardcoded.
- The verification server is optional: the CLI and runtime shield must work
  without it.
- Describe architectural decisions in the pull request so reviewers can follow
  the reasoning without relying on undocumented context.

New runtime dependencies need a discussion first. Prefer the standard library.

## Pull requests

1. Fork the repository and create a topic branch.
2. Add or update tests for behavior changes.
3. Run `bun test` and the type-check/build scripts before opening the PR.
4. Keep commits focused; Conventional Commits style is appreciated.
5. Describe the problem, the approach, and any trade-offs in the PR body.

Maintainers may ask for changes or close contributions that conflict with the
project's scope or responsible-use policy.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
