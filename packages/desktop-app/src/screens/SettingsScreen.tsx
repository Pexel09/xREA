import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import type { KeyStoreTransport } from '../bridge/keyStore';
import { LLM_PROVIDERS, getProvider } from '../llm/providers';
import type { LlmProviderId } from '../llm/providers';
import type { DesktopSettings } from '../settings/settingsStore';

export interface SettingsScreenProps {
  settings: DesktopSettings;
  keyStore: KeyStoreTransport;
  onSettingsChange: (patch: Partial<DesktopSettings>) => void;
}

const CLOUD_PROVIDERS = LLM_PROVIDERS.filter((provider) => provider.kind === 'cloud');
const PRESETS = [
  {
    id: 'light' as const,
    label: 'Light',
    description: 'String encoding and identifier renaming only.',
  },
  {
    id: 'balanced' as const,
    label: 'Balanced',
    description:
      'Encoded strings and identifier renaming, with selective control-flow flattening and dead-code injection.',
  },
  {
    id: 'aggressive' as const,
    label: 'Aggressive',
    description: 'Control-flow flattening and dead-code injection.',
  },
];

/**
 * Settings: LLM defaults, API keys (Windows Credential Manager on desktop,
 * session-only memory in browser preview — never plaintext config),
 * protection defaults, and the telemetry opt-in (off; nothing is collected
 * by this build).
 */
