import { useEffect, useRef, useState } from 'react';
import type { Difficulty, PuzzleFormat, PuzzleLevel, PuzzleProfile } from '../shared/public.ts';
import { Icon } from './icons.tsx';
import { formatInfo, machineTypes } from './puzzle-types.ts';
import { buildProfile, favouriteOptions, levelLabel, levels, quizQuestions, scoreQuiz, type Favourite, type QuizAnswer } from './quiz-data.ts';

export const difficultyGuide: Record<Difficulty,string> = {
  easy:'One relationship to discover. Usually 2–3 moves on a clean run.',
  medium:'A state change alters how one control works. Usually 3–5 moves.',
  hard:'Connect two clues and recover from a plausible wrong turn. Usually 4–8 moves.',
  expert:'Test competing explanations across several states. Longer bank puzzles take 10 or more moves.',
};

const profileKey = 'underlock-puzzle-profile';
const paces = ['guided','balanced','expert','master'] as const;
const formats = Object.keys(formatInfo) as PuzzleFormat[];

export function readPuzzleProfile(): PuzzleProfile | 'skip' | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(profileKey) ?? 'null');
    if (saved === 'skip') return saved;
    if (saved && Object.hasOwn(machineTypes,saved.mechanic) && paces.includes(saved.pace)) {
      // Profiles saved before the quiz only have mechanic and pace.
      const profile: PuzzleProfile = {mechanic:saved.mechanic,pace:saved.pace};
      if (formats.includes(saved.format)) profile.format = saved.format;
      if (levels.some(level => level.id === saved.level)) profile.level = saved.level;
      return profile;
    }
  } catch { /* The quiz remains usable when storage is unavailable. */ }
}

export function savePuzzleProfile(profile: PuzzleProfile | 'skip') {
  try { localStorage.setItem(profileKey,JSON.stringify(profile)); } catch { /* Retain the choice for this visit. */ }
}

const total = quizQuestions.length + 1;

function IceBoard({rows}: {rows: readonly string[]}) {
  const label = rows.map((row,index) => `Row ${index + 1}: ${[...row].map(cell =>
    cell === 'S' ? 'ball' : cell === '*' ? 'star' : cell === '#' ? 'wall' : 'empty').join(', ')}.`).join(' ');
  return <div className="quiz-ice" role="img" aria-label={label}>
    {rows.flatMap((row,r) => [...row].map((cell,c) =>
      <span key={`${r}${c}`} className={cell === '#' ? 'is-wall' : undefined} aria-hidden="true">{cell === 'S' ? '●' : cell === '*' ? '★' : ''}</span>))}
  </div>;
}

export function PuzzleStart({busy, live, start, skip}: {busy: boolean; live: boolean; start: (profile: PuzzleProfile) => void; skip: () => void}) {
  const [index,setIndex] = useState(0);
  const [answers,setAnswers] = useState<QuizAnswer[]>([]);
  const [picked,setPicked] = useState<number>();
  const [favourite,setFavourite] = useState<Favourite>();
  const [changing,setChanging] = useState(false);
  const [format,setFormat] = useState<PuzzleFormat>();
  const [level,setLevel] = useState<PuzzleLevel>();
  const title = useRef<HTMLHeadingElement>(null);
  const shownAt = useRef(performance.now());
  useEffect(() => { shownAt.current = performance.now(); title.current?.focus(); }, [index]);

  const question = quizQuestions[index];
  const done = index >= total;
  const result = done ? scoreQuiz(answers,favourite) : undefined;
  const chosenFormat = format ?? result?.format;
  const chosenLevel = level ?? result?.level;

  function answer(choice: number) {
    if (picked !== undefined || !question) return;
    setPicked(choice);
    setAnswers(previous => [...previous,{correct:choice === question.answer,ms:performance.now() - shownAt.current,category:question.category}]);
  }
  function next() { setPicked(undefined); setIndex(value => value + 1); }
  function choose(id: Favourite) { setFavourite(id); setIndex(total); }

  return <form className="puzzle-start" onSubmit={event => {
    event.preventDefault();
    if (!busy && done && chosenFormat && chosenLevel) start(buildProfile(chosenFormat,chosenLevel));
  }}>
    {!done && <p className="quiz-count">Question {index + 1} of {total}</p>}
    {question && <>
      <h3 ref={title} tabIndex={-1}>{question.prompt}</h3>
      {question.board && <IceBoard rows={question.board}/>}
      <div className="quiz-choices" role="group" aria-label="Answers">
        {question.options.map((option,choice) => <button type="button" key={option} disabled={picked !== undefined}
          aria-pressed={picked === choice} className={picked !== undefined && choice === question.answer ? 'is-answer' : undefined}
          onClick={() => answer(choice)}>{option}</button>)}
      </div>
      <div className="quiz-feedback" role="status" aria-live="polite">
        {picked !== undefined && <p><strong>{picked === question.answer ? 'Right.' : 'Not quite.'}</strong> {question.why}</p>}
      </div>
      {picked !== undefined && <button type="button" className="primary quiz-next" onClick={next}>Next question<Icon name="arrow"/></button>}
    </>}
    {index === quizQuestions.length && <>
      <h3 ref={title} tabIndex={-1}>Which sounds most fun?</h3>
      <div className="quiz-choices" role="group" aria-label="Favourites">
        {favouriteOptions.map(option => <button type="button" key={option.id} onClick={() => choose(option.id)}>{option.label}</button>)}
      </div>
    </>}
    {result && chosenFormat && chosenLevel && <>
      <h3 ref={title} tabIndex={-1}>Your starting point</h3>
      <p className="quiz-result">You solved {result.correct} of {quizQuestions.length}. We’ll start you at {levelLabel(chosenLevel)} with {formatInfo[chosenFormat].plural}.
        {' '}<button type="button" className="quiet quiz-change" aria-expanded={changing} onClick={() => setChanging(value => !value)}>Change</button></p>
      {changing && <div className="quiz-change-fields">
        <label className="setting-row">Level
          <select value={chosenLevel} onChange={event => setLevel(event.target.value as PuzzleLevel)}>
            {levels.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="setting-row">Puzzle type
          <select value={chosenFormat} onChange={event => setFormat(event.target.value as PuzzleFormat)}>
            {formats.map(id => <option key={id} value={id}>{formatInfo[id].name}</option>)}
          </select>
        </label>
        <p className="setting-description">{formatInfo[chosenFormat].does} {formatInfo[chosenFormat].how}</p>
      </div>}
      <p className="quiz-note">{live ? 'An AI designs your puzzle when you press Start puzzle. This takes a few moments.' : 'AI design is off, so this opens a ready-made workshop puzzle.'}</p>
      <button type="submit" className="primary quiz-start" disabled={busy}>{busy ? 'Starting…' : 'Start puzzle'}<Icon name="arrow"/></button>
    </>}
    <div className="quiz-progress">
      <button type="button" className="quiet" disabled={busy} onClick={skip}>Skip setup</button>
    </div>
  </form>;
}
