# Per-stack obfuscation notes

Only transform the modules that hold sensitive logic, and always through the
`targets` allowlist in `shield.config.ts`. Whole-bundle obfuscation is slower,
fragile, and buys little.

## Vite / React

- Prefer feature directories (`src/features/licensing/**`) as targets.
- Keep React components thin: protect the logic they call, not every
  component, or stack traces and dev experience degrade for no gain.
- Disable source maps in the protected build; a shipped `.map` undoes the
  work.
- Test the protected build in a real browser before claiming success.

## Next.js

- Any module delivered to the browser is client-exposed, including
  edge-delivered code. Server-only logic is server code whether it runs on
  the Edge or Node.js runtime: keep server actions and route handlers there.
- Do not obfuscate framework runtime chunks or `node_modules`.
- Protect small client modules, then verify the build still hydrates.

## Electron

- The renderer bundle is as exposed as any web app. The main process is
  shipped as files too unless packaged carefully.
- Never put secrets in the renderer "because it is desktop": extract the
  asar and they are gone.
- The main process is shipped as files too. It can isolate functionality
  from the renderer, but it does not keep secrets: put secret-dependent
  decisions on a controlled server.

## Plain TypeScript / Node (web bundle or CLI)

- Allowlist the few files with licensing, crypto, or anti-tamper logic.
- Externalize dependencies; obfuscating `node_modules` multiplies build time
  and breakage.
- Keep a reproducible seed policy for releases and a random seed for local
  experiments.

## Failure modes to check after any pass

- Runtime error from transformed identifiers (especially string-based
  reflection, decorators, and dynamic imports).
- Broken source maps or stack traces that now point nowhere.
- Bundle size and startup time regressions.
- The runtime shield injected twice, or not at all.

## What obfuscation cannot do

- Hide a secret that is shipped to the client.
- Stop a determined analyst with the running app.
- Replace server-side authorization.

Move load-bearing decisions to a server you control, and protect only what
remains.
