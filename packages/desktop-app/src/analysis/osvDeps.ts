import { z } from 'zod';
import type { AnalysisItem, Severity } from './reportModel.js';

/**
 * OSV.dev dependency pre-pass: exact-version package coordinates in,
 * known-CVE findings out. Pure and transport-injected — no filesystem, no
 * model call, and no project code leaves the machine: the only payload is
 * `{ package: { name, ecosystem: 'npm' }, version }` per dependency, sent
 * to the public OSV API. Any transport failure fails open with a warning
 * so an offline scan still completes.
 *
 * Scope (deliberately narrow): exact versions only, from `package-lock.json`
 * (v1–v3) when present, otherwise exact pins in `package.json`. Range
 * specifiers (`^`, `~`, `*`, URLs) are skipped rather than guessed at,
 * because OSV matches exact versions and a guessed version would either
 * miss real CVEs or invent false ones.
 */

export const OSV_API_BASE = 'https://api.osv.dev/v1';

/** Maximum number of queries OSV accepts in one querybatch request. */
export const OSV_QUERYBATCH_MAX_QUERIES = 1000;

export interface ExactDependency {
  name: string;
  version: string;
  /** Manifest/lockfile the version came from: 'package-lock.json' | 'package.json'. */
  sourceFile: string;
}

export interface OsvDependencyFinding {
  packageName: string;
  version: string;
  vulnId: string;
  /** CVE alias when OSV reports one, else the vuln id itself when it is a CVE. */
  cveId: string;
  severity: Severity;
  advisoryUrl: string;
  summary: string;
  sourceFile: string;
}

export interface OsvTransportRequest {
  url: string;
  method: 'GET' | 'POST';
  body?: unknown;
}

export interface OsvTransportResponse {
  status: number;
  json: () => Promise<unknown>;
}

export type OsvTransport = (
  req: OsvTransportRequest,
) => Promise<OsvTransportResponse>;

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactVersionOf(value: unknown): string | null {
  return typeof value === 'string' && EXACT_VERSION.test(value) ? value : null;
}

function coordinateKey(dep: Pick<ExactDependency, 'name' | 'version'>): string {
  return `${dep.name}\u0000${dep.version}`;
}

/** Lockfile v3/v2 `packages` map: "node_modules/<name>" -> { version }. */
function fromLockfilePackages(
  packages: Record<string, unknown>,
): ExactDependency[] {
  const found: Array<ExactDependency & { depth: number }> = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (key === '' || !key.includes('node_modules/')) continue;
    if (!isRecord(entry)) continue;
    const version = exactVersionOf(entry.version);
    if (version === null) continue;
    const marker = 'node_modules/';
    const name = key.slice(key.lastIndexOf(marker) + marker.length);
    if (name === '') continue;
    found.push({
      name,
      version,
      sourceFile: 'package-lock.json',
      depth: key.split(marker).length - 1,
    });
  }
  // Shallowest copy of an identical coordinate wins (the hoisted, resolved
  // one), but distinct versions of the same package are distinct queries.
  found.sort((a, b) => a.depth - b.depth);
  const byCoordinate = new Map<string, ExactDependency>();
  for (const dep of found) {
    const key = coordinateKey(dep);
    if (!byCoordinate.has(key)) {
      byCoordinate.set(key, {
        name: dep.name,
        version: dep.version,
        sourceFile: dep.sourceFile,
      });
    }
  }
  return [...byCoordinate.values()];
}

/** Lockfile v1 `dependencies` tree (nested objects keyed by package name). */
function fromLockfileV1(dependencies: Record<string, unknown>): ExactDependency[] {
  const byCoordinate = new Map<string, ExactDependency>();
  const visit = (entries: Record<string, unknown>) => {
    for (const [name, entry] of Object.entries(entries)) {
      if (!isRecord(entry)) continue;
      const version = exactVersionOf(entry.version);
      if (version !== null) {
        const dep = { name, version, sourceFile: 'package-lock.json' };
        const key = coordinateKey(dep);
        if (!byCoordinate.has(key)) byCoordinate.set(key, dep);
      }
      const nested = entry.dependencies;
      if (isRecord(nested)) visit(nested);
    }
  };
  visit(dependencies);
  return [...byCoordinate.values()];
}

