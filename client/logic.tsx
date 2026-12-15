import { useMemo, useState } from 'react';
import type { ChallengeStep, LogicBoard, LogicCheck, LogicGrid } from '../shared/challenge.ts';
import { CompletionNotice } from './puzzle-progress.tsx';
import './logic.css';

async function call(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed.');
  return data;
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A logic riddle: read the clues, fill one value per cell. The server judges; the answer never reaches the client. */
export function LogicRiddle({ board, summary, source, onComplete, onAnother }: {
  board: LogicBoard; summary: string; source?: 'bank'; onComplete: () => void; onAnother: () => void;
}) {
  const n = board.positions;
  const empty = () => board.categories.map(() => Array<number>(n).fill(-1));
  const [grid, setGrid] = useState<LogicGrid>(empty);
  const [struck, setStruck] = useState<Set<number>>(new Set());
  const [violated, setViolated] = useState<number[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [feedback, setFeedback] = useState('Read a clue, then pick a value for a cell. A clue you tap gets crossed off.');
  const [solved, setSolved] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [walkthrough, setWalkthrough] = useState<{ steps: ChallengeStep[]; grid: LogicGrid } | null>(null);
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
      const data = await call('/api/logic-guess', { boardId: board.id, grid }) as LogicCheck;
      setViolated(data.violated);
      if (data.matched) { setSolved(true); setFeedback('Every clue holds. Solved!'); onComplete(); }
      else if (data.violated.length) setFeedback(`${data.violated.length === 1 ? 'Clue' : 'Clues'} ${data.violated.join(', ')} ${data.violated.length === 1 ? 'is' : 'are'} broken by your grid.`);
      else setFeedback(filled < total ? 'No clue is broken yet. Keep filling the grid.' : 'No clue is broken, but something is still off. Look for a cell the clues force.');
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not check the riddle.'); }
    finally { setBusy(false); }
  }

  async function hint() {
    setBusy(true);
    try {
      const data = await call('/api/logic-hint', { boardId: board.id, grid });
      setHints(previous => [...previous, data.text]); setHintsUsed(data.used); setFeedback(data.text);
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load a hint.'); }
    finally { setBusy(false); }
  }

  async function reveal() {
    setBusy(true);
    try { setWalkthrough(await call('/api/logic-replay', { boardId: board.id })); }
    catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load the walkthrough.'); }
    finally { setBusy(false); }
  }

  return <section className="logic-board" aria-label="Logic riddle">
    <header className="logic-header">
      <p className="challenge-kicker">Logic riddle · {cap(board.difficulty)}{source === 'bank' ? ' · Workshop bank' : ''}</p>
      <h3>{board.title}</h3>
      <p className="logic-story">{board.story}</p>
    </header>
    <div className="logic-layout">
      <aside className="logic-clues" aria-label="Riddle clues">
        <h4>Clues</h4>
        <ol>{board.clues.map((clue, i) => <li key={i} className={`${struck.has(i) ? 'struck' : ''}${violated.includes(i + 1) ? ' broken' : ''}`}>
          <button type="button" aria-pressed={struck.has(i)} aria-label={`Clue ${i + 1}: ${clue}`} onClick={() => setStruck(previous => { const next = new Set(previous); if (next.has(i)) next.delete(i); else next.add(i); return next; })}>
            <span className="logic-clue-number" aria-hidden="true">{i + 1}</span><span>{clue}</span>
          </button>
        </li>)}</ol>
      </aside>
      <div className="logic-grid-wrap">
        <div className="logic-grid" role="group" aria-label="Solution grid" style={{ gridTemplateColumns: `minmax(4.5rem, 0.8fr) repeat(${n}, minmax(6rem, 1fr))` }}>
          <span className="logic-corner" aria-hidden="true" />
          {Array.from({ length: n }, (_, p) => <span key={p} className="logic-position">{axis} {p + 1}</span>)}
          {board.categories.map((category, c) => <div key={c} className="logic-row" role="presentation">
            <span className="logic-category">{category.name}</span>
            {Array.from({ length: n }, (_, p) => {
              const value = grid[c]![p]!;
              return <label key={p} className={`logic-cell${value >= 0 ? ' filled' : ''}`}>
                <span className="visually-hidden">{axis} {p + 1}, {category.name}</span>
                <select value={value} disabled={busy || solved} onChange={event => assign(c, p, Number(event.target.value))}>
                  <option value={-1}>Choose…</option>
                  {category.values.map((name, v) => <option key={v} value={v}>{name}</option>)}
                </select>
              </label>;
            })}
          </div>)}
        </div>
        <div className="logic-progress" aria-hidden="true"><span style={{ width: `${Math.round(100 * filled / total)}%` }} /></div>
        <p className="logic-count">{filled} of {total} cells filled</p>
        <div className="logic-actions">
          <button type="button" className="primary" disabled={busy || solved || filled === 0} onClick={check}>Check riddle</button>
          <button type="button" disabled={busy || solved || hintsUsed >= 3} onClick={hint}>{hintsUsed ? 'Next hint' : 'Get a hint'}</button>
          <button type="button" disabled={busy || solved || filled === 0} onClick={() => { setGrid(empty()); setViolated([]); setFeedback('Grid cleared.'); }}>Clear grid</button>
        </div>
        <p className="logic-feedback" role="status">{feedback}</p>
      </div>
    </div>
    {hints.length > 0 && <ol className="logic-hints" aria-label="Hints used">{hints.map((text, i) => <li key={i}><strong>Hint {i + 1}</strong> {text}</li>)}</ol>}
    {solved && !dismissed && <CompletionNotice detail="You cracked the riddle." actionLabel="Another puzzle" onAction={onAnother} onDismiss={() => setDismissed(true)} />}
    {(hintsUsed > 0 || solved) && !walkthrough && <div className="challenge-spoiler"><p>The walkthrough shows the full solution{summary ? ' and how the solver agent reasoned' : ''}.</p><button type="button" disabled={busy} onClick={reveal}>Reveal walkthrough · spoiler</button></div>}
    {walkthrough && <section className="logic-walkthrough" aria-label="Riddle walkthrough">
      <h4>Solution</h4>
      <div className="logic-solution">{Array.from({ length: n }, (_, p) => <div key={p}><strong>{axis} {p + 1}</strong>{board.categories.map((category, c) => <span key={c}>{category.values[walkthrough.grid[c]![p]!]}</span>)}</div>)}</div>
      {walkthrough.steps.length > 0 && <><h4>How the solver agent reasoned</h4><ol className="logic-steps">{walkthrough.steps.map((step, i) => <li key={i}><strong>{step.label}</strong><p>{step.observation}</p>{step.evidence && <p className="challenge-evidence">{step.evidence}</p>}</li>)}</ol></>}
    </section>}
  </section>;
}
