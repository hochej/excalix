import React from 'react';
import { Tab } from '../types';

export function TabsBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCreateTab,
  onCloseTab
}: {
  tabs: Tab[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
}): JSX.Element {
  return (
    <div className="tabs-row">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          className={`tab-pill ${tab.id === activeTabId ? 'is-active' : ''}`}
          onClick={() => onSelectTab(tab.id)}
        >
          <span>{tab.name}</span>
          {tabs.length > 1 ? (
            <span
              className="tab-pill__close"
              role="button"
              onClick={(event) => {
                event.stopPropagation();
                onCloseTab(tab.id);
              }}
            >
              ×
            </span>
          ) : null}
        </button>
      ))}
      <button className="tab-pill tab-pill--add" onClick={onCreateTab}>
        +
      </button>
    </div>
  );
}
