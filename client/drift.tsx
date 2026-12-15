import { useCallback, useEffect, useRef, useState } from 'react';
import { echoSteeringReversed, moveDrift, routeDrift, startDrift, type DriftBoard, type DriftDirection, type DriftState } from '../shared/drift.ts';
import { CompletionNotice } from './puzzle-progress.tsx';
import './drift.css';

const arrows: Record<DriftDirection, string> = { up: '↑', down: '↓', left: '←', right: '→' };
const keys: Record<string, DriftDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
type Point = { x: number; y: number };

/** A self-contained, keyboard and touch playable view of the shared drift engine. */
export function DriftCourier({ board, onNew, onComplete }: { board: DriftBoard; onNew: () => void; onComplete: () => void }) {
  const [state, setState] = useState(() => startDrift(board));
  const [position, setPosition] = useState<Point>(() => startDrift(board));
  const [history, setHistory] = useState<DriftState[]>([]);
  const [trail, setTrail] = useState<Point[]>([]);
  const [moving, setMoving] = useState(false);
  const [hint, setHint] = useState('');
  const [completionDismissed,setCompletionDismissed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef(state);
  const movingRef = useRef(false);
  const columns = Math.max(...board.rows.map(row => row.length), 1);
  const rows = board.rows.length;
  const variant = board.variant ?? 'glide';
  const reversed = echoSteeringReversed(board, state.collected);
  const phase = state.phase ?? 0;
  const modeStatus = variant === 'switchback' ? `Switch: ${phase % 2 === 0 ? 'amber gates open, blue gates closed' : 'blue gates open, amber gates closed'}.` : variant === 'echo' ? `Horizontal controls ${reversed ? 'reversed: left moves right and right moves left' : 'normal: left moves left and right moves right'}.` : '';

  useEffect(() => { if (state.solved && !moving) onComplete(); },[state.solved,moving,onComplete]);

  const stopAnimation = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    movingRef.current = false;
    setMoving(false);
  }, []);

  useEffect(() => {
    stopAnimation();
    const initial = startDrift(board);
    stateRef.current = initial;
    setState(initial); setPosition(initial); setHistory([]); setTrail([]); setHint(''); setCompletionDismissed(false);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [board, stopAnimation]);

  const move = useCallback((direction: DriftDirection) => {
    if (movingRef.current || stateRef.current.solved) return;
    const previous = stateRef.current;
    const result = moveDrift(board, previous, direction);
    if (result.state.x === previous.x && result.state.y === previous.y && result.state.collected === previous.collected) {
      setHint('That way is blocked. Try another direction.');
      return;
    }
    setHistory(items => [...items, previous]);
    setHint('');
    stateRef.current = result.state;
    setState(result.state);
    setTrail(result.trail);
    const points = result.trail.filter(point => point.x !== previous.x || point.y !== previous.y);
    if (!points.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPosition(result.state);
      return;
    }
    movingRef.current = true; setMoving(true);
    let index = 0;
    const advance = () => {
      setPosition(points[index]);
      index += 1;
      if (index < points.length) timer.current = setTimeout(advance, 110);
      else timer.current = setTimeout(() => { movingRef.current = false; setMoving(false); timer.current = null; }, 110);
    };
    advance();
  }, [board]);

  function restore(next: DriftState) {
    stopAnimation(); stateRef.current = next; setState(next); setPosition(next); setTrail([]); setHint(''); setCompletionDismissed(false);
  }
  function undo() {
    const previous = history.at(-1);
    if (previous) { restore(previous); setHistory(items => items.slice(0, -1)); }
  }
  function reset() { restore(startDrift(board)); setHistory([]); }
  function showHint() {
    const route = routeDrift(board, stateRef.current);
    setHint(route?.length ? `Try ${variant === 'glide' ? 'sliding' : 'pressing'} ${route[0]} ${arrows[route[0]]}.` : 'No route from here. Try undo or reset.');
  }
  const tiles = board.rows.flatMap((row, y) => [...row].map((tile, x) => ({ tile, x, y })));
  return <section className={`drift drift-${variant}`} aria-label={variant === 'glide' ? 'Drift Courier puzzle' : variant === 'switchback' ? 'Switchback puzzle' : 'Echo puzzle'} onKeyDown={event => {
    const direction = keys[event.key];
    if (!direction || event.repeat) return;
    event.preventDefault();
    move(direction);
  }}>
    <div className="drift-heading"><div><p className="drift-kicker">{variant === 'switchback' ? 'Switchback Courier' : variant === 'echo' ? 'Echo Courier' : 'Drift Courier'}</p><h1 className="active-board-title" tabIndex={-1}>{board.title}</h1><p>{variant === 'switchback' ? 'Collect both beacons, then reach the exit. Move one tile at a time; stepping on + swaps which gate color is open.' : variant === 'echo' ? 'Collect both beacons, then reach the exit. The first beacon swaps left and right. The second restores normal steering.' : 'Collect both beacons, then reach the exit. Each push sends you sliding until a wall, closed gate, or brake stops you.'}</p></div><div className="drift-score" aria-label={`${history.length} moves`}><span>Moves</span><strong>{String(history.length).padStart(2, '0')}</strong></div></div>
    <div className="drift-layout"><div className="drift-rink-wrap">
      <div className="drift-rink" role="img" aria-label={`Courier at column ${state.x + 1}, row ${state.y + 1}. ${state.collected & 1 ? 'Amber beacon collected.' : 'Amber beacon available.'} ${state.collected & 2 ? 'Blue beacon collected.' : 'Blue beacon available.'} ${modeStatus}`} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)`, aspectRatio: `${columns} / ${rows}` }}>
        {tiles.map(({tile, x, y}) => {
          const collected = tile === 'a' ? !!(state.collected & 1) : tile === 'b' ? !!(state.collected & 2) : false;
          const open = variant === 'switchback' ? (tile === 'A' ? phase % 2 === 0 : tile === 'B' ? phase % 2 !== 0 : false) : (tile === 'A' ? !!(state.collected & 1) : tile === 'B' ? !!(state.collected & 2) : false);
          const inTrail = trail.some(point => point.x === x && point.y === y);
          return <div key={`${x}-${y}`} className={`drift-tile drift-tile-${tile === '#' ? 'wall' : tile === '+' ? 'brake' : tile === '.' ? 'ice' : tile.toLowerCase()} ${collected ? 'is-collected' : ''} ${open ? 'is-open' : ''} ${inTrail ? 'in-trail' : ''}`} style={{ gridColumn: x + 1, gridRow: y + 1 }} aria-hidden="true">
            {(tile === 'a' || tile === 'b') && !collected && <span className="drift-beacon">✦</span>}{(tile === 'A' || tile === 'B') && <span className="drift-gate">{open ? '·' : 'Ⅱ'}</span>}{tile === '+' && <span className="drift-brake-mark">+</span>}{tile === 'E' && <span className="drift-exit-mark">↗</span>}{tile === 'S' && <span className="drift-start-mark">●</span>}
          </div>;
        })}
        <div className="drift-courier" style={{ left: `${(position.x + .5) / columns * 100}%`, top: `${(position.y + .5) / rows * 100}%`, width: `${76 / columns}%` }} aria-hidden="true"><span /></div>
      </div></div>
      <aside className="drift-side"><div className="drift-side-heading"><h2>Beacons</h2><p>{variant === 'switchback' ? 'Switches alternate the open gate color.' : 'Each beacon opens its matching gate.'}</p></div>
        <div className="drift-progress"><div className={state.collected & 1 ? 'done' : ''}><i className="amber">✦</i><span>Amber beacon</span><strong>{state.collected & 1 ? 'Collected' : 'Find it'}</strong></div><div className={state.collected & 2 ? 'done' : ''}><i className="blue">✦</i><span>Blue beacon</span><strong>{state.collected & 2 ? 'Collected' : 'Find it'}</strong></div></div>
        {modeStatus && <p className="drift-mode-status" role="status">{modeStatus}</p>}
        <div className="drift-legend"><span><b>+</b> {variant === 'switchback' ? 'Switch swaps open gates' : variant === 'echo' ? 'Plain floor' : 'Brake stops your slide'}</span><span><b>Ⅱ</b> {variant === 'switchback' ? 'Only one gate color open' : 'Gates match beacon colors'}</span><span><b>↗</b> Exit after both beacons</span></div>
        <div className="drift-controls-label">{reversed ? 'STEERING REVERSED' : 'STEER'} <span>Arrow keys or buttons</span></div>
        <div className="drift-pad" aria-label="Movement controls">
          {(['up', 'left', 'down', 'right'] as const).map(direction => {
            const flipped = reversed && (direction === 'left' || direction === 'right');
            const outcome = flipped ? (direction === 'left' ? 'right' : 'left') : direction;
            const label = flipped ? `${direction === 'left' ? 'Left' : 'Right'} arrow moves ${outcome}` : `${variant === 'glide' ? 'Slide' : 'Move'} ${direction}`;
            return <button key={direction} type="button" className={direction} aria-label={label} disabled={moving || state.solved} onClick={() => move(direction)}>
              {arrows[direction]}{flipped && <small className="drift-arrow-outcome">{outcome}</small>}
            </button>;
          })}
        </div>
        <div className="drift-actions"><button type="button" disabled={!history.length || moving} onClick={undo}>Undo</button><button type="button" disabled={moving} onClick={reset}>Reset</button><button type="button" disabled={moving || state.solved} onClick={showHint}>Next move hint</button></div><p className="drift-feedback" role="status">{state.solved && !moving ? 'Delivery complete! Both beacons are home.' : hint}</p>
      </aside></div>
    {state.solved && !moving && !completionDismissed && <CompletionNotice detail="Both beacons reached the exit." actionLabel="Another puzzle" onAction={onNew} onDismiss={() => setCompletionDismissed(true)}/>}
  </section>;
}
