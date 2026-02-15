import React from 'react';

export function Modal({
  title,
  subtitle,
  width,
  onClose,
  children
}: {
  title: string;
  subtitle?: string;
  width: number;
  onClose: () => void;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal" style={{ width }} onClick={(event) => event.stopPropagation()}>
        <header className="modal__header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button className="modal__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
