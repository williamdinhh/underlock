import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Action, DifficultyDirection, Game, MechanicPreference, Part, PuzzleProfile, Snapshot } from '../shared/public.ts';
import type { GenerationRequest } from './challenge.tsx';
import { BenchBoundary } from './bench-fallback.tsx';
import { Icon } from './icons.tsx';
import { originLabel, gameOrigin } from './origin.ts';
import type { IconName } from './icons.tsx';
import { useWorkshop } from './workshop.ts';
import { Walkthrough } from './walkthrough.tsx';
import { recordTally } from './play-tally.ts';
import { PlayDialog } from './play-dialog.tsx';
import { CompletionNotice, isPuzzleType, PuzzleMap, type PuzzleType } from './puzzle-progress.tsx';
import { PuzzleStart, difficultyGuide, readPuzzleProfile, savePuzzleProfile } from './puzzle-start.tsx';
import { machineTypes } from './puzzle-types.ts';
import { playGameSound, unlockGameAudio } from './game-audio.ts';
import { ChallengeBoard } from './challenge.tsx';
import './theme.css';

const Bench = lazy(() => import('./bench.tsx'));
const two = (n: number) => String(n).padStart(2, '0');
const observationIcons = ['pulse', 'check'] as const;
type Panel = 'journal' | 'settings' | 'start' | 'map';
type Workspace = 'machine' | 'studio' | 'puzzle';
type CameraView = 'tabletop' | 'first-person';
type SignalChange = {part: Part; value: number};
const cameraStorage = 'underlock-camera-view';
const soundStorage = 'underlock-sound';
const completionStorage = 'underlock-completed-puzzles';

function loadCompletions(): ReadonlySet<PuzzleType> {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(completionStorage) ?? '[]');
    if (Array.isArray(stored)) return new Set(stored.filter(isPuzzleType));
  } catch { /* The puzzle map still works in memory. */ }
  return new Set();
}

function IconSwap({ options, active }: { options: readonly IconName[]; active: IconName }) {
  return <span className="icon-swap" aria-hidden="true">
    {options.map(name => <Icon key={name} name={name} className={name === active ? 'current' : undefined}/>)}
  </span>;
}

function signal(part: Part, value: number): string {
  switch (part.kind) {
    case 'gate': return value ? 'Open' : 'Closed';
    case 'light': return value ? 'Lit' : 'Unlit';
    case 'lever': return value ? 'Set' : 'Home';
    case 'slot': return value ? 'Occupied' : 'Empty';
    case 'token': return value ? 'In use' : 'At rest';
    case 'button': return value ? 'Active' : 'Ready';
  }
}

function PartReadout({ game }: { game: Game }) {
  return <section className="part-panel" aria-labelledby="signals-heading">
    <div className="section-heading"><h2 id="signals-heading">Part signals</h2><span className="micro">Level 0–3</span></div>
    <ul className="part-readout" aria-label="Part states">
      {game.scene.parts.map(p => {
        const value = game.observation.signals[p.id] ?? 0;
        return <li key={p.id}>
          <span className="part-reading"><strong>{p.label}</strong><span>{signal(p, value)}</span></span>
          <span className="part-level"><span className="sr-only">Signal </span><span>{value}</span></span>
        </li>;
      })}
    </ul>
  </section>;
}

