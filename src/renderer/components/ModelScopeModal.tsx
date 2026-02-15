import React, { useMemo, useState } from 'react';
import { ModelOption } from '../types';
import { Modal } from './Modal';

export function ModelScopeModal({
  allModels,
  scopedModelKeys,
  setScopedModelKeys,
  onClose
}: {
  allModels: ModelOption[];
  scopedModelKeys: string[];
  setScopedModelKeys: React.Dispatch<React.SetStateAction<string[]>>;
  onClose: () => void;
}): JSX.Element {
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<string | null>(null);

  const providers = useMemo(
    () => [...new Set(allModels.map((m) => m.provider))].sort(),
    [allModels]
  );

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return allModels.filter((model) => {
      if (providerFilter && model.provider !== providerFilter) return false;
      if (q && !model.name.toLowerCase().includes(q) && !model.provider.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allModels, search, providerFilter]);

  const scopedCount = scopedModelKeys.length;

  return (
    <Modal title="Model Scope" subtitle={`${scopedCount} model${scopedCount === 1 ? '' : 's'} selected`} width={560} onClose={onClose}>
      <div className="scope-toolbar">
        <input
          className="scope-search"
          type="text"
          placeholder="Search models…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
        {providers.length > 1 ? (
          <div className="scope-filters">
            <button
              className={`scope-filter ${providerFilter === null ? 'is-active' : ''}`}
              onClick={() => setProviderFilter(null)}
            >
              All
            </button>
            {providers.map((p) => (
              <button
                key={p}
                className={`scope-filter ${providerFilter === p ? 'is-active' : ''}`}
                onClick={() => setProviderFilter(providerFilter === p ? null : p)}
              >
                {p}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="model-list">
        {filtered.length === 0 ? (
          <div className="model-list__empty">No models match your search</div>
        ) : (
          filtered.map((model) => {
            const checked = scopedModelKeys.includes(model.key);
            return (
              <label key={model.key} className="model-row">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    setScopedModelKeys((previous) => {
                      if (event.target.checked) {
                        return [...new Set([...previous, model.key])];
                      }
                      return previous.filter((key) => key !== model.key);
                    });
                  }}
                />
                <span className="model-row__name">{model.name}</span>
                <span className="model-row__provider">{model.provider}</span>
              </label>
            );
          })
        )}
      </div>

      <div className="modal__footer">
        <button
          className="btn btn--ghost btn--sm"
          onClick={() => setScopedModelKeys(allModels.slice(0, 6).map((model) => model.key))}
        >
          Reset
        </button>
        <button className="btn btn--primary btn--sm" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
