import { useMemo, useState } from 'react';
import type { ChallengeStep, LiarsBoard, LiarsCheck, LiarsStates } from '../shared/challenge.ts';
import { CompletionNotice } from './puzzle-progress.tsx';
import './liars.css';

async function call(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed.');
  return data;
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A truth-teller / liar riddle: decide what each person is. The server judges; the answer never reaches the client. */
export function LiarsRiddle({ board, summary, source, onComplete, onAnother }: {
  board: LiarsBoard; summary: string; source?: 'bank'; onComplete: () => void; onAnother: () => void;
}) {
  const empty = (): LiarsStates => board.people.map(() => -1);
  const [states, setStates] = useState<LiarsStates>(empty);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [feedback, setFeedback] = useState('Read each statement, then pick what each person is.');
  const [solved, setSolved] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [walkthrough, setWalkthrough] = useState<{ steps: ChallengeStep[]; states: LiarsStates } | null>(null);
  const picked = useMemo(() => states.filter(value => value >= 0).length, [states]);

  function pick(index: number, value: number) {
    if (busy || solved) return;
    setStates(previous => previous.map((current, i) => i === index ? value : current));
    setConflicts([]);
  }

  async function check() {
    if (busy || solved) return;
    setBusy(true);
    try {
      const data = await call('/api/liars-guess', { boardId: board.id, states }) as LiarsCheck;
      setConflicts(data.contradicted);
      if (data.matched) { setSolved(true); setFeedback('Every statement holds. Solved!'); onComplete(); }
      else if (data.contradicted.length) setFeedback(data.contradicted.length === 1 ? `${data.contradicted[0]}'s statement conflicts with your picks.` : `${data.contradicted.map(name => `${name}'s`).join(', ')} statements conflict with your picks.`);
      else setFeedback(picked < board.people.length ? 'Nothing conflicts yet. Keep deciding.' : 'Nothing conflicts, but something is still off. Look for a person the statements force.');
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not check the riddle.'); }
    finally { setBusy(false); }
  }

  async function hint() {
    setBusy(true);
    try {
      const data = await call('/api/liars-hint', { boardId: board.id, states });
      setHints(previous => [...previous, data.text]); setHintsUsed(data.used); setFeedback(data.text);
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load a hint.'); }
    finally { setBusy(false); }
  }

  async function reveal() {
    setBusy(true);
    try { setWalkthrough(await call('/api/liars-replay', { boardId: board.id })); }
    catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load the walkthrough.'); }
    finally { setBusy(false); }
  }

  return <section className="liars-board" aria-label="Truth and lies riddle">
    <header className="liars-header">
      <p className="challenge-kicker">Truth and lies · {cap(board.difficulty)}{source === 'bank' ? ' · Workshop bank' : ''}</p>
      <h3>{board.title}</h3>
      <p className="liars-story">{board.story}</p>
      <p className="liars-rule">Every {board.truthLabel} always tells the truth. Every {board.lieLabel} always lies.</p>
    </header>
    <div className="liars-layout">
      <aside className="liars-statements" aria-label="Statements">
        <h4>Statements</h4>
        <ol>{board.statements.map((statement, i) => <li key={i} className={conflicts.includes(statement.speaker) ? 'broken' : ''}>
          <span className="liars-number" aria-hidden="true">{i + 1}</span>
          <span><strong>{statement.speaker}:</strong> “{statement.text}”</span>
        </li>)}</ol>
      </aside>
      <div className="liars-panel">
        <div className="liars-people" role="group" aria-label="Who is who">
          {board.people.map((name, i) => <label key={name} className={`liars-person${states[i]! >= 0 ? ' filled' : ''}`}>
            <span className="liars-name">{name}</span>
            <select aria-label={`${name}, type`} value={states[i]} disabled={busy || solved} onChange={event => pick(i, Number(event.target.value))}>
              <option value={-1}>Undecided</option>
              <option value={1}>{board.truthLabel}</option>
              <option value={0}>{board.lieLabel}</option>
            </select>
          </label>)}
        </div>
        <p className="liars-count">{picked} of {board.people.length} people decided</p>
        <div className="liars-actions">
          <button type="button" className="primary" disabled={busy || solved || picked === 0} onClick={check}>Check riddle</button>
          <button type="button" disabled={busy || solved || hintsUsed >= 3} onClick={hint}>{hintsUsed ? 'Next hint' : 'Get a hint'}</button>
          <button type="button" disabled={busy || solved || picked === 0} onClick={() => { setStates(empty()); setConflicts([]); setFeedback('Picks cleared.'); }}>Clear</button>
        </div>
        <p className="liars-feedback" role="status">{feedback}</p>
      </div>
    </div>
    {hints.length > 0 && <ol className="liars-hints" aria-label="Hints used">{hints.map((text, i) => <li key={i}><strong>Hint {i + 1}</strong> {text}</li>)}</ol>}
    {solved && !dismissed && <CompletionNotice detail="You cracked the riddle." actionLabel="Another puzzle" onAction={onAnother} onDismiss={() => setDismissed(true)} />}
    {(hintsUsed > 0 || solved) && !walkthrough && <div className="challenge-spoiler"><p>The walkthrough shows the full solution{summary ? ' and how the solver agent reasoned' : ''}.</p><button type="button" disabled={busy} onClick={reveal}>Reveal walkthrough · spoiler</button></div>}
    {walkthrough && <section className="liars-walkthrough" aria-label="Riddle walkthrough">
      <h4>Solution</h4>
      <div className="liars-solution">{board.people.map((name, i) => <div key={name}><strong>{name}</strong><span>{walkthrough.states[i] === 1 ? board.truthLabel : board.lieLabel}</span></div>)}</div>
      {walkthrough.steps.length > 0 && <><h4>How the solver agent reasoned</h4><ol className="liars-steps">{walkthrough.steps.map((step, i) => <li key={i}><strong>{step.label}</strong><p>{step.observation}</p>{step.evidence && <p className="challenge-evidence">{step.evidence}</p>}</li>)}</ol></>}
    </section>}
  </section>;
}
