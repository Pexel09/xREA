import { describe, expect, it } from 'vitest';
import {
  matchesDomain,
  normalizeDomainPattern,
  normalizeHostname,
  requestHostname,
} from './domain.js';

describe('normalizeHostname', () => {
  it('normalises case, trailing dots, ports, and IDNA', () => {
    expect(normalizeHostname('App.Example.COM')).toBe('app.example.com');
    expect(normalizeHostname('app.example.com.')).toBe('app.example.com');
    expect(normalizeHostname('BÜCHER.example')).toBe('xn--bcher-kva.example');
  });

  it('rejects malformed or ambiguous values', () => {
    for (const value of [
      '',
      ' ',
      'app.example.com:443',
      'app.example.com/path',
      'app example.com',
      '*.example.com',
      'app..example.com',
      '.app.example.com',
    ]) {
      expect(normalizeHostname(value)).toBeNull();
    }
  });
});

describe('normalizeDomainPattern', () => {
  it('accepts exact hosts and leftmost wildcards', () => {
    expect(normalizeDomainPattern('App.Example.com')).toBe('app.example.com');
    expect(normalizeDomainPattern('*.Example.com')).toBe('*.example.com');
  });

  it('rejects non-leftmost, multi-label, and TLD wildcards', () => {
    for (const value of ['*.*.example.com', 'app.*.example.com', '*.com', '*']) {
      expect(normalizeDomainPattern(value)).toBeNull();
    }
  });
});

describe('matchesDomain', () => {
  it('matches exact hosts case-insensitively', () => {
    expect(matchesDomain('app.example.com', ['app.example.com'])).toBe(true);
    expect(matchesDomain('APP.EXAMPLE.COM', ['app.example.com'])).toBe(true);
  });

  it('matches exactly one leftmost wildcard label', () => {
    expect(matchesDomain('app.example.com', ['*.example.com'])).toBe(true);
    expect(matchesDomain('example.com', ['*.example.com'])).toBe(false);
    expect(matchesDomain('a.b.example.com', ['*.example.com'])).toBe(false);
  });

  it('rejects suffix-confusion and unrelated domains', () => {
    expect(matchesDomain('evil-example.com', ['*.example.com'])).toBe(false);
    expect(matchesDomain('example.com.evil.test', ['*.example.com'])).toBe(false);
    expect(matchesDomain('evilapp.example.com', ['app.example.com'])).toBe(false);
  });
});

describe('requestHostname', () => {
  it('prefers Origin and strips its port', () => {
    expect(
      requestHostname('https://App.Example.com:8443', 'ignored.example.com'),
    ).toBe('app.example.com');
  });

  it('falls back to a valid Host header', () => {
    expect(requestHostname(undefined, 'app.example.com:443')).toBe('app.example.com');
  });

  it('does not fall back when Origin is present but malformed', () => {
    expect(requestHostname('not a url', 'app.example.com')).toBeNull();
    expect(requestHostname('null', 'app.example.com')).toBeNull();
  });

  it('rejects malformed Host values', () => {
    expect(requestHostname(undefined, 'app.example.com/path')).toBeNull();
    expect(requestHostname(undefined, 'user@app.example.com')).toBeNull();
    expect(requestHostname(undefined, undefined)).toBeNull();
  });
});
