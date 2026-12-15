# Honesty checklist

Run this before writing the final report or updating a README.

## Forbidden claims

Never write, in any report, UI copy, commit, or comment:

- "unbreakable", "clone-proof", "cannot be cloned", "impossible to reverse
  engineer"
- "100% protected", "fully protected", "completely safe"
- "guaranteed" protection of any kind
- a clean-scan claim when a tool was unavailable or a scan was partial

## Required in every protection report

1. **Scope** — what was scanned (root, files enumerated) and which tools ran.
2. **Protected** — files/modules transformed, the build id, and the config
   hash when available.
3. **Still unprotected** — every finding not covered by the pass, and why:
   not selected, outside the allowlist, tool unavailable, ignored with a
   reason, or deferred.
4. **Residual risk** — one plain sentence: client code is inspectable, and a
   determined analyst can still reverse engineer it; xREA raises the cost.
5. **Next action** — re-scan, rotate a leaked secret, or move a decision
   server-side.

## Allowed phrasing

- "Raises the cost of reverse engineering and casual cloning."
- "N findings remain unprotected: ..."
- "The scan was partial: semgrep was unavailable, so vulnerability coverage
  is unknown."
- "This is a mitigation, not a guarantee."

## Ignore-file discipline

- Every `.xreaignore` line needs a `# reason`.
- A reason must name a real cause (generated file, vendored dependency,
  tracked false positive with an issue link), not "noise".
- Re-check ignored entries after every change: an ignore that outlives its
  reason is a hidden finding.