function Header({ status, enabled, pending, live, immersive, open, next, toggleFullscreen }: {
  status: string; enabled: boolean; pending: boolean; live: boolean; immersive: boolean;
  open: (panel: Panel) => void; next: () => void; toggleFullscreen: () => void;
}) {
  return <header className="masthead">
    <div className="mast-inner">
      <div className="brand">
        <span className="brand-mark"><Icon name="brand"/></span>
        <strong>Underlock</strong>
      </div>
      <div className="mast-controls">
        <span className="system-status">{status}</span>
        <button className="mast-tool icon-only" aria-label="Journal" title="Journal" disabled={!enabled} onClick={() => open('journal')}><Icon name="note"/></button>
        <button className="mast-tool icon-only" aria-label="Settings" title="Settings" disabled={!enabled} onClick={() => open('settings')}><Icon name="settings"/></button>
        <button className="mast-tool icon-only" aria-label={immersive ? 'Exit fullscreen' : 'Fullscreen'} title={immersive ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFullscreen}><Icon name={immersive ? 'collapse' : 'expand'}/></button>
        <button id="next-puzzle-control" className="primary" type="button" onClick={next} disabled={!enabled || pending} aria-busy={pending || undefined}>
          {live ? 'New puzzle' : 'Browse bank'}<Icon name={pending ? 'pulse' : 'arrow'}/>
        </button>
      </div>
    </div>
  </header>;
}

function Evidence({ game }: { game: Game }) {
  const list = useRef<HTMLOListElement>(null);
  const last = game.log.at(-1);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [last, game.log.length]);
  return <section className="evidence" aria-labelledby="evidence-heading">
    <div className="section-heading"><h2 id="evidence-heading">Field notes</h2><span className="micro">{two(game.log.length)} entries</span></div>
    {game.log.length === 0 ? <p className="empty-notes">No moves yet. Try a control, then note what changes.</p>
    : <ol className="instrument-tape" ref={list} aria-label="Action log" tabIndex={0}>
      {game.log.map((line, i) => {
        const split = line.indexOf(' · ');
        return <li key={i}>
          <span className="log-index">{two(i + 1)}</span>
          <div><strong>{split > -1 ? line.slice(0, split) : line}</strong>{split > -1 && <p>{line.slice(split + 3)}</p>}</div>
        </li>;
      })}
    </ol>}
  </section>;
}

type PreferenceProps = {
  snapshot: Snapshot; busy: string | null;
  changeDifficulty: (direction: DifficultyDirection) => void;
  changeMechanic: (mechanic: MechanicPreference) => void;
};

function NextPreferences({ snapshot, busy, changeDifficulty, changeMechanic }: PreferenceProps) {
  const live = snapshot.mode === 'live';
  if (!live && snapshot.queue.availableSource !== 'bank') return null;
  return <div className="next-preferences">
    <label className="setting-row">Machine type
      <select value={snapshot.queue.mechanicPreference ?? 'mix'} disabled={!!busy}
        aria-describedby="mechanic-description"
        onChange={event => changeMechanic(event.target.value as MechanicPreference)}>
        {Object.entries(machineTypes).map(([id,type]) => <option key={id} value={id}>{type.label}</option>)}
      </select>
    </label>
    <p id="mechanic-description" className="setting-description">{machineTypes[snapshot.queue.mechanicPreference ?? 'mix'].description}</p>
    {snapshot.queue.mechanicPreference && snapshot.queue.mechanicPreference !== 'mix' &&
      <p className="setting-description">A favorite comes up more often. Other machine types still appear.</p>}
    <details className="pipeline type-guide">
      <summary>What are the machine types? <Icon name="chevron"/></summary>
      <dl>{Object.entries(machineTypes).map(([id,type]) => <div key={id}><dt>{type.label}</dt><dd>{type.description}</dd></div>)}</dl>
    </details>
    {live && <div className="difficulty">
      <div><strong>{snapshot.queue.availableSource === 'bank' ? 'Generated puzzle difficulty' : 'Next difficulty'}</strong><span>{snapshot.queue.nextDifficulty ?? 'Medium'}{snapshot.queue.difficultyMode !== 'manual' ? ' · Adaptive' : ''}</span></div>
      <p className="setting-description">{difficultyGuide[snapshot.queue.nextDifficulty ?? 'medium']}</p>
      <div className="difficulty-buttons">
        <button disabled={!!busy} onClick={() => changeDifficulty('easier')}><Icon name="minus"/>Easier</button>
        <button disabled={!!busy} onClick={() => changeDifficulty('harder')}><Icon name="plus"/>Harder</button>
      </div>
      {snapshot.queue.difficultyMode === 'manual' && <button className="quiet" disabled={!!busy} onClick={() => changeDifficulty('adaptive')}>Use adaptive difficulty</button>}
      <details className="pipeline type-guide">
        <summary>What changes with difficulty? <Icon name="chevron"/></summary>
        <dl>{Object.entries(difficultyGuide).map(([label,description]) => <div key={label}><dt className="tier-label">{label}</dt><dd>{description}</dd></div>)}</dl>
      </details>
    </div>}
  </div>;
}

