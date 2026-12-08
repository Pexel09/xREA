import { createFilter } from 'vite';
import type { ShieldConfig, ShieldTarget } from '@xrea/config-schema';

export interface TargetMatcher {
  readonly target: ShieldTarget;
  readonly index: number;
  matches(moduleId: string): boolean;
}

export interface MatchResult {
  readonly target: ShieldTarget;
  readonly targetIndex: number;
  readonly moduleId: string;
}

export interface MatchOutcome {
  readonly match: MatchResult | null;
  readonly overlaps: readonly string[];
}

export function createTargetMatchers(config: ShieldConfig): TargetMatcher[] {
  return config.targets.map((target, index) => {
    const matches = createFilter(target.files, [], { resolve: false });

    return {
      target,
      index,
      matches: (moduleId: string) => matches(moduleId),
    };
  });
}

/**
 * Applies the first-target-wins rule and reports any later targets that also
 * match. Module IDs must already be normalised project-relative POSIX paths.
 */
export function matchModule(
  moduleId: string,
  matchers: readonly TargetMatcher[],
): MatchOutcome {
  const winningMatcher = matchers.find((matcher) => matcher.matches(moduleId));

  if (winningMatcher === undefined) {
    return { match: null, overlaps: [] };
  }

  const overlaps = matchers
    .filter((matcher) => matcher !== winningMatcher && matcher.matches(moduleId))
    .map((matcher) => matcher.target.name);

  return {
    match: {
      target: winningMatcher.target,
      targetIndex: winningMatcher.index,
      moduleId,
    },
    overlaps,
  };
}
