// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockKeyStore } from '../bridge/keyStore';
import { LLM_PROVIDERS } from '../llm/providers';
import { DEFAULT_SETTINGS } from '../settings/settingsStore';
import { SettingsScreen } from './SettingsScreen';

describe('SettingsScreen', () => {
  it('saves and removes an API key through the key store', async () => {
    const keyStore = createMockKeyStore();
    render(
      <SettingsScreen
        settings={DEFAULT_SETTINGS}
        keyStore={keyStore}
        onSettingsChange={vi.fn()}
      />,
    );

    const cloudProviderCount = LLM_PROVIDERS.filter(
      (provider) => provider.kind === 'cloud',
    ).length;
    expect((await screen.findAllByText('Not set')).length).toBe(cloudProviderCount);

    const openAiInput = screen.getByLabelText('OpenAI API API key');
    fireEvent.change(openAiInput, {
      target: { value: 'sk-test-value' },
    });
    // Scope the Save key query to the OpenAI row rather than provider order.
    const openAiRow = openAiInput.closest('div')!.parentElement!;
    fireEvent.click(within(openAiRow).getByRole('button', { name: 'Save key' }));

    await waitFor(() =>
      expect(screen.getAllByText('Configured').length).toBeGreaterThan(0),
    );
    await expect(keyStore.hasApiKey('openai')).resolves.toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(async () =>
      expect(await keyStore.hasApiKey('openai')).toBe(false),
    );
  });

  it('reports settings changes for provider and telemetry', () => {
    const onSettingsChange = vi.fn();
    render(
      <SettingsScreen
        settings={DEFAULT_SETTINGS}
        keyStore={createMockKeyStore()}
        onSettingsChange={onSettingsChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Default provider'), {
      target: { value: 'anthropic' },
    });
    expect(onSettingsChange).toHaveBeenCalledWith({ defaultProviderId: 'anthropic' });

    fireEvent.click(screen.getByRole('switch', { name: 'Telemetry opt-in' }));
    expect(onSettingsChange).toHaveBeenCalledWith({ telemetryOptIn: true });
  });
});
