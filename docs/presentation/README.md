# xREA &#8212; Trojan Wall Defence System

> A visual presentation of the xREA anti-reverse-engineering toolkit.
> Every screen image and every design token in this deck comes from the live
> Stitch project **Trojan Wall Defense System** &#8212; nothing is invented.

---

## Slide 1 &#8212; Seal the Gates

![xREA hero banner](assets/hero-banner.svg)

**xREA** is an MIT-licensed TypeScript toolkit that raises the cost of reverse
engineering and casual cloning. It combines selective build-time obfuscation,
runtime tamper signals, and an optional self-hosted verification service.

> Client-side code is inspectable by anyone who receives it. xREA attacks the
> economics of automated analysis instead of claiming to prevent it.

---

## Slide 2 &#8212; The Citadel at Arms (by the numbers)

![xREA by the numbers](assets/numbers-banner.svg)

| Number | What it counts |
| --- | --- |
| 6 packages | `cli`, `config-schema`, `desktop-app`, `landing`, `runtime-shield`, `verification-server` |
| 3 distributions | CLI / Vite plugin &#183; Tauri desktop app &#183; Claude Code Agent Skill |
| 33,500+ lines | TypeScript across the core packages |
| 86 test files | Vitest suites across the workspace |
| 0 runtime deps | The injected runtime shield is a zero-dependency IIFE |

---

## Slide 3 &#8212; The Siege Campaign (six steps)

![The six-step workflow](assets/steps-flow.svg)

1. **Scan** &#8212; full AST + string-entropy exposure audit of the target bundle.
2. **Triage** &#8212; severity-ranked findings: Critical, High, Medium, Low.
3. **Logic** &#8212; review control-flow branches and hardcoded secrets in place.
4. **Protect** &#8212; arm sealing passes: CFG flattening, literal &amp; token seal, symbol stripping.
5. **Report** &#8212; SARIF/JSON reports with `--fail-on` thresholds for CI gates.
6. **Verify** &#8212; optional self-hosted server holds licence validity, revocation, and anomaly detection.

---

## Slide 4 &#8212; The Landing Citadel

The public face: a Roman-citadel hero on aged parchment, oxblood ink, wax
seals, and Cinzel capitals.

![Stitch landing hero](assets/stitch_landing_viewport.jpg)

---

## Slide 5 &#8212; Overview: Citadel Posture

The desktop app opens on the Overview: exposure score, files audited, unsealed
vectors, sealed artifacts, attack-surface breakdown, and a priority-defense
callout with concrete file:line evidence.

![Stitch overview screen](assets/stitch_overview_viewport.jpg)

---

## Slide 6 &#8212; Results: Findings &amp; Evidence

Every finding carries severity, evidence, exact `file:line` location, and
status. Select findings and send them straight to a protection pass.

![Stitch results screen](assets/stitch_results.jpg)

---

## Slide 7 &#8212; Protect: Sealing &amp; Obfuscation Passes

Choose Minimal, Balanced Garrison, or Max Citadel. The Protect screen projects
the post-pass exposure score, runtime overhead, queued targets, and the exact
CLI equivalent command.

![Stitch protect screen](assets/stitch_protect.jpg)

---

## Slide 8 &#8212; Reports: Run History &amp; CI Gates

Track run history over time and gate CI with headless scan thresholds.

![Stitch reports screen](assets/stitch_reports.jpg)

---

## Design system fidelity

All artwork on this page is rendered with the exact token set of the Stitch
design system **Anti-REA &#8212; Historical Ink**:

| Token | Value |
| --- | --- |
| Oxblood | `#5A1E1B` |
| Blood red | `#9E1B1B` |
| Parchment ground | `#E8DFCE` |
| Iron ink | `#211B10` |
| Display font | Cinzel |
| Body font | Imprima |
| Mono font | Source Code Pro |

---

## Where to go next

- Read the full guide: [docs/GETTING_STARTED.md](../GETTING_STARTED.md)
- Contribute: [CONTRIBUTING.md](../../CONTRIBUTING.md)
- Security: [SECURITY.md](../../SECURITY.md)
- License: [MIT](../../LICENSE)
