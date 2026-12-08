/**
 * Bundled semgrep ruleset (v0) as embedded text — the single source of
 * truth. It is materialized to a temp file at runtime (see `semgrep.ts`)
 * so the compiled sidecar executable works without adjacent files.
 * Scope: intentionally narrow JavaScript/TypeScript patterns where code is
 * shipped to a browser and a cloning tool can read it directly. Expand only
 * with fixtures + tests alongside each new rule.
 */
export const DEFAULT_RULES_YAML = `# xREA desktop bundled semgrep ruleset (v0): offline, deterministic.
rules:
  - id: xrea.dangerous-eval
    languages: [typescript, javascript]
    severity: ERROR
    message: eval() executes arbitrary code and exposes it to any reader of the bundle.
    metadata:
      category: security
      technology: [javascript, typescript]
    pattern: eval(...)

  - id: xrea.function-constructor
    languages: [typescript, javascript]
    severity: ERROR
    message: The Function constructor compiles strings into code, like eval().
    metadata:
      category: security
      technology: [javascript, typescript]
    pattern: new Function(...)

  - id: xrea.dom-inner-html
    languages: [typescript, javascript]
    severity: WARNING
    message: Assigning to innerHTML can enable script injection and exposes markup logic.
    metadata:
      category: security
      technology: [javascript, typescript]
    pattern: $EL.innerHTML = $VALUE

  - id: xrea.document-write
    languages: [typescript, javascript]
    severity: WARNING
    message: document.write() injects markup from script and can enable injection attacks.
    metadata:
      category: security
      technology: [javascript, typescript]
    pattern: document.write(...)

  - id: xrea.math-random-token
    languages: [typescript, javascript]
    severity: WARNING
    message: Math.random() is predictable; never use it for tokens, IDs, or secrets.
    metadata:
      category: security
      technology: [javascript, typescript]
    pattern: Math.random()

  - id: xrea.weak-hash
    languages: [typescript, javascript]
    severity: WARNING
    message: MD5/SHA1 are weak hashes; use a modern hash or a dedicated KDF where appropriate.
    metadata:
      category: security
      technology: [javascript, typescript]
    patterns:
      - pattern-either:
          - pattern: createHash("md5", ...)
          - pattern: createHash("sha1", ...)
          - pattern: md5(...)
          - pattern: sha1(...)
`;
