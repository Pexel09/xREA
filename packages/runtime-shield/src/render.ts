import type { CompiledRuntimePolicy } from './policy.js';
import { runtimeEntry } from './runtime.js';

export interface RuntimeRenderInput {
  readonly policy: CompiledRuntimePolicy;
}

const SCRIPT_BREAKOUT = /[<>&\u2028\u2029]/g;

const ESCAPES: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

function escapeJson(json: string): string {
  return json.replace(SCRIPT_BREAKOUT, (character) => ESCAPES[character] ?? character);
}

/**
 * Renders the injected runtime asset. The runtime body is embedded from the
 * compiled entry function so the shipped artifact stays a single IIFE with no
 * imports; the policy is escaped to prevent script-element breakout.
 */
export function renderRuntime(input: RuntimeRenderInput): string {
  const policyJson = escapeJson(JSON.stringify(input.policy));
  const body = runtimeEntry.toString();

  return `(function(){var p=${policyJson};try{if(typeof window==="undefined"||!window.document){return;}(${body})(p,window,window.document);}catch(e){}}());`;
}
