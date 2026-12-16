import { useEffect, useRef } from 'react';
import { CompletionMark } from './play-dialog.tsx';
import { Icon } from './icons.tsx';
import { puzzleInfo } from './puzzle-types.ts';
import './puzzle-progress.css';

export type PuzzleType = 'machine' | 'assembly' | 'code' | 'linked' | 'escape' | 'trial' | 'movement' | 'sudoku' | 'teaser' | 'logic' | 'liars';

export function CompletionNotice({ title = 'Puzzle complete!', detail, actionLabel, onAction, onDismiss, disabled = false }: {
  title?: string;
  detail: string;
  actionLabel: string;
  onAction: () => void;
  onDismiss?: () => void;
  disabled?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="inline-completion puzzle-completion" aria-label={title}>
    <CompletionMark />
    <div className="puzzle-completion-copy">
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      <p>{detail}</p>
    </div>
    <div className="puzzle-completion-actions">
      <button type="button" className="primary" onClick={onAction} disabled={disabled}>{actionLabel}<Icon name="arrow" /></button>
      {onDismiss && <button type="button" className="quiet" aria-label="Dismiss completion" onClick={onDismiss}>Keep exploring</button>}
    </div>
  </section>;
}

const mapOrder = ['logic','liars','machine','assembly','code','linked','escape','trial','movement','sudoku','teaser'] as const;
const puzzleTypes: { id: PuzzleType; label: string; description: string }[] = mapOrder.map(id => ({
  id, label: puzzleInfo[id].name, description: puzzleInfo[id].does,
}));

export function isPuzzleType(value: unknown): value is PuzzleType {
  return puzzleTypes.some(type=>type.id === value);
}

export function PuzzleMap({ completed }: { completed: ReadonlySet<PuzzleType> }) {
  return <div className="puzzle-map">
    <p>{completed.size} of {puzzleTypes.length} puzzle types completed in this tab.</p>
    <ul>
      {puzzleTypes.map(({ id, label, description }) => <li key={id} className={completed.has(id) ? 'is-complete' : ''}>
        <span className="puzzle-map-icon" aria-hidden="true">{completed.has(id) ? <Icon name="check" /> : <Icon name="spark" />}</span>
        <div><strong>{label}</strong><p>{description}</p></div>
        <span className="puzzle-map-status">{completed.has(id) ? 'Completed' : 'Not yet completed'}</span>
      </li>)}
    </ul>
  </div>;
}
