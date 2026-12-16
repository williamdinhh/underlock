import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { HowToPlayBody } from './how-to-play.tsx';
import type { HowToType } from './how-to-play-data.ts';
import './riddle-ui.css';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Indices of the names a piece of clue text talks about (whole words, case-insensitive). */
export function mentionedIn(text: string, names: readonly string[]): number[] {
  const out: number[] = [];
  names.forEach((name, i) => { if (new RegExp(`(^|[^\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'iu').test(text)) out.push(i); });
  return out;
}

/** Close a popover on outside press or Escape. */
function useDismiss(open: boolean, close: () => void, root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const press = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener('mousedown', press);
    return () => document.removeEventListener('mousedown', press);
  }, [open, close, root]);
}

/** A cell that shows its value and opens a short list of the values still allowed. Arrow keys, Enter, Escape. */
export function ValuePicker({ label, value, options, disabled, className = '', onPick }: {
  label: string; value: string | null; options: { id: number; label: string }[]; disabled?: boolean; className?: string; onPick: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const close = () => setOpen(false);
  useDismiss(open, close, root);
  useEffect(() => {
    if (!open) return;
    const items = list.current?.querySelectorAll<HTMLElement>('[role=option]');
    (list.current?.querySelector<HTMLElement>('[aria-selected=true]') ?? items?.[0])?.focus();
  }, [open]);
  const show = () => {
    const rect = trigger.current?.getBoundingClientRect();
    setAlignEnd(!!rect && rect.left + 184 > window.innerWidth - 8);
    setOpen(true);
  };
  const choose = (id: number) => { setOpen(false); onPick(id); trigger.current?.focus(); };
  function key(event: KeyboardEvent<HTMLUListElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=option]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (event.key === 'Home') { event.preventDefault(); items[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); items.at(-1)?.focus(); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); (document.activeElement as HTMLElement | null)?.click(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    else if (event.key === 'Tab') setOpen(false);
  }
  return <div className={`pick ${className}`} ref={root}>
    <button type="button" ref={trigger} className="pick-cell" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} disabled={disabled}
      onClick={() => open ? close() : show()} onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); show(); } }}>
      <span className="visually-hidden">{label}: </span>{value ?? <span className="pick-empty" aria-hidden="true">+</span>}{value === null && <span className="visually-hidden">empty</span>}
    </button>
    {open && <ul id={listId} ref={list} role="listbox" aria-label={label} className={`pick-list${alignEnd ? ' end' : ''}`} onKeyDown={key}>
      {value !== null && <li role="option" aria-selected={false} tabIndex={-1} className="pick-clear" onClick={() => choose(-1)}>Clear</li>}
      {options.map(option => <li key={option.id} role="option" aria-selected={option.label === value} tabIndex={-1} onClick={() => choose(option.id)}>{option.label}</li>)}
    </ul>}
  </div>;
}

/** The story, tucked behind one small button so it only costs space when asked for. */
export function StoryButton({ story }: { story: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), root);
  return <div className="story" ref={root} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
    <button type="button" className="quiet" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>Story</button>
    {open && <div id={id} className="story-pop" role="region" aria-label="Story"><p>{story}</p></div>}
  </div>;
}

/** "How to play" for a riddle. A popover in the header row, so the board keeps its one-screen fit and the grid is never covered. */
export function HowToButton({ type, live, extra }: { type: HowToType; live?: boolean; extra?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), root);
  return <div className="story how-to-pop-root" ref={root} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
    <button type="button" className="quiet" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>How to play</button>
    {open && <div id={id} className="story-pop how-to-pop" role="region" aria-label="How to play"><HowToPlayBody type={type} live={live} extra={extra} /></div>}
  </div>;
}

/** Check, hint and clear results appear here, next to the buttons that cause them. */
export function Actions({ children, message, quota }: { children: ReactNode; message: string; quota: number | null }) {
  return <div className="riddle-actions">
    {children}
    <p className="riddle-message" role="status" key={message}>{message}</p>
    {quota !== null && <p className="riddle-quota">{quota} {quota === 1 ? 'check' : 'checks'} left</p>}
  </div>;
}
