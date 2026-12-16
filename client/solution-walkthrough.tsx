import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { AssemblyWalkState, LiarsWalkState, LogicWalkState, WalkStep, Walkthrough } from '../shared/walkthrough.ts';
import { recordTally } from './play-tally.ts';
import './solution-walkthrough.css';

/** What the visual panel needs to label the state of each puzzle kind. */
export type WalkBoard =
  | { kind: 'logic'; categories: { name: string; values: string[] }[]; axis: string }
  | { kind: 'liars'; people: string[]; truthLabel: string; lieLabel: string }
  | { kind: 'assembly'; pieces: { id: string; label: string }[]; columns: 2 | 3 };

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const REDUCED = '(prefers-reduced-motion: reduce)';

function useReducedMotion() {
  return useSyncExternalStore(
    notify => { const query = window.matchMedia(REDUCED); query.addEventListener('change', notify); return () => query.removeEventListener('change', notify); },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}


const NOTE: Record<WalkStep['kind'], string> = { deduce: '', assume: 'What if...', contradiction: 'That cannot work', done: 'Solved' };

type Status = 'possible' | 'certain' | 'out';
const logicStatus = (s: LogicWalkState | undefined, c: number, v: number, p: number): Status => {
  const list = s?.possible[c]?.[v];
  if (!list) return 'possible';
  return list.includes(p) ? (list.length === 1 ? 'certain' : 'possible') : 'out';
};
/** Category indices whose cells differ between two logic states. */
function changedCategories(state: LogicWalkState, prev?: LogicWalkState) {
  const out: number[] = [];
  if (!prev) return out;
  state.possible.forEach((values, c) => {
    const positions = values.length;
    if (values.some((_, v) => { for (let p = 0; p < positions; p++) if (logicStatus(state, c, v, p) !== logicStatus(prev, c, v, p)) return true; return false; })) out.push(c);
  });
  return out;
}
const placedCount = (state: LogicWalkState, c: number) => state.possible[c]?.filter(list => list.length === 1).length ?? 0;

function LogicBoard({ step, prev, board }: { step: WalkStep; prev?: LogicWalkState; board: Extract<WalkBoard, { kind: 'logic' }> }) {
  const state = step.state as LogicWalkState;
  const axis = cap(board.axis);
  const positions = board.categories[0]?.values.length ?? 0;
  if (step.kind === 'done') {
    const at = (c: number, p: number) => { const v = state.possible[c]?.findIndex(list => list.length === 1 && list[0] === p) ?? -1; return v >= 0 ? board.categories[c]!.values[v] : '?'; };
    return <table className="sw-matrix sw-answer">
      <caption className="visually-hidden">Final answer</caption>
      <thead><tr><td />{board.categories.map((category, c) => <th key={c} scope="col">{category.name}</th>)}</tr></thead>
      <tbody>{Array.from({ length: positions }, (_, p) => <tr key={p}><th scope="row">{axis} {p + 1}</th>{board.categories.map((_, c) => <td key={c} className="sw-cell sw-certain">{at(c, p)}</td>)}</tr>)}</tbody>
    </table>;
  }
  const touched = changedCategories(state, prev);
  const shown = touched.length ? touched : [0];
  const rest = board.categories.map((category, c) => ({ category, c })).filter(({ c }) => !shown.includes(c));
  return <div className="sw-board">
    <div className="sw-matrices">
      {shown.map(c => { const category = board.categories[c]!; return <table key={c} className="sw-matrix">
        <caption>{category.name}</caption>
        <thead><tr><td />{Array.from({ length: positions }, (_, p) => <th key={p} scope="col">{axis} {p + 1}</th>)}</tr></thead>
        <tbody>{category.values.map((value, v) => <tr key={v}>
          <th scope="row">{value}</th>
          {Array.from({ length: positions }, (_, p) => {
            const now = logicStatus(state, c, v, p);
            const was = prev ? logicStatus(prev, c, v, p) : now;
            const changed = was !== now;
            const assumed = changed && now === 'certain' && step.kind === 'assume';
            const word = now === 'certain' ? (assumed ? 'assumed' : 'certain') : now === 'out' ? 'ruled out' : 'still possible';
            const motion = !changed ? '' : now === 'certain' ? ' sw-pop' : now === 'out' ? ' sw-strike' : ' sw-revert';
            return <td key={p} className={`sw-cell sw-${now}${motion}${assumed ? ' sw-assumed' : ''}`}>
              <span aria-hidden="true">{now === 'certain' ? '●' : now === 'out' ? '×' : '·'}</span>
              <span className="visually-hidden">{value}, {axis} {p + 1}: {word}{changed ? ', changed in this step' : ''}</span>
            </td>;
          })}
        </tr>)}</tbody>
      </table>; })}
    </div>
    {rest.length > 0 && <p className="sw-rest">{rest.map(({ category, c }) => `${category.name}: ${placedCount(state, c)} of ${category.values.length} placed`).join(' · ')}</p>}
  </div>;
}

function LiarsBoard({ step, prev, board }: { step: WalkStep; prev?: LiarsWalkState; board: Extract<WalkBoard, { kind: 'liars' }> }) {
  const state = step.state as LiarsWalkState;
  return <ul className="sw-people" aria-label="Who is who so far">
    {board.people.map((name, i) => {
      const value = state.states[i] ?? -1;
      const assumed = state.assumed.includes(i);
      const label = value === 1 ? board.truthLabel : value === 0 ? board.lieLabel : 'unknown';
      const changed = prev !== undefined && (prev.states[i] !== value || prev.assumed.includes(i) !== assumed);
      return <li key={name} className={`sw-person${value < 0 ? ' sw-unknown' : ''}${changed ? ' sw-pop' : ''}${assumed ? ' sw-assumed' : ''}`}>
        <span className="sw-person-name">{name}</span>
        <strong>{label}</strong>
        {assumed && <span className="sw-person-note">{value >= 0 ? '(assumed)' : '(being tested)'}</span>}
      </li>;
    })}
  </ul>;
}

function AssemblyBoard({ step, prev, board }: { step: WalkStep; prev?: AssemblyWalkState; board: Extract<WalkBoard, { kind: 'assembly' }> }) {
  const state = step.state as AssemblyWalkState;
  const label = (id: string | null | undefined) => board.pieces.find(piece => piece.id === id)?.label;
  return <div className="sw-board">
    <ol className="sw-slots" style={{ gridTemplateColumns: `repeat(${board.columns}, minmax(0, 1fr))` }} aria-label="Positions so far">
      {state.slots.map((id, i) => {
        const changed = prev !== undefined && prev.slots[i] !== id;
        return <li key={i} className={`sw-slot${id ? ' sw-certain' : ''}${changed ? ' sw-pop' : ''}`}>
          <span className="sw-slot-number">Position {i + 1}</span>
          <strong>{label(id) ?? 'not certain yet'}</strong>
        </li>;
      })}
    </ol>
    <p className="sw-rest">{state.remaining} {state.remaining === 1 ? 'arrangement' : 'arrangements'} left</p>
  </div>;
}

function Board({ step, prev, board }: { step: WalkStep; prev?: WalkStep; board: WalkBoard }) {
  const state = step.state;
  const before = prev?.state;
  if (state.kind === 'logic' && board.kind === 'logic') return <LogicBoard step={step} prev={before?.kind === 'logic' ? before : undefined} board={board} />;
  if (state.kind === 'liars' && board.kind === 'liars') return <LiarsBoard step={step} prev={before?.kind === 'liars' ? before : undefined} board={board} />;
  if (state.kind === 'assembly' && board.kind === 'assembly') return <AssemblyBoard step={step} prev={before?.kind === 'assembly' ? before : undefined} board={board} />;
  return null;
}

function Intuition({ bullets, collapsible }: { bullets: string[]; collapsible: boolean }) {
  const [more, setMore] = useState(false);
  const visible = collapsible && !more ? bullets.slice(0, 2) : bullets;
  return <section className="sw-intuition" aria-label="The intuition">
    <h4>The intuition</h4>
    <ul>{visible.map((text, i) => <li key={i}>{text}</li>)}</ul>
    {collapsible && bullets.length > 2 && <button type="button" className="sw-link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer' : 'More'}</button>}
  </section>;
}

function listJoin(items: number[]) {
  return items.map(n => String(n)).join(', ').replace(/, (\d+)$/, ' and $1');
}

const TUTOR_QUICK_PROMPTS = [
  'Explain this step more simply.',
  'Give me a small example.',
  "Why can't it be the other way?",
  'How could I spot this myself next time?',
];
const TUTOR_LIMIT = 12;
const TUTOR_MAX = 400;
type TutorMessage = { role: 'user' | 'tutor'; text: string; step?: number };
type TutorFailure = { text: string; step: number; message: string; final: boolean };

/** Follow-up questions about the walkthrough. Replies are rendered as plain text only. */
function TutorPanel({ kind, boardId, step, available, open }: { kind: WalkBoard['kind']; boardId: string; step: number; available: boolean; open: boolean }) {
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(TUTOR_LIMIT);
  const [failure, setFailure] = useState<TutorFailure | null>(null);
  const abort = useRef<AbortController | null>(null);
  const heading = useId();
  const fieldId = useId();
  useEffect(() => () => abort.current?.abort(), []);

  const disabled = !available || busy || left <= 0;

  async function send(text: string, at: number, retry = false) {
    const question = text.trim();
    if (!question || disabled) return;
    const prior = retry ? messages.slice(0, -1) : messages;
    setMessages(retry ? messages : [...messages, { role: 'user', text: question, step: at }]);
    setDraft(''); setFailure(null); setBusy(true);
    if (!retry) recordTally(kind,'tutor');
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch('/api/tutor', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ kind, boardId, step: at, message: question, history: prior.slice(-6).map(({ role, text: line }) => ({ role, text: line })) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof data.error === 'string' ? data.error : 'The tutor could not answer. Try again.';
        const final = response.status === 429 && /all questions/.test(message);
        if (final) setLeft(0);
        setFailure({ text: question, step: at, message, final });
        return;
      }
      setMessages(list => [...list, { role: 'tutor', text: String(data.reply ?? '') }]);
      if (typeof data.questionsLeft === 'number') setLeft(data.questionsLeft);
    } catch {
      if (!controller.signal.aborted) setFailure({ text: question, step: at, message: 'The tutor could not answer. Try again.', final: false });
    } finally { setBusy(false); }
  }

  const submit = (event: FormEvent) => { event.preventDefault(); void send(draft, step); };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft, step); }
  };

  return <section className="sw-tutor" hidden={!open} aria-labelledby={heading} aria-busy={busy}>
    <h4 id={heading}>Ask the tutor</h4>
    {!available && <p className="sw-tutor-note">The tutor needs a live connection.</p>}
    {messages.length > 0 && <ol className="sw-tutor-log" aria-label="Conversation" tabIndex={0}>
      {messages.map((message, i) => <li key={i}>
        <strong>{message.role === 'user' ? 'You' : 'Tutor'}</strong>
        <p>{message.text}</p>
        {message.role === 'user' && message.step !== undefined && <span className="sw-tutor-meta">About step {message.step + 1}</span>}
      </li>)}
    </ol>}
    {busy && <p className="sw-tutor-note" role="status">The tutor is thinking…</p>}
    {failure && <div className="sw-tutor-error" role="alert">
      <p>{failure.message}</p>
      {!failure.final && <button type="button" disabled={busy} onClick={() => void send(failure.text, failure.step, true)}>Retry</button>}
    </div>}
    <div className="sw-tutor-prompts" role="group" aria-label="Quick questions">
      {TUTOR_QUICK_PROMPTS.map(prompt => <button key={prompt} type="button" disabled={disabled} onClick={() => void send(prompt, step)}>{prompt}</button>)}
    </div>
    <form className="sw-tutor-form" onSubmit={submit}>
      <label htmlFor={fieldId}>Your question</label>
      <textarea id={fieldId} rows={2} maxLength={TUTOR_MAX} value={draft} disabled={disabled} onChange={event => setDraft(event.target.value)} onKeyDown={onKey} />
      <p className="sw-tutor-meta">About step {step + 1}</p>
      <button type="submit" className="primary" disabled={disabled || !draft.trim()}>Ask</button>
    </form>
    <p className="sw-tutor-meta">{left} {left === 1 ? 'question' : 'questions'} left</p>
  </section>;
}

