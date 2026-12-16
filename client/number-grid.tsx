import { useState } from 'react';
import { CompletionNotice } from './puzzle-progress.tsx';
import { recordTally } from './play-tally.ts';
import './number-grid.css';

const boards = [
  [1,2,0,4, 0,4,1,0, 0,1,4,0, 4,0,0,1],
  [1,2,3,0, 3,0,0,2, 2,0,0,3, 0,3,2,0],
  [1,0,3,0, 0,4,0,2, 2,0,4,0, 0,3,0,1],
];
const digits = [1, 2, 3, 4];
const rowOf = (index: number) => Math.floor(index / 4);
const columnOf = (index: number) => index % 4;
function sharesUnit(a: number, b: number): boolean {
  return rowOf(a) === rowOf(b) || columnOf(a) === columnOf(b) ||
    (Math.floor(a / 8) === Math.floor(b / 8) && Math.floor(columnOf(a) / 2) === Math.floor(columnOf(b) / 2));
}

function candidates(cells: number[], index: number): number[] {
  return digits.filter(value=>!cells.some((cell, other)=>other !== index && cell === value && sharesUnit(index,other)));
}

function solve(initial: number[]): number[][] {
  const solutions: number[][] = [];
  const cells = [...initial];
  function visit() {
    if (solutions.length >= 2) return;
    const index = cells.indexOf(0);
    if (index < 0) { solutions.push([...cells]); return; }
    for (const value of candidates(cells,index)) {
      cells[index] = value;
      visit();
      cells[index] = 0;
    }
  }
  visit();
  return solutions;
}

const solutions = boards.map(board=>{
  const answers = solve(board);
  if (answers.length !== 1) throw new Error('Every Mini Sudoku grid must have one solution.');
  return answers[0];
});

export function NumberGrid({onComplete}: {onComplete:()=>void}) {
  const [boardIndex, setBoardIndex] = useState(0);
  const [cells, setCells] = useState(() => [...boards[0]]);
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [complete,setComplete] = useState(false);
  const board = boards[boardIndex];
  const solution = solutions[boardIndex];
  const conflicts = cells.map((value,index)=>value !== 0 && !candidates(cells,index).includes(value));
  function selectBoard(index: number) {
    setBoardIndex(index); setCells([...boards[index]]); setSelected(null); setMessage(''); setComplete(false);
  }
  function enter(value: number) {
    if (selected === null || board[selected]) return;
    setCells(previous => previous.map((cell, index) => index === selected ? value : cell));
    setMessage('');
    setComplete(false);
  }
  function check() {
    if (cells.every((value,index)=>value === solution[index])) {
      setMessage('Every row, column, and box is correct.');
      setComplete(true);
      onComplete();
    } else {
      setMessage(conflicts.some(Boolean) ? 'Highlighted cells repeat a number. Check their row, column, and box.' : 'No repeated numbers yet. Keep filling the empty cells.');
    }
  }
  const next = () => selectBoard((boardIndex + 1) % boards.length);
  function hint() {
    recordTally('sudoku','hints');
    const wrong = cells.findIndex((value,i)=>value !== 0 && value !== solution[i]);
    if (wrong >= 0) {
      setSelected(wrong);
      setMessage(`Recheck row ${rowOf(wrong) + 1}, column ${columnOf(wrong) + 1}. Clear its number to see what else fits.`);
      return;
    }
    const forced = cells.findIndex((value,i)=>value === 0 && candidates(cells,i).length === 1);
    const index = forced >= 0 ? forced : selected !== null && !cells[selected] ? selected : cells.indexOf(0);
    if (index < 0) { setMessage('Every cell matches the solution.'); return; }
    const available = candidates(cells,index);
    setSelected(index);
    setMessage(`Look at row ${rowOf(index) + 1}, column ${columnOf(index) + 1}. ${available.length === 1 ? `Only ${available[0]} fits` : `Try narrowing these options: ${available.join(', ')}`} using its row, column, and box.`);
  }
  return <section className="number-grid-game" aria-label="Number grid puzzle">
    <h1 tabIndex={-1}>The Number Garden</h1>
    <p>Fill every row, column, and 2 × 2 box with the numbers 1 through 4.</p>
    <div className="number-grid-layout">
      <div className="number-grid-board" role="group" aria-label="Number grid">
        {cells.map((value, index) => <button key={index} type="button"
          className={`number-grid-cell ${board[index] ? 'given' : ''} ${selected === index ? 'selected' : ''} ${conflicts[index] ? 'conflict' : ''}`}
          aria-label={`Row ${Math.floor(index / 4) + 1}, column ${index % 4 + 1}, ${value || 'empty'}${board[index] ? ', given' : ''}`}
          aria-pressed={selected === index} onClick={() => {setSelected(index); setMessage('');}}
          onKeyDown={event => {
            if (/^[1-4]$/.test(event.key)) { event.preventDefault(); enter(Number(event.key)); }
            if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); enter(0); }
          }}>{value || ''}</button>)}
      </div>
      <div className="number-grid-tools">
        <p>Select an empty cell, then choose a number or type 1–4.</p>
        <div className="number-grid-numbers">{digits.map(n => <button type="button" key={n} onClick={() => enter(n)} disabled={selected === null || !!board[selected]}>{n}</button>)}
          <button type="button" onClick={() => enter(0)} disabled={selected === null || !!board[selected]}>Clear</button></div>
        <div className="number-grid-actions">
          <button type="button" onClick={hint}>Hint</button>
          <button type="button" onClick={check}>Check grid</button>
          <button type="button" onClick={() => selectBoard(boardIndex)}>Reset</button>
          {!complete && <button type="button" onClick={next}>Another grid</button>}
        </div>
        <p role="status" className="number-grid-message">{message}</p>
      </div>
    </div>
    {complete && <CompletionNotice detail="Every row, column, and box is correct." actionLabel="Another grid" onAction={next} onDismiss={() => setComplete(false)}/>}
  </section>;
}

