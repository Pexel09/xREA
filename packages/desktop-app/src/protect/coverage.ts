import { isAbsolute, relative, resolve } from 'node:path';

/**
 * Re-bases build module IDs onto the project root.
 *
 * Vite normalizes module IDs against its own `root`, which can be a
 * subdirectory of the project passed as `--cwd` (for example `root: 'app'`).
 * Findings, the registry, and `.xreaignore` all use project-root-relative
 * paths, so a raw module ID is not directly comparable: with Vite root
 * `/repo/app`, the module `src/pricing.ts` is `app/src/pricing.ts` from the
 * project root.
 */

export interface CoverageInput {
  projectRoot: string;
  /** Resolved Vite root from the build result (empty/undefined = same as project). */
  buildRoot?: string;
  modules: readonly string[];
}

function toPosix(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function coveredProjectFiles(input: CoverageInput): Set<string> {
  const projectRoot = resolve(input.projectRoot);
  const buildRoot =
    input.buildRoot !== undefined && input.buildRoot.length > 0
      ? resolve(input.buildRoot)
      : projectRoot;
  const covered = new Set<string>();

  for (const moduleId of input.modules) {
    if (isAbsolute(moduleId)) {
      covered.add(toPosix(relative(projectRoot, moduleId)));
      continue;
    }
    const normalized = toPosix(moduleId);
    // Only the rebased ID: when both roots are equal the rebase is the
    // identity, and when they differ the raw ID belongs to Vite's root,
    // not to the project tree findings use.
    covered.add(toPosix(relative(projectRoot, resolve(buildRoot, normalized))));
  }

  return covered;
}
