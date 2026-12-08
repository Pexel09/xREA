import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { logicFindingsSchema, toLogicFindingView } from '../llm/logicFinding';
import type { PreviewPayload } from '../llm/preview';
import type { LlmProviderId } from '../llm/providers';
import { mockToFindingView } from '../results/findingView';
import type { FindingView } from '../results/findingView';
import { MOCK_FINDINGS } from '../mock/mockData';
import { hasTauriInternals } from './appVersion';

/**
 * Runs the approved logic pass. The Tauri path delegates to the bridge
 * sidecar (Rust `run_logic_pass`), which reads cloud API keys from
 * Windows Credential Manager itself — keys never enter the frontend.
 * The browser preview replays mock logic findings for Ollama only.
 */

export interface LogicPassInput {
  providerId: LlmProviderId;
  model: string;
  payload: PreviewPayload;
}

export interface LogicTransport {
  dataSource: 'bridge' | 'mock';
  hasApiKey: (providerId: LlmProviderId) => Promise<boolean>;
  runLogicPass: (input: LogicPassInput) => Promise<FindingView[]>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createMockLogicTransport(): LogicTransport {
  return {
    dataSource: 'mock',
    async hasApiKey(providerId) {
      return providerId === 'ollama';
    },
    async runLogicPass({ providerId, payload }) {
      if (providerId !== 'ollama') {
        throw new Error(
          'Cloud calls need an API key configured in Settings (Phase 7).',
        );
      }
      const previewFiles = new Set(payload.files.map((file) => file.file));
      return MOCK_FINDINGS.filter(
        (finding) =>
          finding.category === 'logic' && previewFiles.has(finding.file),
      ).map(mockToFindingView);
    },
  };
}

export function createTauriLogicTransport(
  invokeFn: InvokeFn = (cmd, args) => tauriInvoke(cmd, args),
): LogicTransport {
  return {
    dataSource: 'bridge',
    async hasApiKey(providerId) {
      const raw = await invokeFn('has_api_key', { provider: providerId });
      return raw === true;
    },
    async runLogicPass({ providerId, model, payload }) {
      const raw = await invokeFn('run_logic_pass', { providerId, model, payload });
      const findings = logicFindingsSchema.parse(raw);
      return findings.map((finding) => toLogicFindingView(finding, model));
    },
  };
}

export function createLogicTransport(): LogicTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriLogicTransport() : createMockLogicTransport();
}
