import { useEffect, useRef, useState } from 'react';
import type { Difficulty, MechanicPreference, PuzzleProfile } from '../shared/public.ts';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

export const puzzleTypes: Record<MechanicPreference, {label: string; description: string; icon: IconName}> = {
  mix: {label:'Mix',description:'Get a different kind of puzzle each round.',icon:'spark'},
  sequence: {label:'Sequence',description:'Figure out which controls to use and in what order.',icon:'button'},
  routing: {label:'Routing',description:'Change the path a shuttle or signal takes through the machine.',icon:'wire'},
  hybrid: {label:'Hybrid',description:'Work out both the route and when to use the controls.',icon:'lever'},
  balance: {label:'Balance',description:'Raise and lower a reading until the machine can finish safely.',icon:'target'},
};

export const difficultyGuide: Record<Difficulty,string> = {
  easy:'One relationship to discover. Usually 2–3 moves on a clean run.',
  medium:'A state change alters how one control works. Usually 3–5 moves.',
  hard:'Connect two clues and recover from a plausible wrong turn. Usually 4–8 moves.',
  expert:'Test competing explanations across several states. Longer bank puzzles take 10 or more moves.',
};

const profileKey = 'underlock-puzzle-profile';
const challenges = {
  guided: {label:'Warm me up',description:'Start with a short machine and a clear first experiment.'},
  balanced: {label:'Give me a twist',description:'Start with a familiar mechanism that changes halfway through.'},
  expert: {label:'Make me think',description:difficultyGuide.hard},
  master: {label:'Expert challenge',description:difficultyGuide.expert},
} as const;

export function readPuzzleProfile(): PuzzleProfile | 'skip' | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(profileKey) ?? 'null');
    if (saved === 'skip') return saved;
    if (saved && Object.hasOwn(puzzleTypes,saved.mechanic) && Object.hasOwn(challenges,saved.pace)) {
      return {mechanic:saved.mechanic,pace:saved.pace};
    }
  } catch { /* The quiz remains usable when storage is unavailable. */ }
}

export function savePuzzleProfile(profile: PuzzleProfile | 'skip') {
  try { localStorage.setItem(profileKey,JSON.stringify(profile)); } catch { /* Retain the choice for this visit. */ }
}

export function PuzzleStart({busy, start, skip}: {busy: boolean; start: (profile: PuzzleProfile) => void; skip: () => void}) {
  const [mechanic,setMechanic] = useState<MechanicPreference>();
  const [pace,setPace] = useState<PuzzleProfile['pace']>();
  const title = useRef<HTMLHeadingElement>(null);
  const step = mechanic ? 2 : 1;
  useEffect(() => { title.current?.focus(); }, [step]);

  return <form className="puzzle-start" onSubmit={event => {
    event.preventDefault();
    if (!busy && mechanic && pace) start({mechanic,pace});
  }}>
    {step === 1 && <>
      <h3 ref={title} tabIndex={-1}>What sounds fun?</h3>
      <p>Pick a type to guide your first puzzle and future recommendations.</p>
      <div className="quiz-choices">
        {(Object.entries(puzzleTypes) as [MechanicPreference, typeof puzzleTypes[MechanicPreference]][]).map(([id,type]) =>
          <button type="button" key={id} onClick={() => setMechanic(id)}>
            <Icon name={type.icon}/><span><strong>{type.label}</strong><span>{type.description}</span></span>
          </button>)}
      </div>
    </>}
    {step === 2 && <>
      <h3 ref={title} tabIndex={-1}>How hard should we start?</h3>
      <p>Choose your starting challenge. Later recommendations adapt as you solve puzzles.</p>
      <div className="quiz-choices">
        {(Object.entries(challenges) as [PuzzleProfile['pace'], typeof challenges[PuzzleProfile['pace']]][]).map(([id,choice]) =>
          <button type="button" key={id} aria-pressed={pace === id} onClick={() => setPace(id)}>
            <span><strong>{choice.label}</strong><span>{choice.description}</span></span>
          </button>)}
      </div>
      <button type="submit" className="primary quiz-start" disabled={busy || !pace}>Start puzzle<Icon name="arrow"/></button>
    </>}
    <div className="quiz-progress">
      <span className="micro">Step {step} of 2</span>
      {step > 1 && <button type="button" className="quiet" disabled={busy}
        onClick={() => setMechanic(undefined)}>Back</button>}
      <button type="button" className="quiet" disabled={busy} onClick={skip}>Skip setup</button>
    </div>
  </form>;
}