/** A calm, one-step-at-a-time talk-through of a solved puzzle. Only what the current step needs is on screen. */
export function SolutionWalkthrough({ walkthrough, clues, board, title = 'Solution walkthrough', boardId, tutorAvailable = false }: { walkthrough: Walkthrough; clues: string[]; board: WalkBoard; title?: string; boardId?: string; tutorAvailable?: boolean }) {
  const steps = walkthrough.steps;
  const last = steps.length - 1;
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [explain, setExplain] = useState(false);
  const [plain, setPlain] = useState(false);
  const [cluesOpen, setCluesOpen] = useState(false);
  const [tutorOpen, setTutorOpen] = useState(false);
  const [textOverride, setTextOverride] = useState<boolean | null>(null);
  const asText = textOverride ?? reduced;
  const step = steps[Math.min(index, last)];
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const explainId = useId();

  useEffect(() => {
    if (!moved.current) return;
    heading.current?.focus({ preventScroll: true });
  }, [index]);

  useEffect(() => {
    if (!playing || asText) return;
    const id = window.setTimeout(() => { if (index < last) { moved.current = false; setIndex(index + 1); } else setPlaying(false); }, explain ? 6000 : 3500);
    return () => window.clearTimeout(id);
  }, [playing, asText, index, last, explain]);

  useEffect(() => {
    if (!cluesOpen) return;
    const away = (event: MouseEvent) => { if (!popover.current?.contains(event.target as Node)) setCluesOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [cluesOpen]);

  if (!step) return null;

  const go = (next: number, manual = true) => {
    setPlaying(false); setCluesOpen(false);
    moved.current = manual;
    setIndex(Math.max(0, Math.min(last, next)));
  };
  const togglePlay = () => {
    if (playing) { setPlaying(false); return; }
    if (index >= last) { moved.current = false; setIndex(0); }
    setPlaying(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape' && cluesOpen) { setCluesOpen(false); return; }
    if (asText || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
    else if (event.key === ' ' && target === root.current) { event.preventDefault(); go(index + 1); }
  };

  const prev = index > 0 ? steps[index - 1] : undefined;
  const isLast = index >= last;
  const note = NOTE[step.kind];
  const clueNumber = step.clue ?? 0;
  const clueText = clueNumber ? clues[clueNumber - 1] : undefined;
  const clueWord = board.kind === 'liars' ? 'Statement' : 'Clue';
  const depends = (step.dependsOn ?? []).map(d => d + 1);

  const tutorButton = boardId && <button type="button" className="sw-quiet" aria-expanded={tutorOpen} onClick={() => setTutorOpen(!tutorOpen)}>Ask the tutor</button>;
  const tutor = boardId && <TutorPanel kind={board.kind} boardId={boardId} step={index} available={tutorAvailable} open={tutorOpen} />;

  if (asText) return <>
    <div className="sw sw-text" role="group" aria-label={title}>
      <ol className="sw-all-steps">{steps.map((s, i) => <li key={i}>
        <h5>{s.title}</h5>
        {s.clue ? <p className="sw-meta">Uses {clueWord.toLowerCase()} {s.clue}</p> : null}
        {s.reasoning.map((line, j) => <p key={j}>{line}</p>)}
        <p><strong>In everyday words:</strong> {s.plain}</p>
        {s.why && <p><strong>Why this works:</strong> {s.why}</p>}
        {s.check && <p><strong>Test it yourself:</strong> {s.check}</p>}
        {s.dependsOn?.length ? <p className="sw-meta">Builds on {s.dependsOn.length === 1 ? 'step ' : 'steps '}{listJoin(s.dependsOn.map(d => d + 1))}</p> : null}
      </li>)}</ol>
      <Intuition bullets={walkthrough.intuition} collapsible={false} />
      <div className="sw-foot">
        <button type="button" className="sw-quiet" aria-pressed={false} onClick={() => setTextOverride(false)}>Step through one at a time</button>
        {tutorButton}
      </div>
    </div>
    {tutor}
  </>;

  return <>
  <div className="sw" ref={root} role="group" aria-label={title} onKeyDown={onKeyDown}>
    <div className="sw-top">
      <div className="sw-progress" role="progressbar" aria-label="Walkthrough progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1} aria-valuetext={`Step ${index + 1} of ${steps.length}`}><span style={{ width: `${Math.round(100 * (index + 1) / steps.length)}%` }} /></div>
      <p className="sw-count">Step {index + 1} of {steps.length}</p>
      <button type="button" className="sw-link" onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
    </div>

    {index > 0 && <div className="sw-strip" key={`strip-${index}`}>
      <p>{clueText ? <><strong>{clueWord} {clueNumber}</strong> {clueText}</> : <span className="sw-muted">No single {clueWord.toLowerCase()} this step</span>}</p>
      <div className="sw-pop-host" ref={popover}>
        <button type="button" className="sw-quiet" aria-expanded={cluesOpen} aria-haspopup="dialog" onClick={() => setCluesOpen(!cluesOpen)}>All {board.kind === 'liars' ? 'statements' : 'clues'}</button>
        {cluesOpen && <div className="sw-popover" role="dialog" aria-label={`All ${board.kind === 'liars' ? 'statements' : 'clues'}`}>
          <ol>{clues.map((clue, i) => <li key={i} aria-current={clueNumber === i + 1 ? 'step' : undefined} className={clueNumber === i + 1 ? 'sw-current' : ''}><span className="sw-clue-number" aria-hidden="true">{i + 1}</span><span>{clue}</span></li>)}</ol>
        </div>}
      </div>
    </div>}

    <div className={`sw-stage sw-kind-${step.kind}`} key={`stage-${index}`}>
      {note && <p className="sw-note">{note}</p>}
      <h5 ref={heading} tabIndex={-1}>{step.title}</h5>
      <p className="sw-caption" aria-live={playing ? 'off' : 'polite'}>{step.summary}</p>
    </div>

    <div className="sw-main">
    {index > 0 && <div className="sw-boardwrap" key={`board-${index}`}><Board step={step} prev={prev} board={board} /></div>}
    {explain && <div className="sw-explain" id={explainId} key={`explain-${index}-${plain}`}>
      {plain
        ? <p className="sw-line" style={{ animationDelay: '0ms' }}>{step.plain}</p>
        : step.reasoning.map((line, i) => <p key={i} className="sw-line" style={{ animationDelay: `${i * 70}ms` }}>{line}</p>)}
      {step.why && <p className="sw-line sw-sub"><strong>Why this works:</strong> {step.why}</p>}
      {step.check && <p className="sw-line sw-sub"><strong>Test it yourself:</strong> {step.check}</p>}
      <div className="sw-explain-foot">
        <button type="button" className="sw-link" onClick={() => setPlain(!plain)}>{plain ? 'Full reasoning' : 'In everyday words'}</button>
        {depends.length > 0 && <span className="sw-meta">Builds on {depends.length === 1 ? 'step ' : 'steps '}{depends.map((d, i) => <span key={d}>{i > 0 && (i === depends.length - 1 ? ' and ' : ', ')}<button type="button" className="sw-link" aria-label={`Go to step ${d}`} onClick={() => go(d - 1)}>{d}</button></span>)}</span>}
      </div>
    </div>}
    </div>
    {isLast && <Intuition bullets={walkthrough.intuition} collapsible />}

    <div className="sw-actions">
      {index > 0 && <button type="button" className="sw-back" onClick={() => go(index - 1)}>Back</button>}
      {isLast
        ? <button type="button" className="primary sw-next" onClick={() => go(0)}>Start over</button>
        : <button type="button" className="primary sw-next" onClick={() => go(index + 1)}>Next step</button>}
      <button type="button" className="sw-quiet" aria-expanded={explain} aria-controls={explain ? explainId : undefined} onClick={() => setExplain(!explain)}>Explain</button>
      {tutorButton}
      <button type="button" className="sw-quiet" onClick={() => { setPlaying(false); setTextOverride(true); }}>Show every step as text</button>
    </div>
  </div>
  {tutor}
  </>;
}