/** Exact pins from package.json dependencies/devDependencies (never ranges). */
function fromManifestPins(pkg: Record<string, unknown>): ExactDependency[] {
  const pins: ExactDependency[] = [];
  const seen = new Set<string>();
  for (const field of ['dependencies', 'devDependencies'] as const) {
    const section = pkg[field];
    if (!isRecord(section)) continue;
    for (const [name, raw] of Object.entries(section)) {
      const version = exactVersionOf(raw);
      if (version === null) continue;
      const dep = { name, version, sourceFile: 'package.json' };
      const key = coordinateKey(dep);
      if (seen.has(key)) continue;
      seen.add(key);
      pins.push(dep);
    }
  }
  return pins;
}

/**
 * Exact-version dependencies from a parsed package.json + optional parsed
 * package-lock.json. Lockfile entries win over manifest pins for the same
 * package. Sorted by name for deterministic output.
 */
export function parseExactDependencies(
  packageJson: unknown,
  packageLock: unknown | null,
): ExactDependency[] {
  const byCoordinate = new Map<string, ExactDependency>();
  // Lockfile-over-manifest precedence is by package *name*: any lockfile
  // coordinate for a name blocks the manifest pin for that name, while
  // distinct lockfile versions of one name are all retained.
  const lockfileNames = new Set<string>();

  if (isRecord(packageLock)) {
    const fromPackages = isRecord(packageLock.packages)
      ? fromLockfilePackages(packageLock.packages)
      : [];
    const fromV1 = fromPackages.length === 0 && isRecord(packageLock.dependencies)
      ? fromLockfileV1(packageLock.dependencies)
      : [];
    for (const dep of [...fromPackages, ...fromV1]) {
      lockfileNames.add(dep.name);
      const key = coordinateKey(dep);
      if (!byCoordinate.has(key)) byCoordinate.set(key, dep);
    }
  }

  if (isRecord(packageJson)) {
    for (const dep of fromManifestPins(packageJson)) {
      if (lockfileNames.has(dep.name)) continue;
      const key = coordinateKey(dep);
      if (!byCoordinate.has(key)) byCoordinate.set(key, dep);
    }
  }

  return [...byCoordinate.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : a.version > b.version ? 1 : 0,
  );
}

const batchResponseSchema = z.object({
  results: z.array(
    z.object({
      vulns: z.array(z.object({ id: z.string().min(1) })).optional(),
      next_page_token: z.string().optional(),
    }),
  ),
});
type BatchResult = z.infer<typeof batchResponseSchema>['results'][number];

const vulnDetailSchema = z.object({
  id: z.string().min(1),
  summary: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  severity: z
    .array(z.object({ type: z.string(), score: z.string() }))
    .optional(),
  database_specific: z.object({ severity: z.string().optional() }).optional(),
  references: z
    .array(z.object({ type: z.string(), url: z.string() }))
    .optional(),
});
type VulnDetail = z.infer<typeof vulnDetailSchema>;

/** Parses a CVSS vector (`CVSS:3.1/AV:N/...` or v2 `(AV:N/...)`) into metrics. */
function parseCvssVector(score: string): Map<string, string> | null {
  const metrics = new Map<string, string>();
  for (const segment of score.trim().split('/')) {
    const clean = segment.replace(/^\(/, '').replace(/\)$/, '');
    const colon = clean.indexOf(':');
    if (colon <= 0) continue;
    const key = clean.slice(0, colon).trim().toUpperCase();
    const value = clean.slice(colon + 1).trim().toUpperCase();
    if (key !== '' && value !== '') metrics.set(key, value);
  }
  return metrics.size === 0 ? null : metrics;
}

function roundUpOneDecimal(value: number): number {
  const scaled = Math.round(value * 100_000);
  if (scaled % 10_000 === 0) return scaled / 100_000;
  return Math.floor(scaled / 10_000 + 1) / 10;
}

function pickMetric(
  metrics: Map<string, string>,
  key: string,
  weights: Record<string, number>,
): number | null {
  const value = metrics.get(key);
  if (value === undefined) return null;
  const weight = weights[value];
  return weight === undefined ? null : weight;
}

