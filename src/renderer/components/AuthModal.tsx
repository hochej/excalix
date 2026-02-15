import React from 'react';
import { Modal } from './Modal';

export function AuthModal({
  authProviders,
  provider,
  apiKey,
  setProvider,
  setApiKey,
  onImportPiAuth,
  onSaveKey,
  onClose
}: {
  authProviders: string[];
  provider: string;
  apiKey: string;
  setProvider: React.Dispatch<React.SetStateAction<string>>;
  setApiKey: React.Dispatch<React.SetStateAction<string>>;
  onImportPiAuth: () => Promise<void>;
  onSaveKey: () => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  return (
    <Modal
      title="Authentication"
      subtitle={`Configured: ${authProviders.length > 0 ? authProviders.join(', ') : 'none'}`}
      width={440}
      onClose={onClose}
    >
      <div className="auth-panel">
        <div className="auth-panel__import-row">
          <p>Import credentials from ~/.pi</p>
          <button className="btn btn--sm" onClick={() => void onImportPiAuth()}>
            Import
          </button>
        </div>

        <label htmlFor="provider-input">Provider</label>
        <input id="provider-input" value={provider} onChange={(event) => setProvider(event.target.value)} />

        <label htmlFor="api-key-input">API key</label>
        <input
          id="api-key-input"
          type="password"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder="sk-…"
        />
      </div>

      <div className="modal__footer">
        <button className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary btn--sm" onClick={() => void onSaveKey()}>
          Save key
        </button>
      </div>
    </Modal>
  );
}
