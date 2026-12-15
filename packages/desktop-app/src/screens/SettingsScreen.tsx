import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { PrimaryButton } from '../components/PrimaryButton';
import type { KeyStoreTransport } from '../bridge/keyStore';
import { LLM_PROVIDERS, getProvider } from '../llm/providers';
import type { LlmProviderId } from '../llm/providers';
import { DEFAULT_SETTINGS } from '../settings/settingsStore';
import type { DesktopSettings } from '../settings/settingsStore';

export interface SettingsScreenProps {
  settings: DesktopSettings;
  keyStore: KeyStoreTransport;
  onSettingsChange: (patch: Partial<DesktopSettings>) => void;
  /** Active project name shown in the stitch subtitle and danger zone. */
  projectName?: string;
  /** Purge cached scan snapshots/history. Falls back to local storage keys. */
  onPurgeScanCache?: () => void;
  /** Replay the first-run onboarding tour. */
  onReplayTour?: () => void;
}

function SettingsSwitch({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className="p-gutter-sm bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-gutter-md cursor-pointer text-left w-full hover:border-oxblood transition-colors duration-state-change"
    >
      <span className="flex flex-col gap-gutter-xs">
        <span className="font-body text-body-md text-light-on-surface">{label}</span>
        <span className="font-mono text-mono-sm text-light-on-surface-variant">
          {description}
        </span>
      </span>
      <span
        className={`w-5 h-5 rounded-sm border flex items-center justify-center shrink-0 ${
          checked
            ? 'bg-oxblood border-oxblood text-light-on-primary'
            : 'bg-light-surface-container-lowest border-light-outline text-transparent'
        }`}
      >
        <Icon name="check" className="text-body-md" />
      </span>
    </button>
  );
}

function regenerateSeed(): string {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  }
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
 * Settings: stitch Settings layout (header with Restore Defaults / Save
 * Configuration, Watchtower & Seal Engine, CI/CD & GitHub Integration,
 * Danger Zone) wired to real settings plus LLM defaults, protection presets,
 * API keys (Windows Credential Manager on desktop, session-only memory in
 * browser preview — never plaintext config), and the telemetry opt-in.
 */
