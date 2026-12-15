import { useCallback, useEffect, useState } from 'react';
import {
  defaultConsentStorage,
  loadConsent,
  revokeConsent,
  saveConsent,
} from '../llm/consent';
import type { ConsentRecord, ConsentStorage } from '../llm/consent';
import type { LlmProviderId } from '../llm/providers';

export interface UseLlmConsent {
  record: ConsentRecord | null;
  save: (providerId: LlmProviderId, modelId: string) => ConsentRecord;
  revoke: () => void;
}

/** Per-project LLM consent state, persisted in local storage. */
export function useLlmConsent(
  projectKey: string,
  storageOverride?: ConsentStorage,
): UseLlmConsent {
  const [storage] = useState<ConsentStorage>(
    () => storageOverride ?? defaultConsentStorage(),
  );
  const [record, setRecord] = useState<ConsentRecord | null>(() =>
    loadConsent(storage, projectKey),
  );

  useEffect(() => {
    setRecord(loadConsent(storage, projectKey));
  }, [storage, projectKey]);

  const save = useCallback(
    (providerId: LlmProviderId, modelId: string): ConsentRecord => {
      const saved = saveConsent(storage, { projectKey, providerId, modelId });
      setRecord(saved);
      return saved;
    },
    [storage, projectKey],
  );

  const revoke = useCallback(() => {
    revokeConsent(storage, projectKey);
    setRecord(null);
  }, [storage, projectKey]);

  return { record, save, revoke };
}
