import type { ReactNode } from 'react';

export type IconName = 'brand' | 'arrow' | 'plus' | 'retry' | 'hint' | 'target' | 'note' | 'spark' | 'wire' | 'check' | 'close' | 'pulse' | 'hand' | 'button' | 'lever' | 'slot' | 'token' | 'light' | 'gate' | 'chevron' | 'minus' | 'alert' | 'settings' | 'expand' | 'collapse';

const drawings: Record<IconName, ReactNode> = {
  brand: <><path d="m12 2 8.5 4.8v10.4L12 22l-8.5-4.8V6.8L12 2Z"/><path d="M12 16.5v-4m-3.4-2.4 3.4 2.4 3.4-2.4"/><circle cx="12" cy="7.6" r=".5" fill="currentColor"/></>,
  arrow: <><path d="M4 12h15m-6-6 6 6-6 6"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  minus: <path d="M5 12h14"/>,
  retry: <><path d="M4 11a8 8 0 1 1 2.4 6.4M4 5v6h6"/></>,
  hint: <><path d="M9 18v-2a6 6 0 1 1 6 0v2m-6 0h6m-5 3h4M12 2V1M2 8l2 1m18-1-2 1"/></>,
  target: <><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></>,
  note: <><path d="M7 3h10l3 3v15H4V3h3Zm2 6h6m-6 4h6m-6 4h4"/></>,
  spark: <><path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2Z"/></>,
  wire: <><path d="M5 5h14v14H5zm3 3 8 8m0-8-8 8"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  close: <path d="m5 5 14 14M19 5 5 19"/>,
  settings: <><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="17" r="2" fill="currentColor"/></>,
  expand: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>,
  collapse: <path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5"/>,
  pulse: <path d="M2 12h5l3-7 4 14 3-7h5"/>,
  hand: <><path d="M8 13V5a2 2 0 0 1 4 0v6l2-2 2 1 2 1 2 2v3l-3 5h-5l-6-6a2 2 0 0 1 2-2Z"/></>,
  button: <><rect x="4" y="7" width="16" height="10" rx="3"/><path d="M9 7V5h6v2M9 13h6"/></>,
  lever: <><path d="M6 20h12v-3H6zm6-3 4-9"/><circle cx="17" cy="5.5" r="2.5"/></>,
  slot: <><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 12h10"/></>,
  token: <><circle cx="12" cy="12" r="8"/><path d="m12 7 4 5-4 5-4-5 4-5Z"/></>,
  light: <><path d="M7 16V9a5 5 0 0 1 10 0v7M5 16h14v4H5zM10 9a2 2 0 0 1 2-2"/></>,
  gate: <><path d="M4 21V5h16v16M8 18V8h8v10m-4-10v10"/></>,
  chevron: <path d="m7 10 5 5 5-5"/>,
  alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5m0 4h.01"/></>,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg className={className} aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{drawings[name]}</svg>;
}