function NextCard({ snapshot, busy, onNext, ...preferences }: PreferenceProps & { onNext: () => void }) {
  const { queue, mode } = snapshot;
  const doing = queue.status === 'generating';
  const ready = queue.status === 'ready';
  const invalid = queue.status === 'unavailable';
  const bankReady = ready && queue.availableSource === 'bank';
  const label = bankReady ? 'Bank ready' : mode === 'library' ? 'Library' : doing ? 'In progress' : ready ? 'Ready' : invalid ? 'Retry available' : 'On demand';
  const action = busy === 'open' ? 'Opening puzzle…' : busy === 'retry' || busy === 'prepare' ? 'Requesting puzzle…'
    : invalid ? 'Retry generation' : ready ? 'Open ready puzzle' : 'Generate puzzle';
  return <section className="queue" aria-label="Next puzzle status">
    <div role="status">
      <span className="micro">{label}</span>
      {(bankReady || (mode === 'live' && (doing || ready))) && <p className="queue-stage" key={queue.stage}><Icon name={ready ? 'check' : 'pulse'}/>{queue.stage}</p>}
      <p className="queue-message">{doing && snapshot.game.observation.solved ? 'Preparing your next puzzle…' : queue.message || (mode === 'library'
        ? 'Play the included workshop prototypes. Live generation is off.'
        : 'Request a new puzzle when you’re ready to experiment.')}</p>
      {ready && queue.available?.revised && <p className="queue-revision">Revised once before acceptance</p>}
      {bankReady && queue.background?.status === 'generating' && <p className="queue-message">A new puzzle is being built in the background.</p>}
      {bankReady && queue.background?.status === 'unavailable' && <p className="queue-message">A new puzzle isn’t ready yet. You can keep playing from the bank.</p>}
    </div>
    {!doing && <button className="primary queue-action" type="button" disabled={!!busy} onClick={onNext}>
      <Icon name={invalid ? 'retry' : 'arrow'}/>{action}
    </button>}
    {mode === 'live' && <NextPreferences snapshot={snapshot} busy={busy} {...preferences}/>}
    <details className="pipeline">
      <summary>How puzzles are made <Icon name="chevron"/></summary>
      <p>Bank puzzles are built ahead of time. For a new machine, a designer proposes rules, a verifier checks them, and a separate playtester tries the same controls you use.</p>
    </details>
  </section>;
}

function ActionDock({ game, busy, selectedPart, apply, reset, hint }: {
  game: Game; busy: string | null; selectedPart: string | null;
  apply: (action: Action) => void; reset: () => void; hint: () => void;
}) {
  const { scene, observation, hintsUsed } = game;
  return <section className="control-dock" aria-labelledby="controls-heading">
    <div className="dock-top">
      <h2 id="controls-heading">Controls</h2>
      <div className="dock-utilities">
        <button className="quiet" onClick={reset} disabled={!!busy}><Icon name="retry"/>Reset</button>
        <button className="quiet" onClick={hint} disabled={!!busy || observation.solved}><Icon name="hint"/>Hint{hintsUsed > 0 && <span className="hint-count">{hintsUsed}</span>}</button>
      </div>
    </div>
    <div className="action-grid">
      {scene.actions.map(item => {
        const part = scene.parts.find(p => p.id === item.partId);
        const selected = selectedPart === item.partId;
        return <button type="button" key={item.id} className={`instrument-button${selected ? ' selected' : ''}`}
          onClick={() => apply(item)} disabled={observation.solved} aria-disabled={!!busy || undefined}
          aria-busy={busy === item.id || undefined} data-action={item.id}>
          <span className="instrument-icon"><Icon name={part?.kind ?? 'button'}/></span>
          <span className="instrument-copy"><strong>{item.label}</strong><small>{part ? signal(part, observation.signals[part.id] ?? 0) : 'Ready'}</small></span>
          {selected && <span className="selection-marker"><Icon name="check"/><span className="sr-only">Selected</span></span>}
        </button>;
      })}
    </div>
  </section>;
}

