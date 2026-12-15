# Severity rules

Every finding gets one of five tiers. The tier decides what must happen
before anyone may call the project ready to ship.

| Tier | Meaning | Required action |
| --- | --- | --- |
| `critical` | A credential or secret that would ship in the client bundle (gitleaks). | Remove or rotate it, move it server-side, then re-scan. Never suppress it. |
| `high` | A vulnerability with real impact if the code is inspected (`eval`, `Function`, `innerHTML` with untrusted data, weak crypto, ...). | Fix or mitigate the vulnerability itself. Accepting the risk needs an explicit user decision independent of obfuscation; obfuscation only limits logic exposure and is not remediation. |
| `medium` | Logic exposure or a lower-impact vulnerability (LLM logic leaks are at least medium). | Review; protect the module when the logic is sensitive. |
| `low` | Minor hygiene issue. | Backlog it; never let it hide a higher tier. |
| `info` | Context only. | No action required. |

## Mapping

- Secrets are always `critical`.
- Vulnerabilities follow the reporting tool's severity: `ERROR` → high,
  `WARNING` → medium, `INFO`/unknown → low.
- Logic-pass findings are never below medium.

## CI gate

`xrea-scan --fail-on <tier>` exits `0` only when the scan is complete and no
*unresolved* finding at or above that tier remains. A complete scan with a
gated finding exits `1`. A partial scan exits `2`, even when a gated finding
was already found, because an unavailable tool means coverage is unknown
(both codes fail CI). Recommended gate for public projects: `--fail-on high`.
Use `--fail-on critical` only as a temporary ratchet while clearing an
existing backlog.

A `.xreaignore` entry removes a finding from the gate only when it carries a
`# reason`. A bare pattern is still counted.

## Partial scans

A scan where a tool is `unavailable`, `error`, or `timeout` is partial. Treat
it as "unknown coverage", not as a pass, and say so in the report.
