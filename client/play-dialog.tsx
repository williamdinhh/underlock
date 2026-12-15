import { useEffect, useId, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Icon } from './icons.tsx';

const burst = Array.from({length:14},(_,index) => {
  const angle = index * Math.PI * 2 / 14;
  const radius = 39 + (index % 3) * 8;
  return { '--burst-x': `${Math.round(Math.cos(angle)*radius)}px`,
    '--burst-y': `${Math.round(Math.sin(angle)*radius)}px`, '--burst-delay': `${index % 4 * 14}ms` } as CSSProperties;
});

export function CompletionMark() {
  return <span className="completion-mark" aria-hidden="true">
    {burst.map((position,index) => <i key={index} className="completion-particle" style={position}/>)}
    <Icon name="check" className="completion-check"/>
  </span>;
}

export function PlayDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    closeButton.current?.focus();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && !opener.matches(':disabled')) opener.focus();
    };
  }, []);
  return <dialog ref={dialog} className="play-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-inner">
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button ref={closeButton} type="button" className="quiet icon-only" aria-label="Close panel" onClick={onClose}><Icon name="close"/></button>
      </div>
      {children}
    </div>
  </dialog>;
}
