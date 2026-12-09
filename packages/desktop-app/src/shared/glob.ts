/**
 * Minimal POSIX-style glob matching shared by the ignore file and the
 * protection-coverage check: `**` crosses directory separators, `*` and `?`
 * do not. Case sensitivity is the caller's policy (Windows paths are
 * case-insensitive; other filesystems usually are not).
 *
 * Matching is a token-by-token dynamic program (O(pattern × path)), not a
 * generated RegExp: patterns such as `*a*a*a*…b` would otherwise backtrack
 * exponentially on a non-matching path.
 */

export interface GlobMatchOptions {
  caseInsensitive?: boolean;
}

type Token =
  | { type: 'literal'; char: string }
  | { type: 'star' }
  | { type: 'globstar' }
  | { type: 'dirs' }
  | { type: 'question' };

function tokenize(glob: string): Token[] {
  const tokens: Token[] = [];
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index] ?? '';
    if (character === '*') {
      if (glob[index + 1] === '*') {
        if (glob[index + 2] === '/') {
          // `**/` also matches zero directories: `a/**/b` matches `a/b`.
          tokens.push({ type: 'dirs' });
          index += 2;
        } else {
          tokens.push({ type: 'globstar' });
          index += 1;
        }
      } else {
        tokens.push({ type: 'star' });
      }
    } else if (character === '?') {
      tokens.push({ type: 'question' });
    } else {
      tokens.push({ type: 'literal', char: character });
    }
  }
  return tokens;
}

function matches(value: string, tokens: readonly Token[]): boolean {
  const length = value.length;
  // dp[j] = the tokens consumed so far match value[0..j).
  let dp: boolean[] = new Array<boolean>(length + 1).fill(false);
  dp[0] = true;

  for (const token of tokens) {
    const next: boolean[] = new Array<boolean>(length + 1).fill(false);
    if (token.type === 'globstar') {
      next[0] = dp[0] ?? false;
      for (let j = 1; j <= length; j += 1) {
        next[j] = (dp[j] ?? false) || (next[j - 1] ?? false);
      }
    } else if (token.type === 'dirs') {
      let anyBefore = false;
      for (let j = 0; j <= length; j += 1) {
        next[j] =
          (dp[j] ?? false) ||
          (j > 0 && value[j - 1] === '/' && anyBefore);
        if (dp[j] === true) anyBefore = true;
      }
    } else if (token.type === 'star') {
      next[0] = dp[0] ?? false;
      for (let j = 1; j <= length; j += 1) {
        next[j] =
          (dp[j] ?? false) ||
          (value[j - 1] !== '/' && (next[j - 1] ?? false));
      }
    } else if (token.type === 'question') {
      for (let j = 1; j <= length; j += 1) {
        next[j] = (dp[j - 1] ?? false) && value[j - 1] !== '/';
      }
    } else {
      for (let j = 1; j <= length; j += 1) {
        next[j] = (dp[j - 1] ?? false) && value[j - 1] === token.char;
      }
    }
    dp = next;
  }

  return dp[length] ?? false;
}

export function globMatches(
  value: string,
  glob: string,
  options: GlobMatchOptions = {},
): boolean {
  const caseInsensitive = options.caseInsensitive === true;
  const pattern = caseInsensitive ? glob.toLowerCase() : glob;
  const input = caseInsensitive ? value.toLowerCase() : value;
  return matches(input, tokenize(pattern));
}