function Observation({ game, lastPart, pickedPart, changes, busy, apply }: {
  game: Game; lastPart: string | null; pickedPart: string | null; changes: readonly SignalChange[];
  busy: string | null; apply: (action: Action) => void;
}) {
  const { observation, actionsTaken } = game;
  const first = actionsTaken === 0 && game.hintsUsed === 0 && !pickedPart ? game.scene.actions[0] : undefined;
  const alternatives = pickedPart ? game.scene.actions.filter(action => action.partId === pickedPart) : [];
  const part = game.scene.parts.find(item => item.id === (pickedPart ?? lastPart));
  return <div className={`observation${observation.solved ? ' completed' : ''}${first ? ' opening-observation' : ''}`}>
    <span className="observation-icon"><IconSwap options={observationIcons} active={observation.solved ? 'check' : 'pulse'}/></span>
    <div>
      <div role="status"><span className="micro">{observation.solved ? 'Puzzle solved' : first ? 'First experiment' : part?.label ?? 'Machine response'}</span>
        <p key={`${actionsTaken}-${game.hintsUsed}`} className={actionsTaken || game.hintsUsed ? 'observation-reveal' : undefined}>{observation.message}</p>
      </div>
      {first && <button type="button" className="quiet observation-action" aria-label="Try an opening move" disabled={!!busy}
        onClick={() => apply(first)}>Try: {first.label}<Icon name="arrow"/></button>}
      {!observation.solved && changes.length > 0 && <ul className="response-signals" aria-label="Changed parts">{changes.map(({part,value}) =>
        <li key={part.id}>{part.label} · {part.kind === 'light' || part.kind === 'slot' ? `Level ${value}` : signal(part,value)}</li>)}</ul>}
      {alternatives.length > 1 && <div className="observation-choices">{alternatives.map(action =>
        <button key={action.id} type="button" className="quiet observation-action" disabled={!!busy} onClick={() => apply(action)}>{action.label}</button>)}</div>}
    </div>
    <span className="move-count"><span className="move-digits"><strong key={actionsTaken} className={actionsTaken ? 'digit-roll' : undefined}
      data-previous={two(Math.max(0, actionsTaken - 1))}>{two(actionsTaken)}</strong></span> {actionsTaken === 1 ? 'move' : 'moves'}</span>
  </div>;
}

