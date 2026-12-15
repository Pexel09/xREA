import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GUIDANCE_END,
  GUIDANCE_START,
  buildGuidanceSection,
  mergeGuidance,
  updateAgentGuidance,
} from './agentGuidance';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xrea-guidance-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const INPUT = {
  protectedFiles: ['src/b.ts', 'src/a.ts', 'src/a.ts'],
  configFile: 'shield.config.ts',
  buildId: 'build-1',
};

describe('buildGuidanceSection', () => {
  it('lists protected modules and states what is not covered', () => {
    const section = buildGuidanceSection(INPUT);
    expect(section).toContain('Never hardcode secrets');
    expect(section).toContain('Re-run xREA');
    expect(section).toContain('- `src/a.ts`');
    expect(section).toContain('- `src/b.ts`');
    expect(section.match(/src\/a\.ts/g)).toHaveLength(1);
    expect(section).toContain('not covered by this pass');
    // Honesty: no absolute protection claim.
    expect(section).not.toMatch(/unbreakable|100% protected/i);
  });

  it('escapes marker tokens in metadata so the section stays unambiguous', () => {
    const section = buildGuidanceSection({
      protectedFiles: ['src/<!-- xrea:end -->.ts'],
      configFile: '<!-- xrea:start -->.ts',
      buildId: '<!-- xrea:end -->',
    });
    // Exactly the section's own delimiters remain.
    expect(section.split(GUIDANCE_START)).toHaveLength(2);
    expect(section.split(GUIDANCE_END)).toHaveLength(2);
  });
});

describe('mergeGuidance', () => {
  it('appends a section and keeps existing content', () => {
    const merged = mergeGuidance('# House rules\n\nBe kind.\n', 'SECTION');
    expect(merged.text.startsWith('# House rules\n\nBe kind.\n')).toBe(true);
    expect(merged.text.endsWith('SECTION\n')).toBe(true);
    expect(merged.warning).toBeNull();
  });

  it('replaces the marked section instead of duplicating it', () => {
    const first = mergeGuidance('', `${GUIDANCE_START}\nold\n${GUIDANCE_END}`);
    const second = mergeGuidance(
      first.text,
      `${GUIDANCE_START}\nnew\n${GUIDANCE_END}`,
    );
    expect(second.text.match(/xrea:start/g)).toHaveLength(1);
    expect(second.text).toContain('new');
    expect(second.text).not.toContain('old');
    expect(second.warning).toBeNull();
  });

  it('does not pair an unmatched start with a later section end', () => {
    const existing = `${GUIDANCE_START}\nfirst\n${GUIDANCE_START}\nsecond\n${GUIDANCE_END}`;
    const merged = mergeGuidance(
      existing,
      `${GUIDANCE_START}\nNEW\n${GUIDANCE_END}`,
    );
    expect(merged.warning).not.toBeNull();
    // Nothing was replaced: both original sections and the new one remain.
    expect(merged.text.match(/xrea:start/g)).toHaveLength(3);
    expect(merged.text).toContain('first');
    expect(merged.text).toContain('second');
    expect(merged.text).toContain('NEW');
  });

  it('ignores an end marker that appears before the start marker', () => {
    const existing = `${GUIDANCE_END}\nkeep me\n${GUIDANCE_START}\nold`;
    const merged = mergeGuidance(existing, 'NEW');
    expect(merged.text).toContain('keep me');
    expect(merged.text).toContain('old');
    expect(merged.text).toContain('NEW');
    expect(merged.warning).not.toBeNull();
  });

  it('appends when the start marker has no matching end', () => {
    const merged = mergeGuidance(`${GUIDANCE_START}\nold`, 'NEW');
    expect(merged.text).toContain('old');
    expect(merged.text).toContain('NEW');
    expect(merged.warning).not.toBeNull();
  });

  it('warns instead of choosing between two complete sections', () => {
    const existing = `${GUIDANCE_START}\na\n${GUIDANCE_END}\n${GUIDANCE_START}\nb\n${GUIDANCE_END}`;
    const merged = mergeGuidance(existing, 'NEW');
    expect(merged.warning).not.toBeNull();
    expect(merged.text).toContain('a');
    expect(merged.text).toContain('b');
  });
});

describe('updateAgentGuidance', () => {
  it('creates CLAUDE.md when neither guidance file exists', () => {
    const dir = tempDir();
    const result = updateAgentGuidance(dir, INPUT);
    expect(result).toEqual({ file: 'CLAUDE.md', created: true, warning: null });
    const text = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(text).toContain(GUIDANCE_START);
    expect(text).toContain(GUIDANCE_END);
  });

  it('uses an existing AGENTS.md and preserves the rest of it', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'AGENTS.md'), '# Agent notes\n\nKeep tests green.\n');
    const result = updateAgentGuidance(dir, INPUT);
    expect(result.file).toBe('AGENTS.md');
    expect(result.created).toBe(false);
    const text = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(text).toContain('Keep tests green.');
    expect(text).toContain(GUIDANCE_START);
  });

  it('prefers CLAUDE.md when both files exist', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'CLAUDE.md'), '# Claude\n');
    writeFileSync(join(dir, 'AGENTS.md'), '# Agents\n');
    expect(updateAgentGuidance(dir, INPUT).file).toBe('CLAUDE.md');
  });

  it('refuses to write through a symlinked guidance file', () => {
    const dir = tempDir();
    const outsideDir = tempDir();
    const outside = join(outsideDir, 'outside.md');
    writeFileSync(outside, 'outside content\n');
    try {
      symlinkSync(outside, join(dir, 'CLAUDE.md'));
    } catch {
      // Windows without symlink privileges: the guard itself is unchanged.
      return;
    }

    const result = updateAgentGuidance(dir, INPUT);
    expect(result.warning).toContain('symbolic link');
    expect(readFileSync(outside, 'utf8')).toBe('outside content\n');
  });

  it('preserves a restrictive mode across the atomic replace', () => {
    if (process.platform === 'win32') return; // chmod is a no-op there
    const dir = tempDir();
    const path = join(dir, 'CLAUDE.md');
    writeFileSync(path, '# Claude\n', { mode: 0o600 });

    updateAgentGuidance(dir, INPUT);

    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('is idempotent across repeated protection passes', () => {
    const dir = tempDir();
    updateAgentGuidance(dir, INPUT);
    updateAgentGuidance(dir, { ...INPUT, buildId: 'build-2' });
    const text = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(text.match(/xrea:start/g)).toHaveLength(1);
    expect(text).toContain('build-2');
    expect(text).not.toContain('build-1');
  });
});