function cvssV3Score(metrics: Map<string, string>): number | null {
  const av = pickMetric(metrics, 'AV', { N: 0.85, A: 0.62, L: 0.55, P: 0.2 });
  const ac = pickMetric(metrics, 'AC', { L: 0.77, H: 0.44 });
  const scope = metrics.get('S');
  const c = pickMetric(metrics, 'C', { H: 0.56, L: 0.22, N: 0 });
  const i = pickMetric(metrics, 'I', { H: 0.56, L: 0.22, N: 0 });
  const a = pickMetric(metrics, 'A', { H: 0.56, L: 0.22, N: 0 });
  const ui = pickMetric(metrics, 'UI', { N: 0.85, R: 0.62 });
  if (av === null || ac === null || c === null || i === null || a === null || ui === null) {
    return null;
  }
  if (scope !== 'U' && scope !== 'C') return null;
  const prWeights = scope === 'U' ? { N: 0.85, L: 0.62, H: 0.27 } : { N: 0.85, L: 0.68, H: 0.5 };
  const pr = pickMetric(metrics, 'PR', prWeights);
  if (pr === null) return null;
  const iscBase = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact =
    scope === 'U'
      ? 6.42 * iscBase
      : 7.52 * (iscBase - 0.029) - 3.25 * Math.pow(iscBase - 0.02, 15);
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * pr * ui;
  const raw = scope === 'U' ? impact + exploitability : 1.08 * (impact + exploitability);
  return roundUpOneDecimal(Math.min(10, raw));
}

function cvssV2Score(metrics: Map<string, string>): number | null {
  const av = pickMetric(metrics, 'AV', { L: 0.395, A: 0.646, N: 1.0 });
  const ac = pickMetric(metrics, 'AC', { H: 0.35, M: 0.61, L: 0.71 });
  const au = pickMetric(metrics, 'AU', { M: 0.45, S: 0.56, N: 0.704 });
  const c = pickMetric(metrics, 'C', { N: 0, P: 0.275, C: 0.66 });
  const i = pickMetric(metrics, 'I', { N: 0, P: 0.275, C: 0.66 });
  const a = pickMetric(metrics, 'A', { N: 0, P: 0.275, C: 0.66 });
  if (av === null || ac === null || au === null || c === null || i === null || a === null) {
    return null;
  }
  const impact = 10.41 * (1 - (1 - c) * (1 - i) * (1 - a));
  if (impact === 0) return 0;
  const exploitability = 20 * av * ac * au;
  const raw = (0.6 * impact + 0.4 * exploitability - 1.5) * 1.176;
  return Math.min(10, Math.max(0, Math.floor(raw * 10 + 0.5) / 10));
}

function cvssV4Score(metrics: Map<string, string>): number | null {
  const av = pickMetric(metrics, 'AV', { N: 0.85, A: 0.62, L: 0.55, P: 0.2 });
  const ac = pickMetric(metrics, 'AC', { L: 0.77, H: 0.44 });
  const atRaw = metrics.get('AT') ?? 'N';
  const at = atRaw === 'N' ? 1 : atRaw === 'P' ? 0.4 : null;
  const pr = pickMetric(metrics, 'PR', { N: 0.85, L: 0.62, H: 0.27 });
  const ui = pickMetric(metrics, 'UI', { N: 0.85, P: 0.62, A: 0.27 });
  const impactWeights = { H: 0.56, L: 0.22, N: 0 };
  const vc = pickMetric(metrics, 'VC', impactWeights);
  const vi = pickMetric(metrics, 'VI', impactWeights);
  const va = pickMetric(metrics, 'VA', impactWeights);
  if (av === null || ac === null || at === null || pr === null || ui === null || vc === null || vi === null || va === null) {
    return null;
  }
  const sub = (key: string): number | null =>
    pickMetric(metrics, key, impactWeights) ?? (metrics.has(key) ? null : 0);
  const sc = sub('SC');
  const si = sub('SI');
  const sa = sub('SA');
  if (sc === null || si === null || sa === null) return null;
  const vulnerableIsc = 1 - (1 - vc) * (1 - vi) * (1 - va);
  const subsequentIsc = 1 - (1 - sc) * (1 - si) * (1 - sa);
  const isc = 1 - (1 - vulnerableIsc) * (1 - subsequentIsc);
  if (isc <= 0) return 0;
  const hasSubsequent = sc > 0 || si > 0 || sa > 0;
  const impact = hasSubsequent
    ? 7.52 * (isc - 0.029) - 3.25 * Math.pow(isc - 0.02, 15)
    : 6.42 * isc;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * at * pr * ui;
  const raw = hasSubsequent ? 1.08 * (impact + exploitability) : impact + exploitability;
  // A vulnerable-system-only CVSS v4 score tops out below 10 (9.3 for the
  // worst network vector); subsequent-system impact can reach 10.
  return roundUpOneDecimal(Math.min(hasSubsequent ? 10 : 9.3, raw));
}

