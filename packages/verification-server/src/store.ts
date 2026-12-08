import type { AnomalyAction, AnomalyReason } from './anomaly.js';

export interface LicenseRecord {
  readonly id: string;
  readonly audience: string;
  readonly domains: readonly string[];
  readonly capabilities: readonly string[];
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface RevocationRecord {
  readonly jti?: string;
  readonly licenseId?: string;
  readonly reason: string;
  readonly revokedAt: number;
  readonly expiresAt?: number;
}

export interface BuildRecord {
  readonly buildId: string;
  readonly hashes: Readonly<Record<string, string>>;
  readonly createdAt: number;
  readonly signature?: string;
}

export interface ReportSummary {
  readonly buildId: string;
  readonly score: number;
  readonly signalCount: number;
  readonly receivedAt: number;
  readonly retainUntil: number;
}

export interface AnomalyRecord {
  readonly buildId: string;
  readonly score: number;
  readonly action: AnomalyAction;
  readonly reasons: readonly AnomalyReason[];
  readonly createdAt: number;
  readonly retainUntil: number;
}

export interface ReportAdmissionInput {
  readonly summary: ReportSummary;
  readonly since: number;
  readonly limit: number;
}

export interface ReportAdmission {
  readonly accepted: boolean;
  readonly windowReportCount: number;
}

export interface VerificationStore {
  getLicense(id: string): Promise<LicenseRecord | null>;
  saveLicense(record: LicenseRecord): Promise<void>;
  isRevoked(input: { jti?: string; licenseId?: string }): Promise<boolean>;
  revoke(input: RevocationRecord): Promise<void>;
  saveBuild(manifest: BuildRecord): Promise<void>;
  getBuild(id: string): Promise<BuildRecord | null>;
  recordReport(summary: ReportSummary): Promise<void>;
  countReportsSince(buildId: string, since: number): Promise<number>;
  admitReport(input: ReportAdmissionInput): Promise<ReportAdmission>;
  recordAnomaly(record: AnomalyRecord): Promise<void>;
  health(): Promise<void>;
}

export interface MemoryStoreOptions {
  readonly now?: () => number;
  readonly maxReports?: number;
  readonly maxAnomalies?: number;
}

/**
 * Development-grade in-memory adapter. The durable SQLite adapter and its driver
 * remain a documented Phase 4 open question; this store loses state on restart.
 */
export class MemoryVerificationStore implements VerificationStore {
  readonly #licenses = new Map<string, LicenseRecord>();
  readonly #revokedByJti = new Map<string, RevocationRecord>();
  readonly #revokedByLicense = new Map<string, RevocationRecord>();
  readonly #builds = new Map<string, BuildRecord>();
  readonly #reports: ReportSummary[] = [];
  readonly #anomalies: AnomalyRecord[] = [];
  readonly #now: () => number;
  readonly #maxReports: number;
  readonly #maxAnomalies: number;

  constructor(options: MemoryStoreOptions = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#maxReports = options.maxReports ?? 10_000;
    this.#maxAnomalies = options.maxAnomalies ?? 10_000;
  }

  get reports(): readonly ReportSummary[] {
    return this.#reports;
  }

  get anomalies(): readonly AnomalyRecord[] {
    return this.#anomalies;
  }

  #prune<T>(items: T[], at: number, retainUntil: (item: T) => number): void {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];

      if (item !== undefined && retainUntil(item) <= at) {
        items.splice(index, 1);
      }
    }
  }

  async getLicense(id: string): Promise<LicenseRecord | null> {
    return this.#licenses.get(id) ?? null;
  }

  async saveLicense(record: LicenseRecord): Promise<void> {
    this.#licenses.set(record.id, {
      ...record,
      domains: [...record.domains],
      capabilities: [...record.capabilities],
    });
  }

  async isRevoked(input: { jti?: string; licenseId?: string }): Promise<boolean> {
    const now = this.#now();
    const records = [
      input.jti === undefined ? undefined : this.#revokedByJti.get(input.jti),
      input.licenseId === undefined ? undefined : this.#revokedByLicense.get(input.licenseId),
    ];

    for (const record of records) {
      if (record === undefined) {
        continue;
      }

      if (record.expiresAt !== undefined && record.expiresAt <= now) {
        continue;
      }

      return true;
    }

    return false;
  }

  async revoke(input: RevocationRecord): Promise<void> {
    if (input.jti === undefined && input.licenseId === undefined) {
      throw new Error('revocation requires jti or licenseId');
    }

    const record: RevocationRecord = { ...input };

    if (input.jti !== undefined) {
      this.#putRevocation(this.#revokedByJti, input.jti, record);
    }

    if (input.licenseId !== undefined) {
      this.#putRevocation(this.#revokedByLicense, input.licenseId, record);
    }
  }

  #putRevocation(
    map: Map<string, RevocationRecord>,
    key: string,
    record: RevocationRecord,
  ): void {
    const existing = map.get(key);

    // Retain whichever expiry is later (missing means permanent), so a later
    // revocation can never shorten an existing one.
    if (
      existing !== undefined &&
      (existing.expiresAt ?? Number.POSITIVE_INFINITY) >=
        (record.expiresAt ?? Number.POSITIVE_INFINITY)
    ) {
      return;
    }

    map.set(key, record);
  }

  async saveBuild(manifest: BuildRecord): Promise<void> {
    this.#builds.set(manifest.buildId, {
      ...manifest,
      hashes: { ...manifest.hashes },
    });
  }

  async getBuild(id: string): Promise<BuildRecord | null> {
    return this.#builds.get(id) ?? null;
  }

  async recordReport(summary: ReportSummary): Promise<void> {
    const at = this.#now();
    this.#prune(this.#reports, at, (report) => report.retainUntil);
    this.#reports.push({ ...summary });

    if (this.#reports.length > this.#maxReports) {
      this.#reports.shift();
    }
  }

  async countReportsSince(buildId: string, since: number): Promise<number> {
    return this.#reports.filter(
      (report) => report.buildId === buildId && report.receivedAt >= since,
    ).length;
  }

  async admitReport(input: ReportAdmissionInput): Promise<ReportAdmission> {
    // No awaits between the count and the push: concurrent callers cannot both
    // observe a count below the limit and then exceed it.
    const at = this.#now();
    this.#prune(this.#reports, at, (report) => report.retainUntil);

    const windowReportCount = this.#reports.filter(
      (report) =>
        report.buildId === input.summary.buildId && report.receivedAt >= input.since,
    ).length;

    if (windowReportCount >= input.limit) {
      return { accepted: false, windowReportCount };
    }

    this.#reports.push({ ...input.summary });

    if (this.#reports.length > this.#maxReports) {
      this.#reports.shift();
    }

    return { accepted: true, windowReportCount };
  }

  async recordAnomaly(record: AnomalyRecord): Promise<void> {
    const at = this.#now();
    this.#prune(this.#anomalies, at, (anomaly) => anomaly.retainUntil);
    this.#anomalies.push({
      ...record,
      reasons: [...record.reasons],
    });

    if (this.#anomalies.length > this.#maxAnomalies) {
      this.#anomalies.shift();
    }
  }

  async health(): Promise<void> {
    return Promise.resolve();
  }
}
