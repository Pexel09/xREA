import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { hasTauriInternals } from '../bridge/appVersion';
import type { LlmProviderId } from '../llm/providers';
import type { AgentContextFiles } from './prompts';

/**
 * Transports for specialist-agent runs and project-context reads.
 *
 * `runAgent` is a single model call with caller-owned system/user text —
 * the desktop shell injects the provider API key from Credential Manager
 * (same contract as the logic pass) and the bridge sidecar makes the call
 * with the existing provider builders. Consent and preview gating stay in
 * the UI layer (Logic review), exactly like the logic pass: callers must
 * only invoke this for preview-approved text under saved consent.
 *
 * `readAgentContext` reads CLAUDE.md/AGENTS.md at the project root through
 * the bridge's inside-root guard. Read-only; no writes anywhere.
 */

export interface AgentRunRequest {
  providerId: LlmProviderId;
  model: string;
  system: string;
  userText: string;
}

export interface AgentTransport {
  dataSource: 'bridge' | 'mock';
  runAgent: (req: AgentRunRequest) => Promise<string>;
}

export interface AgentContextTransport {
  dataSource: 'bridge' | 'mock';
  readInvariants: (root: string | null) => Promise<AgentContextFiles>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createMockAgentTransport(): AgentTransport {
  return {
    dataSource: 'mock',
    async runAgent(req) {
      if (req.system.includes('paste-ready fix request')) {
        return [
          '# Fix Request (mock preview)',
          '',
          'Mock fix prompt generated in browser preview. The desktop app',
          'writes a concrete request from the finding and excerpt you approved.',
        ].join('\n');
      }
      return '{"findings":[]}';
    },
  };
}

export function createTauriAgentTransport(
  invokeFn: InvokeFn = (cmd, args) => tauriInvoke(cmd, args),
): AgentTransport {
  return {
    dataSource: 'bridge',
    async runAgent(req) {
      const raw = await invokeFn('run_agent', {
        providerId: req.providerId,
        model: req.model,
        system: req.system,
        userText: req.userText,
      });
      return z.string().parse(raw);
    },
  };
}

export function createAgentTransport(): AgentTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriAgentTransport() : createMockAgentTransport();
}

const agentContextSchema = z.object({
  claudeMd: z.string().nullable(),
  agentsMd: z.string().nullable(),
});

export function createMockAgentContextTransport(): AgentContextTransport {
  return {
    dataSource: 'mock',
    async readInvariants() {
      return {
        claudeMd:
          '# Project invariants (mock preview)\n- All external API calls go through the server.\n- Secrets never ship in the client bundle.',
        agentsMd: null,
      };
    },
  };
}

export function createTauriAgentContextTransport(
  invokeFn: InvokeFn = (cmd, args) => tauriInvoke(cmd, args),
): AgentContextTransport {
  return {
    dataSource: 'bridge',
    async readInvariants(root) {
      const raw = await invokeFn('read_agent_context', { root: root ?? '' });
      return agentContextSchema.parse(raw);
    },
  };
}

export function createAgentContextTransport(): AgentContextTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri
    ? createTauriAgentContextTransport()
    : createMockAgentContextTransport();
}
