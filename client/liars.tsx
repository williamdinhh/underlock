import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ChallengeStep, LiarsBoard, LiarsCheck, LiarsStates } from '../shared/challenge.ts';
import type { Walkthrough } from '../shared/walkthrough.ts';
import { CompletionNotice } from './puzzle-progress.tsx';
import { Actions, HowToButton, StoryButton, mentionedIn } from './riddle-ui.tsx';
import { SolutionWalkthrough } from './solution-walkthrough.tsx';
import { recordTally } from './play-tally.ts';
import './liars.css';

async function call(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(typeof data.error === 'string' ? data.error : 'Request failed.'), { status: response.status });
  return data;
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A truth-teller / liar riddle: decide what each person is. The server judges; the answer never reaches the client. */
export function LiarsRiddle({ board, summary, origin, live = false, onComplete, onAnother }: {
  board: LiarsBoard; summary: string; origin?: string; live?: boolean; onComplete: () => void; onAnother: () => void;
}) {
  const empty = (): LiarsStates => board.people.map(() => -1);
  const [states, setStates] = useState<LiarsStates>(empty);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [solved, setSolved] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checksLeft, setChecksLeft] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [walkthrough, setWalkthrough] = useState<{ steps: ChallengeStep[]; states: LiarsStates; walkthrough?: Walkthrough } | null>(null);
  const [spot, setSpot] = useState<number | null>(null);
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
      const data = await call('/api/liars-guess', { boardId: board.id, states }) as Partial<LiarsCheck> & { matched: boolean; checksLeft?: number; brokenCount?: number };
      if (typeof data.checksLeft === 'number') setChecksLeft(data.checksLeft);
      setConflicts(data.contradicted ?? []);
      if (data.matched) { setSolved(true); setFeedback('Every statement holds. Solved!'); onComplete(); }
      else if (!data.contradicted && typeof data.brokenCount === 'number' && data.brokenCount > 0) setFeedback(`${data.brokenCount} ${data.brokenCount === 1 ? 'statement is' : 'statements are'} broken.`);
      else if (!data.contradicted && typeof data.brokenCount !== 'number') setFeedback('Not solved yet.');
      else if (data.contradicted?.length) setFeedback(data.contradicted!.length === 1 ? `${data.contradicted![0]}'s statement conflicts with your picks.` : `${data.contradicted!.map(name => `${name}'s`).join(', ')} statements conflict with your picks.`);
      else setFeedback(picked < board.people.length ? 'Nothing conflicts yet. Keep deciding.' : 'Nothing conflicts, but something is still off. Look for a person the statements force.');
    } catch (error) {
      if ((error as { status?: number }).status === 429) { setLocked(true); setChecksLeft(0); }
      setFeedback(error instanceof Error ? error.message : 'Could not check the riddle.');
    }
    finally { setBusy(false); }
  }

  async function hint() {
    setBusy(true);
    try {
      const data = await call('/api/liars-hint', { boardId: board.id, states });
      setHints(previous => [...previous, data.text]); setHintsUsed(data.used); setFeedback(''); recordTally('liars','hints');
    } catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load a hint.'); }
    finally { setBusy(false); }
  }

  async function reveal() {
    setBusy(true);
    try { setWalkthrough(await call('/api/liars-replay', { boardId: board.id })); recordTally('liars','walkthrough'); }
    catch (error) { setFeedback(error instanceof Error ? error.message : 'Could not load the walkthrough.'); }
    finally { setBusy(false); }
  }

  const near = useMemo(() => spot === null ? new Set<number>() : new Set(mentionedIn(board.statements[spot]!.text, board.people)), [spot, board]);
  const rows = board.people.map(name => board.statements.findIndex(statement => statement.speaker === name));
  const toggle = (index: number, value: number) => pick(index, states[index] === value ? -1 : value);
  const move = (event: KeyboardEvent<HTMLOListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.liars-say')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return <section className="liars-board" aria-label="Truth and lies riddle">
    <header className="riddle-head">
      <h3>{board.title}</h3><span>{cap(board.difficulty)}{origin ? ` · ${origin}` : ''}</span>
      <HowToButton type="liars" live={live} extra={board.howToPlay} />
      <StoryButton story={board.story} />
    </header>
    <div className="liars-layout">
      <ol className="liars-people" aria-label="Statements" onKeyDown={move}>{board.people.map((name, i) => {
        const statement = board.statements[rows[i]!];
        const state = states[i]!;
        return <li key={name} className={`liars-person${near.has(i) ? ' near' : ''}${spot !== null && spot === rows[i] ? ' spot' : ''}${statement && conflicts.includes(statement.speaker) ? ' broken' : ''}`}>
          <button type="button" className="liars-say" aria-pressed={spot === rows[i]} aria-label={statement ? `Statement ${rows[i]! + 1}, ${name}: ${statement.text}` : name}
            onFocus={event => { if (statement && event.currentTarget.matches(':focus-visible')) setSpot(rows[i]!); }}
            onClick={() => setSpot(spot === rows[i] ? null : rows[i]!)}>
            <span className="liars-name">{name}</span>{statement && <span className="liars-quote">“{statement.text}”</span>}
          </button>
          <div className="liars-type" role="group" aria-label={`${name}, type`}>
            {([[1, board.truthLabel], [0, board.lieLabel]] as const).map(([value, label]) =>
              <button key={value} type="button" className={state === value ? 'on' : ''} aria-pressed={state === value} disabled={busy || solved} onClick={() => toggle(i, value)}>{label}</button>)}
          </div>
        </li>;
      })}</ol>
      <Actions message={feedback} quota={checksLeft}>
        <button type="button" className="primary" disabled={busy || solved || locked || picked === 0} onClick={check}>Check riddle</button>
        <button type="button" disabled={busy || solved || hintsUsed >= 3} onClick={hint}>{hintsUsed ? 'Next hint' : 'Get a hint'}</button>
        <button type="button" disabled={busy || solved || picked === 0} onClick={() => { setStates(empty()); setConflicts([]); setFeedback('Picks cleared.'); }}>Clear</button>
        {(hintsUsed > 0 || solved || locked) && !walkthrough && <button type="button" disabled={busy} onClick={reveal}>Reveal walkthrough · spoiler</button>}
      </Actions>
      {hints.length > 0 && <ol className="liars-hints" aria-label="Hints used" aria-live="polite">{hints.map((text, i) => <li key={i}>{text}</li>)}</ol>}
    </div>
    {solved && !dismissed && <CompletionNotice detail="You cracked the riddle." actionLabel="Another puzzle" onAction={onAnother} onDismiss={() => setDismissed(true)} />}
    {walkthrough && <section className="liars-walkthrough" aria-label="Riddle walkthrough">
      {walkthrough.walkthrough
        ? <SolutionWalkthrough walkthrough={walkthrough.walkthrough} clues={board.statements.map(statement => `${statement.speaker}: “${statement.text}”`)} board={{ kind: 'liars', people: board.people, truthLabel: board.truthLabel, lieLabel: board.lieLabel }} boardId={board.id} tutorAvailable={live} />
        : <>
      <h4>Solution</h4>
      <div className="liars-solution">{board.people.map((name, i) => <div key={name}><strong>{name}</strong><span>{walkthrough.states[i] === 1 ? board.truthLabel : board.lieLabel}</span></div>)}</div>
      {walkthrough.steps.length > 0 && <><h4>How the solver agent reasoned</h4><ol className="liars-steps">{walkthrough.steps.map((step, i) => <li key={i}><strong>{step.label}</strong><p>{step.observation}</p>{step.evidence && <p className="challenge-evidence">{step.evidence}</p>}</li>)}</ol></>}
      </>}
    </section>}
  </section>;
}
