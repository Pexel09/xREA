import { describe, expect, it } from 'vitest';
import { MemoryVerificationStore, type LicenseRecord } from './store.js';

const NOW = 1_700_000_000_000;

function license(overrides: Partial<LicenseRecord> = {}): LicenseRecord {
  return {
    id: 'lic_test',
    audience: 'product-id',
    domains: ['app.example.com'],
    capabilities: ['pro'],
    createdAt: NOW,
    expiresAt: NOW + 3_600_000,
    ...overrides,
  };
}

describe('MemoryVerificationStore', () => {
  it('stores and retrieves licences without aliasing input arrays', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW });
    const domains = ['app.example.com'];
    const capabilities = ['pro'];
    const input = license({ domains, capabilities });

    await store.saveLicense(input);
    domains.push('evil.example.com');
    capabilities.push('admin');

    const stored = await store.getLicense('lic_test');

    expect(stored?.domains).toEqual(['app.example.com']);
    expect(stored?.capabilities).toEqual(['pro']);
    expect(await store.getLicense('missing')).toBeNull();
  });

  it('revokes by jti and licence id, honouring expiry', async () => {
    let now = NOW;
    const store = new MemoryVerificationStore({ now: () => now });

    await store.revoke({ jti: 'jti-1', reason: 'abuse', revokedAt: NOW });
    await store.revoke({
      licenseId: 'lic_test',
      reason: 'refund',
      revokedAt: NOW,
      expiresAt: NOW + 1000,
    });

    expect(await store.isRevoked({ jti: 'jti-1' })).toBe(true);
    expect(await store.isRevoked({ licenseId: 'lic_test' })).toBe(true);
    expect(await store.isRevoked({ jti: 'other', licenseId: 'other' })).toBe(false);

    now = NOW + 1001;

    expect(await store.isRevoked({ licenseId: 'lic_test' })).toBe(false);
    expect(await store.isRevoked({ jti: 'jti-1' })).toBe(true);
  });

  it('never lets a temporary revocation shorten a permanent one', async () => {
    let now = NOW;
    const store = new MemoryVerificationStore({ now: () => now });

    await store.revoke({ licenseId: 'lic_permanent', reason: 'abuse', revokedAt: NOW });
    await store.revoke({
      licenseId: 'lic_permanent',
      reason: 'temporary',
      revokedAt: NOW,
      expiresAt: NOW + 1000,
    });

    now = NOW + 5000;

    expect(await store.isRevoked({ licenseId: 'lic_permanent' })).toBe(true);
  });

  it('never lets a later temporary revocation shorten an earlier one', async () => {
    let now = NOW;
    const store = new MemoryVerificationStore({ now: () => now });

    await store.revoke({
      licenseId: 'lic_typed',
      reason: 'long',
      revokedAt: NOW,
      expiresAt: NOW + 10_000,
    });
    await store.revoke({
      licenseId: 'lic_typed',
      reason: 'short',
      revokedAt: NOW,
      expiresAt: NOW + 1000,
    });

    now = NOW + 2000;

    expect(await store.isRevoked({ licenseId: 'lic_typed' })).toBe(true);

    now = NOW + 10_001;

    expect(await store.isRevoked({ licenseId: 'lic_typed' })).toBe(false);
  });

  it('atomically admits reports only up to the per-build limit', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW });
    const summary = {
      buildId: 'build-a',
      score: 10,
      signalCount: 1,
      receivedAt: NOW,
      retainUntil: NOW + 1000,
    };
    const since = NOW - 1000;

    const results = await Promise.all(
      Array.from({ length: 5 }, () => store.admitReport({ summary, since, limit: 3 })),
    );

    expect(results.filter((result) => result.accepted)).toHaveLength(3);
    expect(results.filter((result) => !result.accepted)).toHaveLength(2);
    expect(store.reports).toHaveLength(3);
    expect(await store.countReportsSince('build-a', since)).toBe(3);
  });

  it('requires a revocation handle', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW });

    await expect(store.revoke({ reason: 'invalid', revokedAt: NOW })).rejects.toThrow();
  });

  it('stores builds and bounded report summaries', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW, maxReports: 2 });

    await store.saveBuild({
      buildId: 'build-1',
      hashes: { 'assets/app.js': 'a'.repeat(64) },
      createdAt: NOW,
    });

    const build = await store.getBuild('build-1');
    expect(build?.hashes['assets/app.js']).toBe('a'.repeat(64));
    expect(await store.getBuild('missing')).toBeNull();

    for (const buildId of ['a', 'b', 'c']) {
      await store.recordReport({
        buildId,
        score: 10,
        signalCount: 1,
        receivedAt: NOW,
        retainUntil: NOW + 1000,
      });
    }

    expect(store.reports.map((report) => report.buildId)).toEqual(['b', 'c']);
  });

  it('counts reports per build in a window and bounds anomaly records', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW, maxAnomalies: 2 });

    await store.recordReport({
      buildId: 'build-a',
      score: 10,
      signalCount: 1,
      receivedAt: NOW - 1000,
      retainUntil: NOW + 1000,
    });
    await store.recordReport({
      buildId: 'build-a',
      score: 10,
      signalCount: 1,
      receivedAt: NOW,
      retainUntil: NOW + 1000,
    });
    await store.recordReport({
      buildId: 'build-b',
      score: 10,
      signalCount: 1,
      receivedAt: NOW,
      retainUntil: NOW + 1000,
    });

    expect(await store.countReportsSince('build-a', NOW - 500)).toBe(1);
    expect(await store.countReportsSince('build-a', NOW - 2000)).toBe(2);
    expect(await store.countReportsSince('build-c', NOW - 2000)).toBe(0);

    for (const buildId of ['a', 'b', 'c']) {
      await store.recordAnomaly({
        buildId,
        score: 10,
        action: 'allow',
        reasons: [],
        createdAt: NOW,
        retainUntil: NOW + 1000,
      });
    }

    expect(store.anomalies.map((record) => record.buildId)).toEqual(['b', 'c']);
  });

  it('drops expired report and anomaly summaries on later writes', async () => {
    const store = new MemoryVerificationStore({ now: () => NOW });

    await store.recordReport({
      buildId: 'build-expired',
      score: 10,
      signalCount: 1,
      receivedAt: NOW,
      retainUntil: NOW,
    });
    await store.recordReport({
      buildId: 'build-fresh',
      score: 10,
      signalCount: 1,
      receivedAt: NOW,
      retainUntil: NOW + 1000,
    });

    expect(store.reports.map((report) => report.buildId)).toEqual(['build-fresh']);

    await store.recordAnomaly({
      buildId: 'expired',
      score: 10,
      action: 'allow',
      reasons: [],
      createdAt: NOW,
      retainUntil: NOW,
    });
    await store.recordAnomaly({
      buildId: 'fresh',
      score: 10,
      action: 'allow',
      reasons: [],
      createdAt: NOW,
      retainUntil: NOW + 1000,
    });

    expect(store.anomalies.map((record) => record.buildId)).toEqual(['fresh']);
  });

  it('reports healthy', async () => {
    const store = new MemoryVerificationStore();

    await expect(store.health()).resolves.toBeUndefined();
  });
});