function App() {
  const { snapshot, busy, error, clearError, connect, mutate } = useWorkshop();
  const [lastPart, setLastPart] = useState<string | null>(null);
  const [pickedPart, setPickedPart] = useState<string | null>(null);
  const [savedProfile,setSavedProfile] = useState(readPuzzleProfile);
  const [panel, setPanel] = useState<Panel | null>(() => savedProfile === undefined ? 'start' : null);
  const [workspace,setWorkspace] = useState<Workspace>('machine');
  const activeWorkspace = useRef<'machine'|'puzzle'>('machine');
  const [nextRequest,setNextRequest] = useState<GenerationRequest>({id:0});
  const [generating,setGenerating] = useState(false);
  const [bankOpen,setBankOpen] = useState(false);
  const [completionDismissed,setCompletionDismissed] = useState(false);
  const [completions,setCompletions] = useState(loadCompletions);
  const restoredProfile = useRef(false);
  const [immersive, setImmersive] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [actionCue, setActionCue] = useState<{partId: string; id: number}>();
  const [changes, setChanges] = useState<SignalChange[]>([]);
  const cueCount = useRef(0);
  const [sound, setSound] = useState(() => {
    try { return localStorage.getItem(soundStorage) === 'on'; }
    catch { return false; }
  });
  const [view, setView] = useState<CameraView>(() => {
    try { return localStorage.getItem(cameraStorage) === 'first-person' ? 'first-person' : 'tabletop'; }
    catch { return 'tabletop'; }
  });
  const previous = useRef<Game | null>(null);
  const pendingHeadingFocus = useRef(false);
  // Per-machine play tally markers: one 'played' on the first move, one 'solved' per machine.
  const machinePlayed = useRef('');
  const machineSolved = useRef('');
  const machineStart = useRef(0);
  const shell = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const kit = snapshot?.game;
  const solved = kit?.observation.solved ?? false;

  const recordCompletion = useCallback((type: PuzzleType) => {
    setCompletions(previous => previous.has(type) ? previous : new Set([...previous,type]));
  }, []);

  useEffect(() => {
    try { sessionStorage.setItem(completionStorage,JSON.stringify([...completions])); }
    catch { /* The puzzle map still works in memory. */ }
  }, [completions]);

  useEffect(() => {
    if (!solved) return;
    recordCompletion(snapshot?.experience ?? 'machine');
    if (kit && machineSolved.current !== kit.scene.id) {
      machineSolved.current = kit.scene.id;
      const type = snapshot?.experience ? 'escape' : 'machine';
      recordTally(type,'solved');
      if (machineStart.current) recordTally(type,'ms',Date.now() - machineStart.current);
    }
  },[solved,kit,snapshot?.experience,recordCompletion]);

  // Restore the saved profile's starter on load. No model call happens here: generation only follows an explicit player action.
  useEffect(() => {
    if (restoredProfile.current || !snapshot || busy || !savedProfile || savedProfile === 'skip') return;
    restoredProfile.current = true;
    void (async () => {
      if (!snapshot.calibrated && !snapshot.game.actionsTaken && snapshot.game.source === 'seed') {
        await mutate('calibrate',{mechanic:savedProfile.mechanic,pace:savedProfile.pace});
      }
    })();
  }, [snapshot, busy, savedProfile, mutate]);

  useEffect(() => {
    if (!kit) return;
    const prior = previous.current;
    previous.current = kit;
    if (prior && prior.scene.id !== kit.scene.id) {
      pendingHeadingFocus.current = true;
      if (snapshot?.experience) setView('first-person');
      setLastPart(null); setPickedPart(null); setActionCue(undefined); setChanges([]); setExpanded(false); setPanel(null);
      setCompletionDismissed(false); setBankOpen(false);
      return;
    }
    const responseChanged = prior && kit.actionsTaken > prior.actionsTaken;
    const changed = responseChanged ? kit.scene.parts.flatMap(part => {
      const value = kit.observation.signals[part.id] ?? 0;
      return value !== (prior.observation.signals[part.id] ?? 0) ? [{part,value}] : [];
    }) : [];
    if (responseChanged) {
      const interactive = new Set(kit.scene.actions.map(action => action.partId));
      setChanges(changed.sort((a,b) => Number(interactive.has(a.part.id)) - Number(interactive.has(b.part.id))).slice(0,2));
    } else if (prior && (kit.actionsTaken < prior.actionsTaken || kit.hintsUsed !== prior.hintsUsed)) setChanges([]);
    if (prior && !prior.observation.solved && solved) {
      setCompletionDismissed(false);
      if (snapshot?.mode === 'library') setBankOpen(true);
      if (sound) playGameSound('solved');
    } else if (sound && changed.length) {
      playGameSound('changed');
    }
  }, [kit, solved, sound, snapshot?.experience, snapshot?.mode]);

  useEffect(() => {
    if (panel === null && pendingHeadingFocus.current) {
      pendingHeadingFocus.current = false;
      heading.current?.focus();
    }
  }, [kit?.scene.id, panel]);

  useEffect(() => {
    const sync = () => setImmersive(document.fullscreenElement === shell.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement === shell.current) {
      await document.exitFullscreen().catch(() => undefined);
    } else if (immersive) {
      setImmersive(false);
    } else {
      try { await shell.current?.requestFullscreen(); }
      catch { setImmersive(true); }
    }
  }

  function changeView(next: CameraView) {
    setView(next);
    try { localStorage.setItem(cameraStorage, next); } catch { /* Current view still changes. */ }
  }

  function toggleSound() {
    const next = !sound;
    setSound(next);
    if (next) { unlockGameAudio(); playGameSound('action'); }
    try { localStorage.setItem(soundStorage, next ? 'on' : 'off'); } catch { /* Current sound preference still changes. */ }
  }

  function closePanel() {
    if (panel === 'start' && savedProfile === undefined) {
      savePuzzleProfile('skip');
      setSavedProfile('skip');
    }
    setPanel(null);
  }

  async function startPuzzle(profile: PuzzleProfile) {
    restoredProfile.current = true;
    if (await mutate('calibrate',{mechanic:profile.mechanic,pace:profile.pace})) {
      savePuzzleProfile(profile);
      setSavedProfile(profile);
      setPanel(null);
      // The matching starter is only a placeholder: ask for a puzzle of the chosen type and level.
      // Live, that is an AI-designed puzzle. Offline, the board opens the matching practice puzzle.
      setWorkspace(activeWorkspace.current);
      setNextRequest(value => ({id:value.id + 1,kind:profile.format ?? 'next-generated',difficulty:profile.level}));
    }
  }

  function changeWorkspace(next:Workspace) {
    if (next !== 'studio') activeWorkspace.current = next;
    setWorkspace(next);
  }

  function requestNext() {
    if (!snapshot || busy || generating) return;
    if (snapshot.mode === 'live') {
      setWorkspace(activeWorkspace.current);
      setNextRequest(value => ({id:value.id + 1,kind:'next-generated'}));
    } else {
      changeWorkspace('machine');
      setBankOpen(true);
      requestAnimationFrame(() => document.getElementById('inline-bank')?.scrollIntoView({block:'nearest'}));
    }
  }

  function advance() {
    if (!snapshot || busy) return;
    const { queue } = snapshot;
    if (queue.status === 'ready' && queue.readyToken) void mutate('open', { readyToken: queue.readyToken });
    else if (queue.status === 'unavailable') void mutate('retry');
    else if (queue.status === 'idle') void mutate('prepare');
  }

  async function perform(action: Action) {
    if (busy || solved) return;
    if (kit && machinePlayed.current !== kit.scene.id) {
      machinePlayed.current = kit.scene.id;
      machineStart.current = Date.now();
      if (!snapshot?.experience) recordTally('machine','played');
    }
    setActionCue({partId: action.partId, id: ++cueCount.current});
    if (sound) { unlockGameAudio(); playGameSound('action'); }
    if (await mutate('action', { actionId: action.id }, action.id)) {
      setLastPart(action.partId);
      setPickedPart(null);
    }
  }

  const status = snapshot?.mode === 'live' ? 'Live workshop' : kit ? 'Library mode' : 'Workbench';
  const preferences = {
    changeDifficulty: (direction: DifficultyDirection) => { void mutate('difficulty', { direction }); },
    changeMechanic: (mechanic: MechanicPreference) => { void mutate('mechanic', { mechanic }); },
  };
  const originText = kit ? originLabel(gameOrigin(kit)) : undefined;
  const finishedTitle = snapshot?.experience === 'trial' ? 'Impossible route complete!' :
    snapshot?.experience === 'escape' ? 'Escape route complete!' : 'Puzzle complete!';
  const nextDifficulty = snapshot?.queue.nextDifficulty;
  const recommendedDifficulty = snapshot?.recommendedStudioDifficulty ??
    (nextDifficulty === 'expert' ? 'expert' : nextDifficulty ? 'hard' : undefined);
  const profile = savedProfile && savedProfile !== 'skip' ? savedProfile : undefined;
  const legacyFormat = {sequence:'code-board',routing:'assembly-board',hybrid:'escape-board',balance:'linked-board'} as const;
  const recommendedFormat = profile?.format ?? (profile && profile.mechanic !== 'mix' ? legacyFormat[profile.mechanic] : undefined);
  const recommendedLevel = profile?.level ?? recommendedDifficulty;
  return <div ref={shell} className={`game-shell${immersive ? ' immersive' : ''}${snapshot?.experience ? ' escape-room' : ''}`}>
    <a className="skip" href="#objective">Skip to puzzle</a>
    <Header status={status} enabled={!!kit} pending={generating} live={snapshot?.mode === 'live'} immersive={immersive}
      open={setPanel} next={requestNext} toggleFullscreen={() => { void toggleFullscreen(); }}/>
    {kit && snapshot ? <main className="wrap" id="objective" tabIndex={-1}>
      <nav className="puzzle-modes" aria-label="Puzzle modes">
        {workspace === 'studio' ? <button type="button" className="quiet" onClick={() => changeWorkspace(activeWorkspace.current)}>Back to puzzle</button> :
          <button type="button" className="quiet create-puzzle" onClick={() => changeWorkspace('studio')}><Icon name="target"/>Create a puzzle</button>}
        <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setPanel('start')}>Find my puzzle</button>
        <button type="button" className="quiet" onClick={() => setPanel('map')}>Puzzle map</button>
      </nav>
      <ChallengeBoard live={snapshot.mode === 'live'} workspace={workspace} onWorkspace={changeWorkspace} onReconnect={connect}
        onPlay={async readyToken => {
          const ok = await mutate('open',{readyToken});
          if (ok) changeWorkspace('machine');
          return ok;
        }}
        nextRequest={nextRequest} onPending={setGenerating} onComplete={recordCompletion} recommendedDifficulty={recommendedLevel} recommendedFormat={recommendedFormat}
        machine={<>
      <div className="workspace-heading">
        <div>
          <h1 tabIndex={-1} ref={heading}>{kit.scene.title}</h1>
          {snapshot.experience && <p className="escape-station">{snapshot.experience === 'trial' ? 'Impossible route' : 'Escape route'}, final station</p>}
        </div>
        <div className="specimen"><span className="micro">Difficulty</span><strong>{kit.difficulty}</strong>
          {originText && <span className="origin-line">{originText}</span>}
        </div>
      </div>
      {solved && !completionDismissed && <CompletionNotice title={finishedTitle} detail="Your solve is marked on the puzzle map."
        actionLabel={snapshot.mode === 'live' ? 'Generate another puzzle' : 'Browse puzzle bank'} onAction={requestNext} disabled={generating}
        onDismiss={() => {
          setCompletionDismissed(true);
          requestAnimationFrame(() => document.getElementById('next-puzzle-control')?.focus());
        }}/>}
      {snapshot.mode === 'library' && bankOpen && <div id="inline-bank">
        <NextCard snapshot={snapshot} busy={busy} onNext={advance} {...preferences}/>
      </div>}

      <div className="workspace">
        <section className="stage" aria-label="Interactive puzzle machine">
          <div className="stage-frame">
            <section className="puzzle-goal" aria-labelledby="objective-heading">
              <Icon name="target"/>
              <div><h2 id="objective-heading">Objective</h2><p>{kit.scene.goal}</p></div>
              <button type="button" className="quiet inspect-switch" aria-label="Inspect parts" aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>
                <IconSwap options={['expand', 'collapse']} active={expanded ? 'collapse' : 'expand'}/><span className="inspect-label">Inspect parts</span>
              </button>
            </section>
            <div className="stage-view">
              <Observation game={kit} lastPart={lastPart} pickedPart={pickedPart} changes={changes} busy={busy} apply={action => { void perform(action); }}/>
              <BenchBoundary key={kit.scene.id}>
                <Suspense fallback={<div className="bench-loading" role="status"><span className="bench-skeleton" aria-hidden="true"><i/><i/><i/></span>Assembling the three-dimensional view…</div>}>
                  <Bench scene={kit.scene} signals={kit.observation.signals} view={view} actionCue={actionCue} expanded={expanded}
                    activePart={pickedPart ?? lastPart} canInteract={!kit.observation.solved && !busy}
                    onPick={partId => {
                      const actions = kit.scene.actions.filter(a => a.partId === partId);
                      if (actions.length === 1) void perform(actions[0]);
                      else if (actions.length > 1) setPickedPart(partId);
                    }}/>
                </Suspense>
              </BenchBoundary>
              <div key={`reveal-${kit.scene.id}`} className="stage-reveal" aria-hidden="true"/>
            </div>
          </div>
        </section>

        <ActionDock game={kit} busy={busy} selectedPart={pickedPart ?? lastPart}
          apply={action => { void perform(action); }}
          reset={() => { void mutate('reset').then(ok => { if (ok) { setLastPart(null); setPickedPart(null); setActionCue(undefined); } }); }}
          hint={() => { recordTally(snapshot.experience ? 'escape' : 'machine','hints'); void mutate('hint'); }}/>
        <Walkthrough view={view} sound={sound} extra={kit.howToPlay}/>
      </div>
      </>}/>
    </main> : <main className="wrap loading-page" id="objective" tabIndex={-1}><div className="blank-stage">
      <span className="brand-mark"><Icon name={error ? 'alert' : 'brand'}/></span>
      <h1>{error ? 'Workbench unavailable' : 'Preparing the workbench'}</h1>
      <p role="status">{error || 'Setting up your first machine.'}</p>
      {error && <button className="primary" onClick={() => { void connect(); }} disabled={!!busy}><Icon name="retry"/>Try again</button>}
    </div></main>}
    {kit && snapshot && panel && <PlayDialog key={panel} title={{start:'Puzzle Start',journal:'Journal',settings:'Settings',map:'Puzzle map'}[panel]} onClose={closePanel}>
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {panel === 'start' && <PuzzleStart busy={!!busy} live={snapshot?.mode === 'live'} start={profile => { void startPuzzle(profile); }} skip={closePanel}/>}
      {panel === 'journal' && <><Evidence game={kit}/><PartReadout game={kit}/></>}
      {panel === 'map' && <PuzzleMap completed={completions}/>}
      {panel === 'settings' && <>
        <label className="setting-row">Camera view
          <select value={view} onChange={event => changeView(event.target.value as CameraView)}>
            <option value="tabletop">Tabletop</option><option value="first-person">First person</option>
          </select>
        </label>
        <label className="setting-row">Sound effects
          <input type="checkbox" checked={sound} onChange={toggleSound}/>
        </label>
        <NextPreferences snapshot={snapshot} busy={busy} {...preferences}/>
        <button type="button" className="quiet" onClick={() => setPanel('start')}><Icon name="retry"/> Take Puzzle Start again</button>
      </>}
    </PlayDialog>}
    {error && kit && !panel && <div className="error-alert"><Icon name="alert"/><div role="alert">{error}</div>
      <button className="quiet" onClick={() => { void connect(); }} disabled={!!busy}>Reconnect</button>
      <button className="icon-only" aria-label="Dismiss message" onClick={clearError}><Icon name="close"/></button>
    </div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
