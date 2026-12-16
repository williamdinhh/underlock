import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bumpTally,emptyTally,formatToType,levelApplies,levelFor,offlineTypes,parseTallyBook,playTypes,rankTypes,recommend} from '../client/next-for-you.ts';
import type {TallyBook} from '../client/next-for-you.ts';

test('bumpTally adds to one counter without touching the input and ignores bad input', () => {
  const book:TallyBook = {};
  const next = bumpTally(bumpTally(book,'logic','played'),'logic','ms',1500);
  assert.deepEqual(book,{});
  assert.equal(next.logic?.played,1);
  assert.equal(next.logic?.ms,1500);
  assert.equal(bumpTally(next,'teaser','played'),next);
  assert.equal(bumpTally(next,'logic','played',-3),next);
  assert.equal(bumpTally(next,'logic','played',Number.NaN),next);
  assert.equal(bumpTally(next,'logic','bogus' as never),next);
});

test('parseTallyBook keeps only known types and whole non-negative numbers', () => {
  assert.deepEqual(parseTallyBook(null),{});
  assert.deepEqual(parseTallyBook('nope'),{});
  assert.deepEqual(parseTallyBook('[1,2]'),{});
  const book = parseTallyBook(JSON.stringify({logic:{played:2.4,solved:'x',hints:-1,ms:5e12,extra:9},teaser:{played:9},liars:7}));
  assert.deepEqual(Object.keys(book),['logic']);
  assert.deepEqual(book.logic,{played:2,solved:0,hints:0,walkthrough:0,tutor:0,ms:1_000_000_000});
});

test('with no history the quiz favourite is recommended, then the first type', () => {
  assert.equal(recommend({},{live:true,profile:{format:'assembly-board',level:'hard'}}).type,'assembly');
  assert.equal(recommend({},{live:true}).type,'logic');
  assert.equal(recommend({},{live:true,profile:{format:'assembly-board',level:'hard'}}).level,'hard');
  assert.equal(recommend({},{live:true}).level,'expert');
});

test('a played and solved favourite hands the recommendation to a different type', () => {
  const profile = {format:'assembly-board',level:'expert'} as const;
  const first = recommend({},{live:true,profile});
  let book = bumpTally(bumpTally({},first.type,'played'),first.type,'solved');
  const second = recommend(book,{live:true,profile});
  assert.notEqual(second.type,first.type);
  book = bumpTally(bumpTally(book,second.type,'played'),second.type,'solved');
  const third = recommend(book,{live:true,profile});
  assert.notEqual(third.type,first.type);
  assert.notEqual(third.type,second.type);
});

test('a type is not recommended again just because it was started', () => {
  const book = bumpTally({},'logic','played');
  assert.notEqual(recommend(book,{live:true}).type,'logic');
});

test('Different one walks down the ranking and wraps, and the pick is deterministic', () => {
  const book = bumpTally(bumpTally({},'logic','played'),'liars','played');
  const picks = playTypes.map((_,offset) => recommend(book,{live:true,offset}).type);
  assert.equal(new Set(picks).size,playTypes.length);
  assert.equal(recommend(book,{live:true,offset:playTypes.length}).type,picks[0]);
  assert.deepEqual(rankTypes(book,{live:true}),rankTypes(book,{live:true}));
});

test('offline only recommends types that open without a model', () => {
  for (let offset = 0;offset < 8;offset++) {
    assert.ok(offlineTypes.includes(recommend({},{live:false,offset,profile:{format:'machine'}}).type));
  }
  assert.deepEqual(rankTypes({},{live:false}).map(item => item.type).sort(),[...offlineTypes].sort());
  assert.equal(rankTypes({},{live:true}).length,playTypes.length);
  assert.ok(!playTypes.includes('teaser' as never) && !playTypes.includes('trial' as never));
});

test('the level steps up after an easy solve and down after repeated misses', () => {
  const easy = {...emptyTally(),played:2,solved:2,hints:1,ms:5 * 60_000};
  assert.equal(levelFor(easy,'hard'),'expert');
  assert.equal(levelFor(easy,'master'),'master');
  assert.equal(levelFor({...easy,hints:6},'expert'),'expert');
  assert.equal(levelFor({...easy,ms:90 * 60_000},'expert'),'expert');
  const stuck = {...emptyTally(),played:2};
  assert.equal(levelFor(stuck,'expert'),'hard');
  assert.equal(levelFor(stuck,'hard'),'hard');
  assert.equal(levelFor(emptyTally(),'expert'),'expert');
});

test('the reason only claims what the tally shows', () => {
  assert.match(recommend({},{live:true,profile:{format:'logic-board'}}).reason,/quiz result/);
  assert.match(recommend({},{live:true}).reason,/not tried/);
  const solved = {logic:{...emptyTally(),played:1,solved:1,ms:60_000}};
  const again = recommend(solved,{live:true,offset:0});
  assert.doesNotMatch(again.reason,/solved this type/);
  const forced = recommend({...Object.fromEntries(playTypes.filter(t => t !== 'sudoku').map(t => [t,{...emptyTally(),played:3}])),sudoku:{...emptyTally(),played:1,solved:1,ms:1000}},{live:true});
  assert.equal(forced.type,'sudoku');
  assert.match(forced.reason,/another go/);
});

test('every quiz format maps to a recommendable type', () => {
  for (const type of Object.values(formatToType)) assert.ok(playTypes.includes(type));
});

test('a level is only shown or adjusted for types whose request carries one', () => {
  assert.deepEqual(Object.keys(levelApplies).sort(),[...playTypes].sort());
  assert.deepEqual(playTypes.filter(type => levelApplies[type]).sort(),['assembly','liars','logic','movement']);
  const crowd = Object.fromEntries(playTypes.map(t => [t,{...emptyTally(),played:3}]));
  const book:TallyBook = {...crowd,code:{...emptyTally(),played:1,solved:1,ms:60_000}};
  const code = recommend(book,{live:true,profile:{level:'hard'}});
  assert.equal(code.type,'code');
  assert.equal(code.appliesLevel,false);
  assert.equal(code.level,'hard');
  assert.doesNotMatch(code.reason,/level/);
  const logic = recommend({...crowd,logic:{...emptyTally(),played:1,solved:1,ms:60_000}},{live:true,profile:{level:'hard'}});
  assert.equal(logic.type,'logic');
  assert.equal(logic.appliesLevel,true);
  assert.equal(logic.level,'expert');
  assert.match(logic.reason,/level up/);
});