/** Base score for one `severity[]` entry: numeric scores pass through, CVSS vectors parse by type. */
function cvssScoreOf(entryType: string, score: string): number | null {
  const trimmed = score.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const metrics = parseCvssVector(trimmed);
  if (metrics === null) return null;
  const type = entryType.trim().toUpperCase();
  if (type.includes('V4')) return cvssV4Score(metrics);
  if (type.includes('V2')) return cvssV2Score(metrics);
  if (type.includes('V3')) return cvssV3Score(metrics);
  if (metrics.has('VC') || metrics.has('AT')) return cvssV4Score(metrics);
  if (metrics.has('AU')) return cvssV2Score(metrics);
  return cvssV3Score(metrics);
}

function severityBandOf(score: number): Severity {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

/**
 * OSV severity for one vuln detail payload. GitHub-sourced entries carry
 * `database_specific.severity` (CRITICAL/HIGH/MODERATE/LOW); otherwise
 * `severity[].score` is read per its `type` — a numeric score maps directly
 * and a CVSS v2/v3/v4 vector is parsed to its base score — on the usual
 * 9/7/4 bands. Anything unreported defaults to medium rather than being dropped.
 */
export function osvSeverityOf(detail: unknown): Severity {
  if (!isRecord(detail)) return 'medium';
  const reported = isRecord(detail.database_specific)
    ? detail.database_specific.severity
    : undefined;
  if (typeof reported === 'string') {
    switch (reported.toUpperCase()) {
      case 'CRITICAL':
        return 'critical';
      case 'HIGH':
        return 'high';
      case 'MODERATE':
      case 'MEDIUM':
        return 'medium';
      case 'LOW':
        return 'low';
      default:
        break;
    }
  }
  if (Array.isArray(detail.severity)) {
    for (const entry of detail.severity) {
      if (!isRecord(entry) || typeof entry.score !== 'string') continue;
      const score = cvssScoreOf(typeof entry.type === 'string' ? entry.type : '', entry.score);
      if (score === null) continue;
      return severityBandOf(score);
    }
  }
  return 'medium';
}

function cveIdOf(detail: VulnDetail): string {
  const alias = detail.aliases?.find((a) => a.startsWith('CVE-'));
  if (alias !== undefined) return alias;
  return detail.id.startsWith('CVE-') ? detail.id : detail.id;
}

function advisoryUrlOf(detail: VulnDetail): string {
  const preferred =
    detail.references?.find((r) => r.type === 'ADVISORY') ??
    detail.references?.find((r) => r.type === 'WEB');
  return preferred?.url ?? `https://osv.dev/vulnerability/${detail.id}`;
}

export interface OsvRunOptions {
  /** Override the API base (tests / self-hosted mirrors). */
  baseUrl?: string;
  /**
   * Relative overall budget for the detail-enrichment phase, in
   * milliseconds from the start of that phase. Defaults to
   * {@link DEFAULT_DETAIL_DEADLINE_MS}.
   */
  detailDeadlineMs?: number;
  /**
   * Absolute deadline for the detail-enrichment phase, as epoch
   * milliseconds. When set it takes precedence over `detailDeadlineMs`;
   * the field name alone determines the units (never the magnitude).
   */
  detailDeadlineAtMs?: number;
}

export const DEFAULT_DETAIL_DEADLINE_MS = 15_000;

/**
 * Runs the OSV pre-pass for already-collected exact dependencies.
 * Fails open: transport/HTTP/parse failures return a warning and whatever
 * findings were already confirmed, never a throw.
 */
export async function runOsvPrePass(
  deps: readonly ExactDependency[],
  transport: OsvTransport,
  options: OsvRunOptions = {},
): Promise<{ findings: OsvDependencyFinding[]; warning: string | null }> {
  if (deps.length === 0) return { findings: [], warning: null };
  const base = (options.baseUrl ?? OSV_API_BASE).replace(/\/$/, '');
  // Callers pass lockfile-parsed deps (already deduped by coordinate);
  // dedupe again by name+version so a repeated coordinate never
  // double-reports a CVE, while distinct versions are each queried.
  const seen = new Set<string>();
  const uniqueDeps = deps.filter((dep) => {
    const key = `${dep.name}@${dep.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Collect unique vuln ids per dependency; details are fetched once each.
  const wanted = new Map<string, ExactDependency[]>();
  let warning: string | null = null;
  const collectResult = (result: BatchResult, dep: ExactDependency): string | null => {
    for (const vuln of result.vulns ?? []) {
      const list = wanted.get(vuln.id) ?? [];
      if (!list.includes(dep)) list.push(dep);
      wanted.set(vuln.id, list);
    }
    const token = result.next_page_token;
    return typeof token === 'string' && token !== '' ? token : null;
  };

  // OSV accepts at most 1,000 queries per querybatch request. Split the
  // coordinates into chunks; results stay associated with their chunk's
  // coordinates by position. A failed chunk sets a warning but does not
  // discard findings from chunks that completed.
  let pending: Array<{ dep: ExactDependency; token: string }> = [];
  for (let start = 0; start < uniqueDeps.length; start += OSV_QUERYBATCH_MAX_QUERIES) {
    const chunk = uniqueDeps.slice(start, start + OSV_QUERYBATCH_MAX_QUERIES);
    let batch: z.infer<typeof batchResponseSchema>;
    try {
      const res = await transport({
        url: `${base}/querybatch`,
        method: 'POST',
        body: {
          queries: chunk.map((dep) => ({
            package: { name: dep.name, ecosystem: 'npm' },
            version: dep.version,
          })),
        },
      });
      if (res.status !== 200) {
        throw new Error(`OSV responded with HTTP ${res.status}`);
      }
      batch = batchResponseSchema.parse(await res.json());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'request failed';
      if (warning === null) {
        warning = `Dependency CVE check (OSV) did not complete — incomplete batch: ${message}. The rest of the scan is unaffected.`;
      }
      continue;
    }
    batch.results.forEach((result, index) => {
      const dep = chunk[index];
      if (dep === undefined) return;
      const token = collectResult(result, dep);
      if (token !== null) pending.push({ dep, token });
    });
  }
  if (wanted.size === 0 && pending.length === 0 && warning !== null) {
    return { findings: [], warning };
  }

  // Fetch subsequent pages per dependency coordinate until no
  // next_page_token remains. A pagination failure keeps every finding
  // confirmed so far and surfaces an incomplete-check warning.
  const seenTokens = new Map<string, Set<string>>();
  let pageRounds = 0;
  while (pending.length > 0) {
    pageRounds += 1;
    if (pageRounds > 10_000) {
      warning =
        'Dependency CVE check (OSV) did not complete — incomplete pagination: too many result pages. The rest of the scan is unaffected.';
      break;
    }
    const round = pending.slice(0, OSV_QUERYBATCH_MAX_QUERIES);
    pending = pending.slice(OSV_QUERYBATCH_MAX_QUERIES);
    let page: z.infer<typeof batchResponseSchema>;
    try {
      const res = await transport({
        url: `${base}/querybatch`,
        method: 'POST',
        body: {
          queries: round.map(({ dep, token }) => ({
            package: { name: dep.name, ecosystem: 'npm' },
            version: dep.version,
            page_token: token,
          })),
        },
      });
      if (res.status !== 200) {
        throw new Error(`OSV responded with HTTP ${res.status}`);
      }
      page = batchResponseSchema.parse(await res.json());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'request failed';
      warning = `Dependency CVE check (OSV) did not complete — incomplete pagination: ${message}. The rest of the scan is unaffected.`;
      break;
    }
    let repeatedToken = false;
    page.results.forEach((result, index) => {
      const entry = round[index];
      if (entry === undefined) return;
      const token = collectResult(result, entry.dep);
      if (token === null) return;
      const key = coordinateKey(entry.dep);
      const seenForDep = seenTokens.get(key) ?? new Set<string>([entry.token]);
      if (seenForDep.has(token)) {
        repeatedToken = true;
        return;
      }
      seenForDep.add(token);
      seenTokens.set(key, seenForDep);
      pending.push({ dep: entry.dep, token });
    });
    if (repeatedToken) {
      warning =
        'Dependency CVE check (OSV) did not complete — incomplete pagination: OSV repeated a page token. The rest of the scan is unaffected.';
      break;
    }
  }

  const detailPhaseStartedAt = Date.now();
  const detailBudgetMs = Math.max(
    0,
    options.detailDeadlineAtMs !== undefined
      ? options.detailDeadlineAtMs - detailPhaseStartedAt
      : (options.detailDeadlineMs ?? DEFAULT_DETAIL_DEADLINE_MS),
  );
  let detailDeadlineHit = false;

  const findings: OsvDependencyFinding[] = [];
  for (const [vulnId, affected] of wanted) {
    let detail: VulnDetail | null = null;
    if (!detailDeadlineHit && Date.now() - detailPhaseStartedAt >= detailBudgetMs) {
      detailDeadlineHit = true;
    }
    if (!detailDeadlineHit) {
      try {
        const res = await transport({
          url: `${base}/vulns/${encodeURIComponent(vulnId)}`,
          method: 'GET',
        });
        if (res.status === 200) {
          detail = vulnDetailSchema.parse(await res.json());
        }
      } catch {
        detail = null;
      }
    }
    for (const dep of affected) {
      findings.push({
        packageName: dep.name,
        version: dep.version,
        vulnId,
        cveId: detail === null ? cveIdOf({ id: vulnId }) : cveIdOf(detail),
        severity: detail === null ? 'medium' : osvSeverityOf(detail),
        advisoryUrl:
          detail === null
            ? `https://osv.dev/vulnerability/${vulnId}`
            : advisoryUrlOf(detail),
        summary: detail?.summary ?? vulnId,
        sourceFile: dep.sourceFile,
      });
    }
  }

  if (detailDeadlineHit) {
    const deadlineWarning = `Dependency CVE check (OSV) did not complete — incomplete detail enrichment: the overall detail deadline (${detailBudgetMs}ms) expired. Remaining vulnerabilities are listed without detail. The rest of the scan is unaffected.`;
    warning = warning === null ? deadlineWarning : `${warning} ${deadlineWarning}`;
  }

  findings.sort(
    (a, b) =>
      a.packageName.localeCompare(b.packageName) || a.cveId.localeCompare(b.cveId),
  );
  return { findings, warning };
}

/** Default transport: global fetch with an abort timeout. */
export function createFetchOsvTransport(timeoutMs = 5000): OsvTransport {
  return async (req) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(req.url, {
        method: req.method,
        headers: { 'Content-Type': 'application/json' },
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        signal: controller.signal,
      });
      const body: unknown = await res.json().catch(() => null);
      return { status: res.status, json: async () => body };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Maps OSV findings onto analyzer items for the shared report pipeline. */
export function osvFindingsToItems(
  findings: readonly OsvDependencyFinding[],
): AnalysisItem[] {
  return findings.map((finding) => ({
    id: `osv:${finding.packageName}@${finding.version}:${finding.vulnId}`,
    kind: 'dependency' as const,
    severity: finding.severity,
    tool: 'osv' as const,
    rule: finding.cveId,
    title: `${finding.packageName} ${finding.version} is affected by ${finding.cveId}`,
    explanation: finding.summary,
    advisoryUrl: finding.advisoryUrl,
    file: finding.sourceFile,
    line: 1,
    column: null,
  }));
}
