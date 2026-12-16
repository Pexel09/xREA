import type { ShieldConfig, ResponseAction } from '@xrea/config-schema';
import type {
  CompiledIntegrityEntry,
  CompiledRuntimeAction,
  CompiledRuntimePolicy,
  CompiledVerificationPolicy,
} from '@xrea/runtime-shield';

const ACTION_KIND = {
  noop: 0,
  reload: 1,
  overlay: 2,
  redirect: 3,
} as const satisfies Record<ResponseAction['type'], number>;

export interface CompileRuntimePolicyInput {
  readonly config: ShieldConfig;
  readonly buildId: string;
  readonly integrity?: readonly CompiledIntegrityEntry[];
}

function compileAction(action: ResponseAction): CompiledRuntimeAction {
  const base = {
    k: ACTION_KIND[action.type],
    s: action.atScore,
    p: action.probability,
    c: 'maxPerSession' in action ? action.maxPerSession : 1,
  };

  switch (action.type) {
    case 'overlay':
      return {
        ...base,
        ...(action.title === undefined ? {} : { t: action.title }),
        m: action.message,
      };
    case 'redirect':
      return { ...base, u: action.url };
    default:
      return base;
  }
}

function compileVerification(
  verification: ShieldConfig['verification'],
): CompiledVerificationPolicy | undefined {
  if (!verification?.enabled || verification.endpoint === undefined) {
    return undefined;
  }

  const endpoint = verification.endpoint.replace(/\/+$/, '');
  const report = verification.report;
  const license = verification.license;
  const compiledLicense =
    license?.enabled === true &&
    license.tokenSource !== 'none' &&
    license.tokenName !== undefined
      ? ([license.tokenSource === 'meta' ? 1 : 2, license.tokenName] as const)
      : undefined;

  return {
    e: endpoint,
    ...(report?.enabled === true
      ? {
          r: [
            report.minScore,
            report.sampleRate,
            report.batchSize,
            report.intervalMs,
          ] as const,
        }
      : {}),
    ...(compiledLicense === undefined ? {} : { l: compiledLicense }),
  };
}

/**
 * Compiles developer-facing runtime config into the opaque transport consumed by
 * the injected IIFE. Keys are deliberately meaningless in shipped output.
 */
export function compileRuntimePolicy(
  input: CompileRuntimePolicyInput,
): CompiledRuntimePolicy {
  const { probes, response } = input.config.runtime;
  const verification = compileVerification(input.config.verification);

  return {
    v: 1,
    b: input.buildId,
    p: [
      probes.devtools ? 1 : 0,
      probes.timing ? 1 : 0,
      probes.integrity ? 1 : 0,
      probes.automation ? 1 : 0,
      probes.decoys,
    ],
    d: [response.delay.minMs, response.delay.maxMs],
    c: response.cooldownMs,
    a: response.actions.map(compileAction),
    i: input.integrity ?? [],
    ...(verification === undefined ? {} : { f: verification }),
  };
}
