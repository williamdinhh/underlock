import { useMemo, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import type { ChallengeStep, LogicBoard, LogicCheck, LogicGrid } from '../shared/challenge.ts';
import type { Walkthrough } from '../shared/walkthrough.ts';
import { CompletionNotice } from './puzzle-progress.tsx';
import { Actions, HowToButton, StoryButton, ValuePicker, mentionedIn } from './riddle-ui.tsx';
import { SolutionWalkthrough } from './solution-walkthrough.tsx';
import { recordTally } from './play-tally.ts';
import './logic.css';

async function call(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(typeof data.error === 'string' ? data.error : 'Request failed.'), { status: response.status });
  return data;
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A logic riddle: read the clues, fill one value per cell. The server judges; the answer never reaches the client. */
export function LogicRiddle({ board, summary, origin, live = false, onComplete, onAnother }: {
  board: LogicBoard; summary: string; origin?: string; live?: boolean; onComplete: () => void; onAnother: () => void;
}) {
  const n = board.positions;
  const empty = () => board.categories.map(() => Array<number>(n).fill(-1));
  const [grid, setGrid] = useState<LogicGrid>(empty);
  const [spot, setSpot] = useState<number | null>(null);
  const [violated, setViolated] = useState<number[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [solved, setSolved] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checksLeft, setChecksLeft] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [walkthrough, setWalkthrough] = useState<{ steps: ChallengeStep[]; grid: LogicGrid; walkthrough?: Walkthrough } | null>(null);
  const filled = useMemo(() => grid.reduce((sum, row) => sum + row.filter(value => value >= 0).length, 0), [grid]);
  const total = board.categories.length * n;
  const axis = cap(board.axis);

  function assign(category: number, position: number, value: number) {
    if (busy || solved) return;
    setGrid(previous => previous.map((row, c) => {
      if (c !== category) return row;
      const next = [...row];
      if (value >= 0) { const other = next.indexOf(value); if (other >= 0) next[other] = -1; }
      next[position] = value;
      return next;
    }));
    setViolated([]);
  }

  async function check() {
    if (busy || solved) return;
    setBusy(true);
    try {
      const data = await call('/api/logic-guess', { boardId: board.id, grid }) as Partial<LogicCheck> & { matched: boolean; checksLeft?: number; brokenCount?: number };
      if (typeof data.checksLeft === 'number') setChecksLeft(data.checksLeft);
      setViolated(data.violated ?? []);
      if (data.matched) { setSolved(true); setFeedback('Every clue holds. Solved!'); onComplete(); }
      else if (!data.violated && typeof data.brokenCount === 'number' && data.brokenCount > 0) setFeedback(`${data.brokenCount} ${data.brokenCount === 1 ? 'clue is' : 'clues are'} broken.`);
      else if (!data.violated && typeof data.brokenCount !== 'number') setFeedback('Not solved yet.');
      else if (data.violated?.length) setFeedback(`${data.violated!.length === 1 ? 'Clue' : 'Clues'} ${data.violated.join(', ')} ${data.violated.length === 1 ? 'is' : 'are'} broken by your grid.`);
      else setFeedback(filled < total ? 'No clue is broken yet. Keep filling the grid.' : 'No clue is broken, but something is still off. Look for a cell the clues force.');
    } catch (error) {
      if ((error as { status?: number }).status === 429) { setLocked(true); setChecksLeft(0); }
      setFeedback(error instanceof Error ? error.message : 'Could not check the riddle.');
    }
    finally { setBusy(false); }
  }

  async function hint() {
    setBusy(true);
    try {
      const data = await call('/api/logic-hint', { boardId: board.id, grid });
      setHints(previous => [...previous, data.text]); setHintsUsed(data.used); setFeedback(''); recordTally('logic','hints');
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load a hint.'); }
    finally { setBusy(false); }
  }

  async function reveal() {
    setBusy(true);
    try { setWalkthrough(await call('/api/logic-replay', { boardId: board.id })); recordTally('logic','walkthrough'); }
    catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load the walkthrough.'); }
    finally { setBusy(false); }
  }

  const spotNames = useMemo(() => spot === null ? null : board.categories.map(category => new Set(mentionedIn(board.clues[spot]!, category.values))), [spot, board]);
  const moveClue = (event: KeyboardEvent<HTMLOListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return <section className="logic-board" aria-label="Logic riddle">
    <header className="riddle-head">
      <h3>{board.title}</h3><span>{cap(board.difficulty)}{origin ? ` · ${origin}` : ''}</span>
      <HowToButton type="logic" live={live} extra={board.howToPlay} />
      <StoryButton story={board.story} />
    </header>
    <div className="logic-layout">
      <aside className="logic-clues" aria-label="Riddle clues">
        <ol onKeyDown={moveClue}>{board.clues.map((clue, i) => <li key={i} className={`${spot === i ? 'spot' : ''}${violated.includes(i + 1) ? ' broken' : ''}`}>
          <button type="button" aria-pressed={spot === i} aria-label={`Clue ${i + 1}: ${clue}`}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setSpot(i); }}
            onClick={() => setSpot(spot === i ? null : i)}>
            <span className="logic-clue-number" aria-hidden="true">{i + 1}</span><span>{clue}</span>
          </button>
        </li>)}</ol>
      </aside>
      <div className="logic-play">
        <div className="logic-grid" role="group" aria-label="Solution grid" style={{ '--n': n } as CSSProperties}>
          <span className="logic-corner" aria-hidden="true" />
          {Array.from({ length: n }, (_, p) => <span key={p} className="logic-position">{axis} {p + 1}</span>)}
          {board.categories.map((category, c) => {
            const dim = spotNames !== null && spotNames[c]!.size === 0;
            return <div key={c} className={`logic-row${dim ? ' dim' : ''}`} role="presentation">
              <span className="logic-category">{category.name}</span>
              {Array.from({ length: n }, (_, p) => {
                const value = grid[c]![p]!;
                const used = new Set(grid[c]!.filter((v, q) => v >= 0 && q !== p));
                const hit = value >= 0 && spotNames !== null && spotNames[c]!.has(value);
                return <ValuePicker key={p} className={`${value >= 0 ? 'filled' : ''}${hit ? ' hit' : ''}`} label={`${axis} ${p + 1}, ${category.name}`}
                  value={value >= 0 ? category.values[value]! : null} disabled={busy || solved}
                  options={category.values.map((name, id) => ({ id, label: name })).filter(option => !used.has(option.id))}
                  onPick={id => assign(c, p, id)} />;
              })}
            </div>;
          })}
        </div>
        <Actions message={feedback} quota={checksLeft}>
          <button type="button" className="primary" disabled={busy || solved || locked || filled === 0} onClick={check}>Check riddle</button>
          <button type="button" disabled={busy || solved || hintsUsed >= 3} onClick={hint}>{hintsUsed ? 'Next hint' : 'Get a hint'}</button>
          <button type="button" disabled={busy || solved || filled === 0} onClick={() => { setGrid(empty()); setViolated([]); setFeedback('Grid cleared.'); }}>Clear grid</button>
          {(hintsUsed > 0 || solved || locked) && !walkthrough && <button type="button" disabled={busy} onClick={reveal}>Reveal walkthrough · spoiler</button>}
        </Actions>
        {hints.length > 0 && <ol className="logic-hints" aria-label="Hints used" aria-live="polite">{hints.map((text, i) => <li key={i}>{text}</li>)}</ol>}
      </div>
    </div>
    {solved && !dismissed && <CompletionNotice detail="You cracked the riddle." actionLabel="Another puzzle" onAction={onAnother} onDismiss={() => setDismissed(true)} />}
    {walkthrough && <section className="logic-walkthrough" aria-label="Riddle walkthrough">
      {walkthrough.walkthrough
        ? <SolutionWalkthrough walkthrough={walkthrough.walkthrough} clues={board.clues} board={{ kind: 'logic', categories: board.categories, axis: board.axis }} boardId={board.id} tutorAvailable={live} />
        : <>
      <h4>Solution</h4>
      <div className="logic-solution">{Array.from({ length: n }, (_, p) => <div key={p}><strong>{axis} {p + 1}</strong>{board.categories.map((category, c) => <span key={c}>{category.values[walkthrough.grid[c]![p]!]}</span>)}</div>)}</div>
      {walkthrough.steps.length > 0 && <><h4>How the solver agent reasoned</h4><ol className="logic-steps">{walkthrough.steps.map((step, i) => <li key={i}><strong>{step.label}</strong><p>{step.observation}</p>{step.evidence && <p className="challenge-evidence">{step.evidence}</p>}</li>)}</ol></>}
      </>}
    </section>}
  </section>;
}
