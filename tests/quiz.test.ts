import assert from 'node:assert/strict';
import test from 'node:test';
import { houseOrders, iceBoard, levelFor, median, quizQuestions, scoreQuiz, slide, type QuizAnswer } from '../client/quiz-data.ts';

const byId = (id: string) => quizQuestions.find(question => question.id === id)!;
const correctOptions = (id: string, works: (option: string) => boolean) => byId(id).options.flatMap((option,index) => works(option) ? [index] : []);

function permutations<T>(items: readonly T[]): T[][] {
  return items.length < 2 ? [[...items]] : items.flatMap((item,index) =>
    permutations([...items.slice(0,index),...items.slice(index + 1)]).map(rest => [item,...rest]));
}

test('the sequence question has exactly one option that fits n(n+1)', () => {
  const works = (option: string) => Number(option) === 5 * 6;
  assert.deepEqual([2,6,12,20],[1,2,3,4].map(n => n * (n + 1)));
  assert.deepEqual(correctOptions('sequence',works),[byId('sequence').answer]);
});

test('only Ana tells the truth in the truth and lies question', () => {
  const consistent = [] as string[];
  for (const ana of [true,false]) for (const ben of [true,false]) {
    const anaClaim = !ben; // "Ben is a liar"
    const benClaim = ana === ben; // "Ana and I are the same type"
    if (anaClaim === ana && benClaim === ben) consistent.push(`${ana ? 'A' : ''}${ben ? 'B' : ''}`);
  }
  assert.deepEqual(consistent,['A']);
  assert.equal(byId('liars').options[byId('liars').answer],'Only Ana');
});

test('the house question has one answer and exactly one correct option', () => {
  const orders = permutations(houseOrders).filter(order => order.indexOf('Red') < order.indexOf('Blue') && order[1] === 'Green');
  assert.equal(orders.length,1);
  assert.deepEqual(correctOptions('houses',option => option === orders[0][1]),[byId('houses').answer]);
  // Without the end rule the middle house would be undetermined, so the clue is needed.
  assert.ok(permutations(houseOrders).filter(order => order.indexOf('Red') < order.indexOf('Blue')).some(order => order[1] !== 'Green'));
});

test('the secret number question has exactly one valid number and one correct option', () => {
  const valid = Array.from({length:20},(_,index) => index + 1).filter(n => n % 2 === 0 && n % 3 === 0 && n % 4 === 0 && n > 10);
  assert.deepEqual(valid,[12]);
  assert.deepEqual(correctOptions('secret',option => valid.includes(Number(option))),[byId('secret').answer]);
});

test('exactly one move sequence in the ice question reaches the star', () => {
  const rows = byId('ice').board!;
  assert.deepEqual(rows,iceBoard);
  const star = {row:rows.findIndex(line => line.includes('*')),col:rows.find(line => line.includes('*'))!.indexOf('*')};
  assert.deepEqual(correctOptions('ice',option => { const end = slide(rows,option); return end.row === star.row && end.col === star.col; }),[byId('ice').answer]);
});

test('every question has four options, a valid answer and a one-sentence explanation', () => {
  for (const question of quizQuestions) {
    assert.equal(question.options.length,4);
    assert.ok(question.answer >= 0 && question.answer < 4);
    assert.equal(new Set(question.options).size,4);
    assert.equal(question.why.split(/[.!?]\s/).length,1,question.id);
  }
});

const answer = (correct: boolean, seconds: number, category: QuizAnswer['category']): QuizAnswer => ({correct,ms:seconds * 1000,category});

test('level follows correct answers and median time', () => {
  assert.equal(levelFor(0,5000),'hard');
  assert.equal(levelFor(2,5000),'hard');
  assert.equal(levelFor(3,50000),'expert');
  assert.equal(levelFor(4,5000),'expert');
  assert.equal(levelFor(5,30000),'expert');
  assert.equal(levelFor(5,10000),'master');
  assert.equal(median([3,1,2]),2);
  assert.equal(median([4,1,2,3]),2.5);
});

test('scoring picks the favourite when it was solved or untested, else the fastest solved type', () => {
  const answers = [answer(true,9,'number'),answer(false,12,'lying'),answer(true,15,'grid'),answer(true,6,'code'),answer(true,8,'ice')];
  const liarsWrong = scoreQuiz(answers,'liars');
  assert.equal(liarsWrong.format,'code-board');
  assert.equal(liarsWrong.correct,4);
  assert.equal(liarsWrong.level,'expert');
  assert.equal(scoreQuiz(answers,'assembly').format,'assembly-board');
  assert.equal(scoreQuiz(answers,'ice').format,'drift-board');
  assert.equal(scoreQuiz(answers,'machine').profile.format,'machine');
  const none = scoreQuiz(answers.map(item => ({...item,correct:false})),'liars');
  assert.equal(none.format,'liars-board');
  assert.deepEqual(scoreQuiz(answers,'code').profile,{mechanic:'mix',pace:'master',format:'code-board',level:'expert'});
  assert.equal(scoreQuiz(answers.map(item => ({...item,correct:false})).slice(0,2)).profile.pace,'expert');
});
