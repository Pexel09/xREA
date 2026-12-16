export interface CompiledRuntimePolicy {
  readonly v: 1;
  readonly b: string;
  readonly p: readonly number[];
  readonly d: readonly [number, number];
  readonly c: number;
  readonly a: readonly CompiledRuntimeAction[];
  readonly i: readonly CompiledIntegrityEntry[];
  readonly f?: CompiledVerificationPolicy;
}

export interface CompiledVerificationPolicy {
  /** Verification endpoint base URL, trailing slash removed. */
  readonly e: string;
  /** Report tuple: [minScore, sampleRate, batchSize, intervalMs]. */
  readonly r?: readonly [number, number, number, number];
  /** License tuple: [tokenSource (1=meta, 2=cookie), tokenName]. */
  readonly l?: readonly [number, string];
}

export interface CompiledRuntimeAction {
  readonly k: number;
  readonly s: number;
  readonly p: number;
  readonly c: number;
  readonly u?: string;
  readonly t?: string;
  readonly m?: string;
}

export interface CompiledIntegrityEntry {
  readonly u: string;
  readonly h: string;
}
