export interface CompiledRuntimePolicy {
  readonly v: 1;
  readonly b: string;
  readonly p: readonly number[];
  readonly d: readonly [number, number];
  readonly c: number;
  readonly a: readonly CompiledRuntimeAction[];
  readonly i: readonly CompiledIntegrityEntry[];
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
