import type { ShieldTarget } from '@xrea/config-schema';

/**
 * Turns selected findings into `shield.config.ts` targets.
 *
 * Grouping rule: findings under a feature directory (depth ≥ 2 below the
 * project root, e.g. `src/features/billing/…`) become one directory-glob
 * target per directory — the shape the CLI examples use. Findings in
 * top-level files become literal single-file targets. Merging is
 * conservative: patterns already owned by an existing target are skipped,
 * and same-name targets gain files instead of duplicating names.
 */

export interface ProposedTargetInput {
  file: string;
}

export interface MergeResult {
  targets: ShieldTarget[];
  added: ShieldTarget[];
  modified: ShieldTarget[];
}

const SOURCE_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx'] as const;

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'target';
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  let suffix = 2;
  while (taken.has(name)) {
    name = `${base}-${suffix}`;
    suffix += 1;
  }
  taken.add(name);
  return name;
}

function targetNameForFile(file: string, taken: Set<string>): string {
  const segments = file.split('/').filter((segment) => segment.length > 0);
  const dirSegments = segments.slice(0, -1);
  const fileName = segments[segments.length - 1] ?? 'target';
  const stem = fileName.replace(/\.[^.]+$/, '');

  let base: string;
  if (dirSegments.length >= 2) {
    base = slugify(dirSegments.slice(-2).join('-'));
  } else if (stem === 'index' && dirSegments.length === 1) {
    base = slugify(`${dirSegments[0]}-index`);
  } else {
    base = slugify(stem);
  }
  return uniqueName(base, taken);
}

export type ProtectionPreset = ShieldTarget['preset'];

export function proposeTargets(
  findings: readonly ProposedTargetInput[],
  preset: ProtectionPreset = 'balanced',
): ShieldTarget[] {
  const groups = new Map<string, { nameBase: string; files: string[] }>();
  const takenNames = new Set<string>();

  const groupFor = (key: string, nameBase: string): { nameBase: string; files: string[] } => {
    const existing = groups.get(key);
    if (existing !== undefined) return existing;
    const created = { nameBase, files: [] as string[] };
    groups.set(key, created);
    return created;
  };

  for (const finding of findings) {
    const file = finding.file.replace(/\\/g, '/');
    const segments = file.split('/').filter((segment) => segment.length > 0);
    const dirSegments = segments.slice(0, -1);

    if (dirSegments.length >= 2) {
      const dir = dirSegments.join('/');
      const group = groupFor(dir, dirSegments.slice(-2).join('-'));
      for (const extension of SOURCE_EXTENSIONS) {
        const pattern = `${dir}/**/*.${extension}`;
        if (!group.files.includes(pattern)) {
          group.files.push(pattern);
        }
      }
    } else {
      const group = groupFor(file, targetNameForFile(file, new Set<string>()));
      if (!group.files.includes(file)) {
        group.files.push(file);
      }
    }
  }

  const targets: ShieldTarget[] = [];
  for (const group of groups.values()) {
    targets.push({
      name: uniqueName(slugify(group.nameBase), takenNames),
      files: group.files,
      preset,
    });
  }
  targets.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return targets;
}

export function mergeProposedTargets(
  existing: readonly ShieldTarget[],
  proposed: readonly ShieldTarget[],
): MergeResult {
  const targets: ShieldTarget[] = existing.map((target) => ({
    ...target,
    files: [...target.files],
  }));
  const added: ShieldTarget[] = [];
  const modified: ShieldTarget[] = [];

  const ownedPatterns = new Set<string>();
  for (const target of targets) {
    for (const pattern of target.files) {
      ownedPatterns.add(pattern);
    }
  }

  for (const candidate of proposed) {
    const sameName = targets.find((target) => target.name === candidate.name);
    if (sameName !== undefined) {
      const fresh = candidate.files.filter((pattern) => !ownedPatterns.has(pattern));
      if (fresh.length > 0) {
        sameName.files.push(...fresh);
        for (const pattern of fresh) ownedPatterns.add(pattern);
        modified.push({ ...sameName, files: [...sameName.files] });
      }
      continue;
    }

    const fresh = candidate.files.filter((pattern) => !ownedPatterns.has(pattern));
    if (fresh.length === 0) continue;
    const created: ShieldTarget = { ...candidate, files: fresh };
    targets.push(created);
    added.push(created);
    for (const pattern of fresh) ownedPatterns.add(pattern);
  }

  return { targets, added, modified };
}
