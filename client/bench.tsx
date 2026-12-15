import { useLayoutEffect, useRef, useState } from 'react';
import type { Scene } from '../shared/public.ts';
import { BenchFallback } from './bench-fallback.tsx';
import { drawMachine, type BenchActionCue, type BenchView } from './machine.ts';

type Props = {
  scene: Scene;
  signals: Record<string, number>;
  activePart: string | null;
  canInteract: boolean;
  view?: BenchView;
  actionCue?: BenchActionCue;
  expanded?: boolean;
  onPick: (id: string) => void;
};

export default function Bench(props: Props) {
  const { scene, signals, activePart, canInteract, view = 'tabletop', actionCue, expanded = false } = props;
  const [failed, setFailed] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLDivElement>());
  const anchors = useRef(new Map<string, HTMLDivElement>());
  const rendered = useRef<ReturnType<typeof drawMachine> | null>(null);
  const onPick = useRef(props.onPick);
  const interactiveParts = new Set(scene.actions.map(action => action.partId));
  onPick.current = props.onPick;

  useLayoutEffect(() => {
    const host = container.current;
    const target = canvas.current;
    if (failed || !host || !target) return;
    const lost = (event: Event) => { event.preventDefault(); setFailed(true); };
    target.addEventListener('webglcontextlost', lost);
    try {
      rendered.current = drawMachine({
        scene, container: host, canvas: target, labels: labels.current, anchors: anchors.current, onPick: id => onPick.current(id),
      });
    } catch {
      setFailed(true);
    }
    return () => {
      target.removeEventListener('webglcontextlost', lost);
      rendered.current?.dispose();
      rendered.current = null;
    };
  // A station gets one renderer. Updates to signals are rendered without rebuilding geometry.
  }, [scene.id, failed]);

  useLayoutEffect(() => { rendered.current?.setView(view); }, [scene.id, view]);
  useLayoutEffect(() => { rendered.current?.setExpanded(expanded); }, [scene.id, expanded]);
  useLayoutEffect(() => { rendered.current?.update(signals, activePart, canInteract, actionCue); }, [signals, activePart, canInteract, actionCue]);

  if (failed) return <BenchFallback/>;
  return (
    <div className="bench" data-view={view} data-expanded={expanded} ref={container} aria-hidden="true">
      <canvas className="bench-canvas" ref={canvas}/>
      <div className="projected-labels">
        {scene.parts.map(part => <div className="projected-label" data-interactive={interactiveParts.has(part.id)} key={part.id}
          ref={node => { if (node) labels.current.set(part.id, node); else labels.current.delete(part.id); }}>
          <strong>{part.label}</strong>
        </div>)}
        {scene.actions.filter((action, index, all) => all.findIndex(a => a.partId === action.partId) === index).map(action =>
          <div className="pick-anchor" data-pick-anchor={action.partId} key={action.partId}
            ref={node => { if (node) anchors.current.set(action.partId, node); else anchors.current.delete(action.partId); }}/>)}
      </div>
    </div>
  );
}