export function SettingsScreen({
  settings,
  keyStore,
  onSettingsChange,
}: SettingsScreenProps) {
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  // null = unknown (not checked yet, or the check failed).
  const [keyStatus, setKeyStatus] = useState<Record<string, boolean | null>>({});
  const [keyError, setKeyError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      CLOUD_PROVIDERS.map(async (provider) => {
        try {
          return [provider.id, await keyStore.hasApiKey(provider.id)] as const;
        } catch (error) {
          if (!cancelled) {
            setKeyError(
              error instanceof Error
                ? error.message
                : 'The configured API keys could not be checked.',
            );
          }
          // Unknown, not "not set": the check failed, so say so honestly.
          return [provider.id, null] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) {
        setKeyStatus(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [keyStore]);

  const selectedProvider = getProvider(settings.defaultProviderId) ?? LLM_PROVIDERS[0]!;
  const selectedModel =
    settings.defaultModelByProvider[settings.defaultProviderId] ??
    selectedProvider.defaultModel;

  const saveKey = async (providerId: LlmProviderId) => {
    const value = (keyInputs[providerId] ?? '').trim();
    if (value.length === 0) return;
    setKeyError(null);
    try {
      await keyStore.setApiKey(providerId, value);
      setKeyStatus((previous) => ({ ...previous, [providerId]: true }));
      setKeyInputs((previous) => ({ ...previous, [providerId]: '' }));
    } catch (error) {
      setKeyError(
        error instanceof Error ? error.message : 'The key could not be saved.',
      );
    }
  };

  const removeKey = async (providerId: LlmProviderId) => {
    setKeyError(null);
    try {
      await keyStore.deleteApiKey(providerId);
      setKeyStatus((previous) => ({ ...previous, [providerId]: false }));
    } catch (error) {
      setKeyError(
        error instanceof Error ? error.message : 'The key could not be removed.',
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl leading-7 font-semibold">Settings</h1>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
          Defaults for logic review and protection, plus where API keys live
          (never in config files).
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <section
            aria-labelledby="settings-llm-heading"
            className="rounded-[20px] bg-panel p-5"
          >
            <h2 id="settings-llm-heading" className="text-base font-medium">
              LLM defaults
            </h2>
            <label htmlFor="settings-provider" className="mt-4 block text-sm font-medium">
              Default provider
            </label>
            <select
              id="settings-provider"
              value={settings.defaultProviderId}
              onChange={(event) =>
                onSettingsChange({
                  defaultProviderId: event.target.value as LlmProviderId,
                })
              }
              className="mt-2 h-10 w-full rounded-lg border border-line bg-raised px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-white"
            >
              {LLM_PROVIDERS.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>

            <label htmlFor="settings-model" className="mt-5 block text-sm font-medium">
              Default model ({selectedProvider.name})
            </label>
            <input
              id="settings-model"
              type="text"
              value={selectedModel}
              onChange={(event) =>
                onSettingsChange({
                  defaultModelByProvider: {
                    ...settings.defaultModelByProvider,
                    [settings.defaultProviderId]: event.target.value,
                  },
                })
              }
              placeholder={selectedProvider.modelPlaceholder}
              className="mt-2 h-10 w-full rounded-lg border border-line bg-raised px-3 text-sm text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-white"
            />
            <p className="mt-2 text-xs leading-5 text-faint">
              Used as the starting point on the Logic review screen. Per-project
              consent still applies there before anything is sent.
            </p>
          </section>

          <section
            aria-labelledby="settings-protection-heading"
            className="rounded-[20px] bg-panel p-5"
          >
            <h2 id="settings-protection-heading" className="text-base font-medium">
              Protection defaults
            </h2>
            <p className="mt-1 text-sm text-muted">
              Preset for new targets the Protect screen proposes.
            </p>
            <div
              role="radiogroup"
              aria-label="Protection preset"
              className="mt-4 space-y-2.5"
            >
              {PRESETS.map((preset) => {
                const selected = settings.protectionPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onSettingsChange({ protectionPreset: preset.id })}
                    className={`w-full rounded-[14px] p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-white ${
                      selected
                        ? 'bg-raised ring-1 ring-white/50'
                        : 'bg-ground ring-1 ring-line hover:ring-faint'
                    }`}
                  >
                    <span className="text-sm font-medium">{preset.label}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-faint">
                      {preset.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-labelledby="settings-telemetry-heading"
            className="rounded-[20px] bg-panel p-5"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="settings-telemetry-heading" className="text-base font-medium">
                  Telemetry
                </h2>
                <p className="mt-1 max-w-md text-sm leading-6 text-muted">
                  Off by default. This build collects no telemetry; the toggle
                  is reserved for a future opt-in service and sends nothing.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.telemetryOptIn}
                aria-label="Telemetry opt-in"
                onClick={() =>
                  onSettingsChange({ telemetryOptIn: !settings.telemetryOptIn })
                }
                className={`relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  settings.telemetryOptIn ? 'bg-white' : 'bg-raised ring-1 ring-line'
                }`}
              >
                <span
                  className={`absolute top-0.5 size-5 rounded-full transition-all ${
                    settings.telemetryOptIn
                      ? 'left-[22px] bg-black'
                      : 'left-0.5 bg-faint'
                  }`}
                />
              </button>
            </div>
          </section>
        </div>

        <section
          aria-labelledby="settings-keys-heading"
          className="rounded-[20px] bg-panel p-5"
        >
          <h2 id="settings-keys-heading" className="text-base font-medium">
            API keys
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            {keyStore.dataSource === 'bridge'
              ? 'Stored in Windows Credential Manager. Keys never appear in config files or reports.'
              : 'Browser preview only: keys are kept in memory for this session and lost on reload. The desktop app stores them in Windows Credential Manager.'}
          </p>

          {keyError !== null && (
            <p
              role="alert"
              className="mt-3 rounded-lg bg-negativedim px-4 py-3 text-sm text-negative"
            >
              {keyError}
            </p>
          )}

          <div className="mt-4 space-y-5">
            {CLOUD_PROVIDERS.map((provider) => {
              const configured = keyStatus[provider.id] === true;
              const statusLabel =
                keyStatus[provider.id] === true
                  ? 'Configured'
                  : keyStatus[provider.id] === false
                    ? 'Not set'
                    : 'Unknown';
              const inputId = `api-key-${provider.id}`;
              return (
                <div key={provider.id}>
                  <div className="flex items-center gap-2.5">
                    <p className="text-sm font-medium">{provider.name}</p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ${
                        configured
                          ? 'bg-positivedim text-positive'
                          : 'bg-raised text-muted'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <label htmlFor={inputId} className="sr-only">
                    {provider.name} API key
                  </label>
                  <div className="mt-2 flex gap-2">
                    <input
                      id={inputId}
                      type="password"
                      autoComplete="off"
                      value={keyInputs[provider.id] ?? ''}
                      onChange={(event) =>
                        setKeyInputs((previous) => ({
                          ...previous,
                          [provider.id]: event.target.value,
                        }))
                      }
                      placeholder={configured ? '••••••••••' : 'Paste API key'}
                      className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-raised px-3 font-mono text-sm text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-white"
                    />
                    <PrimaryButton onClick={() => void saveKey(provider.id)}>
                      Save key
                    </PrimaryButton>
                    {configured && (
                      <button
                        type="button"
                        onClick={() => void removeKey(provider.id)}
                        className="inline-flex h-10 shrink-0 items-center rounded-full border border-line px-4 text-sm text-muted transition-colors hover:border-faint hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-faint">
            <Icon name="lock" size={14} className="mt-0.5 shrink-0" />
            <span>
              Keys unlock cloud logic passes only after per-project consent on
              the Logic review screen. Removing a key here takes effect
              immediately.
            </span>
          </p>
        </section>
      </div>
    </div>
  );
}