export function SettingsScreen({
  settings,
  keyStore,
  onSettingsChange,
  projectName = 'sample-web-app',
  onPurgeScanCache,
  onReplayTour,
}: SettingsScreenProps) {
  const [cachePurged, setCachePurged] = useState(false);
  const [saveConfirmed, setSaveConfirmed] = useState(false);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  // null = unknown (not checked yet, or the check failed).
  const [keyStatus, setKeyStatus] = useState<Record<string, boolean | null>>({});
  const [keyError, setKeyError] = useState<string | null>(null);

  useEffect(() => {
    if (!saveConfirmed) return;
    const timeout = window.setTimeout(() => setSaveConfirmed(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [saveConfirmed]);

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

  const purgeScanCache = () => {
    if (onPurgeScanCache !== undefined) {
      onPurgeScanCache();
    } else {
      try {
        window.localStorage.removeItem('xrea.run-history.v1');
      } catch {
        // Storage unavailable in this preview; the note below still applies
        // to the in-session history handled by the parent when wired.
      }
    }
    setCachePurged(true);
  };

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface uppercase">
            Settings
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Engine preferences, Watchtower hooks, and CI gates for{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          {onReplayTour !== undefined && (
            <button
              type="button"
              onClick={onReplayTour}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
            >
              <Icon name="explore" className="text-title-md" />
              <span className="font-label text-label-md uppercase">Replay Tour</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onSettingsChange({ ...DEFAULT_SETTINGS })}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-sm border border-light-outline bg-light-surface-container-lowest/90 text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
          >
            <Icon name="restartAlt" className="text-title-md" />
            <span className="font-label text-label-md uppercase">Restore Defaults</span>
          </button>

          <PrimaryButton
            onClick={() => {
              onSettingsChange({});
              setSaveConfirmed(true);
            }}
          >
            <Icon name="save" className="text-title-md" />
            {saveConfirmed ? 'Configuration Saved' : 'Save Configuration'}
          </PrimaryButton>
        </div>
      </div>

      <section
        aria-label="Watchtower and seal engine"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          Watchtower &amp; Seal Engine
        </span>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Saved preferences only in this build: these values are stored but not
          yet wired to the protection build, a Git hook, or the runtime, so
          changing them does not change build output or behaviour.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="settings-output-dir"
              className="font-mono text-label-sm uppercase text-light-on-surface-variant"
            >
              Sealed Output Directory
            </label>
            <input
              id="settings-output-dir"
              type="text"
              value={settings.sealedOutputDirectory}
              onChange={(event) =>
                onSettingsChange({ sealedOutputDirectory: event.target.value })
              }
              placeholder="./dist-sealed"
              className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="settings-build-seed"
              className="font-mono text-label-sm uppercase text-light-on-surface-variant"
            >
              Deterministic Build Seed
            </label>
            <div className="flex items-center gap-gutter-xs">
              <input
                id="settings-build-seed"
                type="text"
                value={settings.buildSeed}
                onChange={(event) =>
                  onSettingsChange({ buildSeed: event.target.value })
                }
                placeholder="Leave empty for a per-build seed"
                className="flex-1 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-oxblood focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
              />
              <button
                type="button"
                onClick={() => onSettingsChange({ buildSeed: regenerateSeed() })}
                className="px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest font-mono text-label-sm uppercase text-light-on-surface hover:border-oxblood transition-colors duration-state-change"
              >
                Regenerate
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
          <SettingsSwitch
            label="Pre-build Watchtower Git Hook"
            description="Run xrea scan automatically before git push"
            checked={settings.preBuildWatchtowerHook}
            onToggle={() =>
              onSettingsChange({
                preBuildWatchtowerHook: !settings.preBuildWatchtowerHook,
              })
            }
          />
          <SettingsSwitch
            label="Strict Tamper Halt"
            description="Abort runtime execution if sealed AST checksum mismatches"
            checked={settings.strictTamperHalt}
            onToggle={() =>
              onSettingsChange({ strictTamperHalt: !settings.strictTamperHalt })
            }
          />
        </div>
      </section>

      <section
        aria-label="CI and GitHub integration"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          CI/CD &amp; GitHub Integration
        </span>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Saved preferences only in this build: the threshold does not fail any
          pipeline and SARIF is not uploaded anywhere, so these controls do not
          currently affect CI behaviour.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md items-end">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="settings-ci-threshold"
              className="font-mono text-label-sm uppercase text-light-on-surface-variant"
            >
              Fail Pipeline Threshold
            </label>
            <select
              id="settings-ci-threshold"
              value={settings.ciFailThreshold}
              onChange={(event) =>
                onSettingsChange({
                  ciFailThreshold: Number(event.target.value) as DesktopSettings['ciFailThreshold'],
                })
              }
              className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
            >
              <option value={25}>Exposure Score ≥ 25 (Strict)</option>
              <option value={40}>Exposure Score ≥ 40 (Balanced)</option>
              <option value={70}>Exposure Score ≥ 70 (Advisory)</option>
            </select>
          </div>

          <SettingsSwitch
            label="Upload SARIF 2.1 to GitHub Security"
            description="Publish SARIF 2.1 results to GitHub code scanning"
            checked={settings.uploadSarifToGithub}
            onToggle={() =>
              onSettingsChange({
                uploadSarifToGithub: !settings.uploadSarifToGithub,
              })
            }
          />
        </div>
      </section>

      <section
        aria-label="LLM defaults"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          LLM defaults
        </span>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="settings-provider"
              className="font-mono text-label-sm uppercase text-light-on-surface-variant"
            >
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
              className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
            >
              {LLM_PROVIDERS.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="settings-model"
              className="font-mono text-label-sm uppercase text-light-on-surface-variant"
            >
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
              className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
            />
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Used as the starting point on the Logic review screen. Per-project
              consent still applies there before anything is sent.
            </p>
          </div>
        </div>
      </section>

      <section
        aria-label="Protection defaults"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          Protection defaults
        </span>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Preset for new targets the Protect screen proposes.
        </p>
        <div
          role="radiogroup"
          aria-label="Protection preset"
          className="flex flex-col gap-gutter-sm"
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
                className={`p-gutter-sm bg-light-surface-container-lowest border text-left flex flex-col gap-gutter-xs transition-colors duration-state-change ${
                  selected
                    ? 'bg-light-surface-container-highest border-oxblood'
                    : 'border-light-outline-variant hover:border-oxblood'
                }`}
              >
                <span
                  className={`font-headline text-label-md uppercase ${
                    selected ? 'text-oxblood' : 'text-light-on-surface'
                  }`}
                >
                  {preset.label}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  {preset.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        aria-label="API keys"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          API keys
        </span>
        <p className="font-body text-body-md text-light-on-surface-variant">
          {keyStore.dataSource === 'bridge'
            ? 'Stored in Windows Credential Manager. Keys never appear in config files or reports.'
            : 'Browser preview: keys are stored in this browser local storage and survive reloads, not the OS keychain. The packaged desktop app stores them in Windows Credential Manager.'}
        </p>

        {keyError !== null && (
          <p
            role="alert"
            className="p-gutter-sm bg-light-error-container border border-light-error font-body text-body-sm text-light-on-error-container"
          >
            {keyError}
          </p>
        )}

        <div className="flex flex-col">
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
              <div
                key={provider.id}
                className="flex flex-col gap-gutter-sm py-gutter-sm border-b border-light-outline-variant last:border-b-0"
              >
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-headline text-title-md text-light-on-surface">
                    {provider.name}
                  </span>
                  <span
                    className={`font-mono text-label-sm uppercase px-gutter-sm py-gutter-xs rounded-sm border ${
                      configured
                        ? 'bg-light-secondary-container text-light-on-secondary-container border-light-secondary'
                        : 'bg-light-surface-container-highest text-light-on-surface-variant border-light-outline'
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
                <label htmlFor={inputId} className="sr-only">
                  {provider.name} API key
                </label>
                <div className="flex items-center gap-gutter-sm">
                  <div className="flex-1">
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
                      className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-mono text-mono-sm text-light-on-surface focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void saveKey(provider.id)}
                    className="px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest font-mono text-label-sm uppercase text-light-on-surface hover:border-oxblood transition-colors duration-state-change shrink-0"
                  >
                    Save key
                  </button>
                  {configured && (
                    <button
                      type="button"
                      onClick={() => void removeKey(provider.id)}
                      className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest text-light-on-surface hover:border-oxblood transition-colors duration-state-change font-mono text-label-sm uppercase"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <p className="flex items-start gap-gutter-sm font-body text-body-sm text-light-on-surface-variant">
          <Icon name="lock" size={14} className="shrink-0" />
          <span>
            Keys unlock cloud logic passes only after per-project consent on
            the Logic review screen. Removing a key here takes effect
            immediately.
          </span>
        </p>
      </section>

      <section
        aria-label="Telemetry"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-outline flex flex-col gap-gutter-md"
      >
        <span className="font-headline text-title-md text-light-on-surface uppercase border-b border-light-outline-variant pb-gutter-xs">
          Telemetry
        </span>
        <div className="flex items-center justify-between gap-gutter-md">
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Off by default. This build collects no telemetry; the toggle
            is reserved for a future opt-in service and sends nothing.
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={settings.telemetryOptIn}
            aria-label="Telemetry opt-in"
            onClick={() =>
              onSettingsChange({ telemetryOptIn: !settings.telemetryOptIn })
            }
            className="p-gutter-sm bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-center shrink-0 cursor-pointer hover:border-oxblood transition-colors duration-state-change"
          >
            <span
              className={`w-5 h-5 rounded-sm border flex items-center justify-center shrink-0 ${
                settings.telemetryOptIn
                  ? 'bg-oxblood border-oxblood text-light-on-primary'
                  : 'bg-light-surface-container-lowest border-light-outline text-transparent'
              }`}
            >
              <Icon name="check" className="text-body-md" />
            </span>
          </button>
        </div>
      </section>

      <section
        aria-label="Danger zone"
        className="p-gutter-md bg-light-surface-container-low/95 border border-light-error flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
      >
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-headline text-title-md text-light-error uppercase">
            Danger Zone
          </span>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Purge cached AST snapshots and local run history for{' '}
            <span className="font-mono text-light-on-surface">{projectName}</span>.
            Projects, settings, and API keys are not touched.
          </p>
          {cachePurged && (
            <span
              role="status"
              className="font-mono text-mono-sm text-light-secondary"
            >
              Scan cache purged.
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={purgeScanCache}
            className="px-gutter-md py-gutter-xs rounded-sm border border-light-error bg-light-error-container text-light-on-error-container font-label text-label-sm uppercase hover:bg-oxblood hover:text-light-on-primary transition-colors duration-state-change"
          >
            Purge Scan Cache
          </button>
        </div>
      </section>
    </>
  );
}
