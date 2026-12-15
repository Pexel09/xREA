// Sample project fixture for xREA desktop analysis tests.
// The credential below is FAKE and exists only so the secret scanner has
// something deterministic to find. Never reuse this pattern with real keys.

export const config = {
  apiKey: 'K9x2mP7qR4tY8wZ3vN6bH1jF5dS0aLcE2',
  internalApiUrl: 'https://internal-api.example.local/v1',
};

export function getApiKey(): string {
  return config.apiKey;
}
