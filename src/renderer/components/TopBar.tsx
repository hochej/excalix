import React from 'react';
import { CanvasState, ModelOption } from '../types';

export function TopBar({
  canvas,
  currentModelKey,
  visibleModels,
  onModelChange,
  onOpenScope,
  onOpenAuth
}: {
  canvas: CanvasState | null;
  currentModelKey: string;
  visibleModels: ModelOption[];
  onModelChange: (value: string) => void;
  onOpenScope: () => void;
  onOpenAuth: () => void;
}): JSX.Element {
  const status = canvas?.status || 'starting';

  return (
    <header className="topbar">
      <div className="brand no-drag">
        <div className="brand__mark">
          <span className="brand__mark-inner">Ex</span>
        </div>
        <span className="brand__text">Excalix</span>
      </div>

      <div className="topbar__sep" />

      <span className={`status-dot status-dot--${status} no-drag`}>{status}</span>

      <div className="topbar__spacer" />

      <div className="model-picker no-drag">
        <span className="model-picker__label">Model</span>
        <select value={currentModelKey} onChange={(event) => onModelChange(event.target.value)}>
          {visibleModels.length === 0 ? <option value="">No models available</option> : null}
          {visibleModels.map((model) => (
            <option key={model.key} value={model.key}>
              {model.name} · {model.provider}
            </option>
          ))}
        </select>
      </div>

      <button className="topbar-btn no-drag" onClick={onOpenScope}>
        Models
      </button>
      <button className="topbar-btn no-drag" onClick={onOpenAuth}>
        Auth
      </button>
    </header>
  );
}
