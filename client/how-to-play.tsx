import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { howToPlay, isFirstView, markSeen, parseSeen, seenKey, type HowToType } from './how-to-play-data.ts';
import './how-to-play.css';

function readSeen(): HowToType[] {
  try { return parseSeen(localStorage.getItem(seenKey)); } catch { return []; }
}

/** The shared template text for a type, with an optional AI-written line that the server already sanitised. */
export function HowToPlayBody({ type, live = false, extra }: { type: HowToType; live?: boolean; extra?: string }) {
  const { summary, bullets } = howToPlay(type, live);
  return <div className="how-to-body">
    <p>{summary}</p>
    <ul>{bullets.map(line => <li key={line}>{line}</li>)}</ul>
    {extra && <p className="how-to-extra">{extra}</p>}
  </div>;
}

/** A collapsible "How to play" for one board. Open the first time a type is seen, closed afterwards; the choice is remembered per type. */
export function HowToPlay({ type, live = false, extra }: { type: HowToType; live?: boolean; extra?: string }) {
  const [open, setOpen] = useState(() => isFirstView(readSeen(), type));
  useEffect(() => {
    try { localStorage.setItem(seenKey, JSON.stringify(markSeen(readSeen(), type))); } catch { /* The panel still works for this visit. */ }
  }, [type]);
  return <details className="how-to-play" data-type={type} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span>How to play</span><Icon name="chevron"/></summary>
    <HowToPlayBody type={type} live={live} extra={extra}/>
  </details>;
}
