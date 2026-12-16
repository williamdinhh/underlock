import type {AssemblyBoard,StudioDifficulty} from '../shared/challenge.ts';
import type {WalkState,WalkStep,Walkthrough} from '../shared/walkthrough.ts';
import {allPositions} from './assembly.ts';
import type {Rule} from './assembly.ts';
import {holds,indexValues} from './logic.ts';
import type {LogicPuzzle,LogicRule,RuleType} from './logic.ts';
import {referenced,truthOf} from './liars.ts';
import type {LiarsPuzzle} from './liars.ts';

/**
 * Deterministic solution walkthroughs. Everything here is template text driven by a replay of the solving
 * process; there are no model calls, and the output contains only plain text and states (never rule objects).
 * Builders run on the server only, after a hint or a solve.
 */

type Raw = WalkStep & {id:number;deps:number[]};
/** A walkthrough longer than this is cut short by the builders, so the consistency gate rejects such puzzles. */
export const MAX_STEPS = 90;

const cap = (s:string) => s ? s[0]!.toUpperCase() + s.slice(1) : s;
const joinOr = (xs:string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0,-1).join(', ')} or ${xs.at(-1)}`;
const joinAnd = (xs:string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0,-1).join(', ')} and ${xs.at(-1)}`;
const nums = (m:number,n:number) => {const r:number[] = [];for (let p = 0;p < n;p++) if (m >> p & 1) r.push(p);return r;};
const popc = (m:number) => nums(m,16).length;
const plural = (n:number,one:string,many:string) => n === 1 ? one : many;

/** Turn raw steps (with internal ids) into public steps whose dependsOn are indices of earlier steps. */
function finalize(raw:Raw[]):WalkStep[] {
  const index = new Map(raw.map((step,i) => [step.id,i]));
  return raw.map((step,i) => {
    const {id:_id,deps,...rest} = step;
    const dependsOn = [...new Set(deps)].map(d => index.get(d)).filter((d):d is number => d !== undefined && d < i).sort((a,b) => a - b);
    return {...rest,...(dependsOn.length ? {dependsOn} : {})};
  });
}

// ---------------------------------------------------------------------------------------------
// Logic grid
// ---------------------------------------------------------------------------------------------

type LS = {m:number[][];t:number[][]};
const cloneLS = (s:LS):LS => ({m:s.m.map(r => [...r]),t:s.t.map(r => [...r])});
type View = {nm:string[];ms:number[];n:number;axis:string};
type Cons = {f:string;p:string;c?:string};

const RANK:Record<RuleType,number> = {at:0,same:1,end:2,leftOf:3,between:4,either:5,before:6,adjacent:7,notAt:8,differ:9,notAdjacent:10};

/** What one clue means, in two phrasings: precise and everyday. */
function meaning(rule:LogicRule,nm:string[],axis:string,n:number):{f:string;p:string} {
  const [A,B,C] = nm;
  switch (rule.t) {
    case 'same': return {f:`${A} and ${B} are in the same ${axis}.`,p:`${A} and ${B} always come as a pair: wherever one is, the other is too.`};
    case 'differ': return {f:`${A} and ${B} are never in the same ${axis}.`,p:`Keep ${A} and ${B} apart: they must not share a ${axis}.`};
    case 'at': return {f:`${A} is in ${axis} ${rule.pos}.`,p:`This one is a straight answer: ${A} goes in ${axis} ${rule.pos}.`};
    case 'notAt': return {f:`${A} is not in ${axis} ${rule.pos}.`,p:`Cross ${axis} ${rule.pos} off ${A}'s list.`};
    case 'leftOf': return {f:`${A} is exactly one ${axis} to the left of ${B}, so ${B}'s number is ${A}'s number plus 1.`,p:`${A} and ${B} are neighbours with ${A} on the left, a left-right pair that always stays together.`};
    case 'before': return {f:`${A} is somewhere to the left of ${B}, so ${A}'s number is smaller than ${B}'s.`,p:`Walk along the row from the left: you meet ${A} before ${B}, though not necessarily right beside it.`};
    case 'adjacent': return {f:`${A} and ${B} are side by side, so their numbers differ by exactly 1.`,p:`${A} and ${B} are next-door neighbours, in either order.`};
    case 'notAdjacent': return {f:`${A} and ${B} are not side by side, so their numbers do not differ by exactly 1.`,p:`${A} and ${B} are not neighbours. They may share a ${axis} or sit far apart, but never right next to each other.`};
    case 'either': return {f:`${A} shares a ${axis} with ${B} or with ${C}, but not with both.`,p:`${A} is paired with exactly one of ${B} and ${C}: one or the other, never both.`};
    case 'between': return {f:`${A} lies strictly between ${B} and ${C}: one of them is somewhere to its left and the other somewhere to its right.`,p:`Picture ${B} and ${C} as bookends. ${A} stands somewhere in the gap between them.`};
    case 'end': return {f:`${A} is at one of the two ends of the row: ${axis} 1 or ${axis} ${n}.`,p:`${A} is at the edge of the row, on the far left or the far right.`};
  }
}

const WHY:Record<string,string[]> = {
  place:['A clue is true in the real answer. If a spot for an item breaks the clue no matter what else happens, that spot cannot be right, so we may cross it off.','Elimination: a possibility that contradicts a clue on its own can be removed without any guessing.'],
  pair:['A clue about two or three items must hold in every arrangement we keep. A spot that no allowed partner placement supports is unsupported, so it goes.','Consistency: every item\'s remaining spot needs at least one way to fit the clue together with the others.'],
  order:['Items that must be left of, right of or next to another item need a neighbouring spot to exist. If none of the possible neighbouring spots is still open, the spot is dead.','Support: a spot survives only if the clue could still be satisfied from it. If it could not, the spot is removed.'],
};
const FAMILY:Record<RuleType,string> = {at:'place',notAt:'place',end:'place',same:'pair',differ:'pair',either:'pair',leftOf:'order',before:'order',adjacent:'order',notAdjacent:'order',between:'order'};

/** The reason a single (item, spot) is impossible under a clue. Never mentions rule objects. */
function cons(rule:LogicRule,role:number,p:number,V:View):Cons {
  const {nm,ms,n,axis} = V;
  const X = nm[role]!;
  const oi = role === 0 ? 1 : 0;
  const o = nm[oi]!, om = ms[oi]!;
  const at = (q:number) => `${axis} ${q + 1}`;
  const where = (m:number) => `${axis} ${joinOr(nums(m,n).map(q => String(q + 1)))}`;
  switch (rule.t) {
    case 'at': return {f:`the clue fixes ${X} in ${at((rule.pos ?? 1) - 1)}, so every other ${axis} is out`,p:`the clue already says where ${X} lives, and it is not here`,c:`it would go against the clue, which puts ${X} in ${at((rule.pos ?? 1) - 1)}`};
    case 'notAt': return {f:`the clue says ${X} is not in ${at(p)}`,p:`the clue rules this spot out directly`,c:`it would break the clue, which says ${X} is not there`};
    case 'end': return {f:`${X} has to be at an end (${at(0)} or ${at(n - 1)}), and ${at(p)} is in the middle`,p:`${X} lives at the edge of the row, and this spot is in the middle`};
    case 'same': return {f:`${o} can only be in ${where(om)}, so it cannot be in ${at(p)}, and ${X} must share ${o}'s ${axis}`,p:`${X} and ${o} come as a pair, and ${o} cannot be here`,c:`${o} would have to be there as well, but ${o} can only be in ${where(om)}`};
    case 'differ': return {f:`${o} is certain to be in ${at(p)}, and ${X} must be somewhere different`,p:`${o} already has this spot and they cannot share`,c:`${X} would share a ${axis} with ${o}, which the clue forbids`};
    case 'leftOf': {
      if (role === 0) return p + 1 >= n ? {f:`${X} needs ${o} directly to its right, and ${at(p)} is the last one`,p:`there is no room on the right for ${o}`,c:`${o} would need ${axis} ${n + 1}, which does not exist`}
        : {f:`${X} here would put ${o} in ${at(p + 1)}, and ${o} can only be in ${where(om)}`,p:`${o} cannot be on the right-hand side of this spot`,c:`${o} would need ${at(p + 1)}, and ${o} cannot be there`};
      return p === 0 ? {f:`${X} needs ${o} directly to its left, and ${at(p)} is the first one`,p:`there is no room on the left for ${o}`,c:`${o} would need ${axis} 0, which does not exist`}
        : {f:`${X} here would need ${o} in ${at(p - 1)}, and ${o} can only be in ${where(om)}`,p:`${o} cannot be on the left-hand side of this spot`,c:`${o} would need ${at(p - 1)}, and ${o} cannot be there`};
    }
    case 'before': {
      if (role === 0) return p >= n - 1 ? {f:`nothing lies to the right of ${at(p)}, and ${X} needs ${o} further right`,p:`there is nowhere to the right for ${o}`}
        : {f:`${X} here would need ${o} somewhere to its right, but ${o} can only be in ${where(om)}, none of which is to the right of ${at(p)}`,p:`${o} has no room to the right of this spot`};
      return p === 0 ? {f:`nothing lies to the left of ${at(p)}, and ${X} needs ${o} further left`,p:`there is nowhere to the left for ${o}`}
        : {f:`${X} here would need ${o} somewhere to its left, but ${o} can only be in ${where(om)}, none of which is to the left of ${at(p)}`,p:`${o} has no room to the left of this spot`};
    }
    case 'adjacent': {
      const nb = [p - 1,p + 1].filter(q => q >= 0 && q < n);
      return {f:`${X} here would need ${o} in ${joinOr(nb.map(at))}, but ${o} can only be in ${where(om)}`,p:`${X} needs a neighbour and ${o} cannot be next door`,c:`${o} would have to be in ${joinOr(nb.map(at))}, and cannot`};
    }
    case 'notAdjacent': return {f:`every spot ${o} can still take (${where(om)}) is right next to ${at(p)}, so they would end up neighbours`,p:`${o} can only be next door to this spot`,c:`${X} and ${o} would be neighbours, which the clue forbids`};
    case 'either': {
      if (role === 0) {
        const hasB = ms[1]! >> p & 1, hasC = ms[2]! >> p & 1;
        return !hasB && !hasC ? {f:`${X} must share a ${axis} with ${nm[1]} or ${nm[2]}, and neither of them can be in ${at(p)}`,p:`${X} needs one of its two partners here, and neither can come`}
          : {f:`both ${nm[1]} and ${nm[2]} are certain to be in ${at(p)}, but ${X} may share with only one of them`,p:`both partners are stuck here, but ${X} may have only one`};
      }
      const third = nm[3 - role]!;
      return {f:`${X} here would need ${nm[0]} to be there without ${third}, or with ${third} but not ${X}, and the spots left for them do not allow it`,p:`the pairing ${nm[0]} needs cannot work out from this spot`};
    }
    case 'between': {
      if (role === 0) return p === 0 || p === n - 1 ? {f:`${X} needs one of ${nm[1]} and ${nm[2]} on each side, and ${at(p)} is at an end`,p:`${X} is stuck in the gap, and an end spot has no gap on one side`}
        : {f:`${X} here would need ${nm[1]} and ${nm[2]} on opposite sides, but they can only be in ${where(ms[1]!)} and ${where(ms[2]!)}, which does not allow that`,p:`the bookends cannot stand on both sides of this spot`};
      return {f:`${X} here would need ${nm[0]} strictly between it and ${nm[3 - role]}, and the spots left for them do not allow that`,p:`${nm[0]} cannot fit in the gap from this spot`};
    }
  }
}

type App = {keep:number[];rem:number[];empty:boolean;any:boolean};

export function buildLogicWalkthrough(puzzle:LogicPuzzle,_difficulty?:StudioDifficulty):Walkthrough {
  const n = puzzle.categories[0]!.values.length, k = puzzle.categories.length, axis = puzzle.axis;
  const index = indexValues(puzzle.categories);
  const clueItems = puzzle.clues.map(cl => [cl.rule.a,cl.rule.b,cl.rule.c].filter((x):x is string => x !== undefined).map(nm => index.get(nm.trim().toLowerCase())!));
  const clueNames = clueItems.map(its => its.map(([c,v]) => puzzle.categories[c]!.values[v]!));
  const scratch = puzzle.categories.map(c => new Array<number>(c.values.length).fill(-1));
  const sol = puzzle.categories.map((c,ci) => {const out = new Array<number>(c.values.length).fill(-1);puzzle.solution[ci]!.forEach((value,pos) => {out[value] = pos;});return out;});
  const full = (1 << n) - 1;
  const at = (q:number) => `${axis} ${q + 1}`;
  const where = (m:number) => `${axis} ${joinOr(nums(m,n).map(q => String(q + 1)))}`;
  const nameOf = (c:number,v:number) => puzzle.categories[c]!.values[v]!;
  let nextId = 0;
  const newId = () => nextId++;
  const work = puzzle.clues.map(() => 0);
  let whatIfs = 0;
  let firstClue = -1;

  const snap = (st:LS):WalkState => ({kind:'logic',possible:st.m.map(row => row.map(m => nums(m,n)))});

  const apply = (i:number,st:LS):App => {
    const rule = puzzle.clues[i]!.rule, its = clueItems[i]!;
    const keep = its.map(() => 0);
    const rec = (r:number,chosen:number[]) => {
      if (r === its.length) {
        its.forEach(([c,v],j) => {scratch[c]![v] = chosen[j]!;});
        if (holds(rule,index,scratch,n)) chosen.forEach((p,j) => {keep[j]! |= 1 << p;});
        its.forEach(([c,v]) => {scratch[c]![v] = -1;});
        return;
      }
      const [c,v] = its[r]!;
      for (const p of nums(st.m[c]![v]!,n)) {
        if (its.slice(0,r).some(([c2],j) => c2 === c && chosen[j] === p)) continue;
        chosen.push(p);rec(r + 1,chosen);chosen.pop();
      }
    };
    rec(0,[]);
    const rem = its.map(([c,v],r) => st.m[c]![v]! & ~keep[r]!);
    return {keep,rem,empty:keep.some(x => x === 0),any:rem.some(x => x !== 0)};
  };

  const leftText = (st:LS,items:[number,number][]) => {
    const parts = items.slice(0,4).map(([c,v]) => {const m = st.m[c]![v]!;return popc(m) === 1 ? `${nameOf(c,v)} is now certain (${where(m)})` : `${nameOf(c,v)} could still be in ${where(m)}`;});
    return `What is left: ${parts.join('; ')}${items.length > 4 ? '; and a few more' : ''}.`;
  };

  type Res = {ok:true}|{ok:false;clue?:number;lines:string[];deps:number[]};

  const clueStep = (i:number,st:LS,app:App):Raw => {
    const rule = puzzle.clues[i]!.rule, its = clueItems[i]!, id = newId();
    const V:View = {nm:clueNames[i]!,ms:its.map(([c,v]) => st.m[c]![v]!),n,axis};
    const deps = its.map(([c,v]) => st.t[c]![v]!).filter(d => d >= 0);
    const mean = meaning(rule,V.nm,axis,n);
    const lines:string[] = [`Clue ${i + 1} says: “${puzzle.clues[i]!.text}”`,`In ${axis} terms: ${mean.f}`];
    let first:{X:string;p:number;cc:Cons}|undefined;
    let total = 0;
    const removal:string[] = [];
    its.forEach((_,r) => {
      const rem = nums(app.rem[r]!,n);
      total += rem.length;
      const byReason = new Map<string,number[]>();
      rem.forEach(p => {
        const cc = cons(rule,r,p,V);
        first ??= {X:V.nm[r]!,p,cc};
        byReason.set(cc.f,[...(byReason.get(cc.f) ?? []),p]);
      });
      byReason.forEach((ps,f) => removal.push(`${V.nm[r]} cannot be in ${axis} ${joinOr(ps.map(q => String(q + 1)))}: ${f}.`));
    });
    lines.push(...removal.slice(0,5));
    if (removal.length > 5) lines.push(`${removal.length - 5} more spots fall away for similar reasons.`);
    const changed:[number,number][] = [], fixedNow:string[] = [];
    its.forEach(([c,v],r) => {
      if (app.rem[r]) {
        if (popc(st.m[c]![v]!) > 1 && popc(app.keep[r]!) === 1) fixedNow.push(`${V.nm[r]} can only be in ${at(Math.log2(app.keep[r]!))}`);
        st.m[c]![v] = app.keep[r]!;st.t[c]![v] = id;changed.push([c,v]);
      }
    });
    lines.push(leftText(st,changed));
    work[i]! += total;
    if (firstClue < 0) firstClue = i;
    const pinned = fixedNow.length ? fixedNow : [];
    const plain = `${mean.p} ${first ? `So ${first.X} cannot go in ${at(first.p)}: ${first.cc.p}.` : ''}${pinned.length ? ` That leaves ${pinned[0]!.split(' can only')[0]} with a single place.` : ''}`.trim();
    return {
      id,deps,kind:'deduce',clue:i + 1,
      title:pinned.length ? `Clue ${i + 1} pins down ${pinned[0]!.split(' can only')[0]}` : `Clue ${i + 1} narrows ${joinAnd(changed.slice(0,3).map(([c,v]) => nameOf(c,v)))}`,
      summary:pinned.length ? `${cap(pinned[0]!)}.` : `Clue ${i + 1} crosses off ${total} ${plural(total,'possibility','possibilities')} for ${joinAnd(changed.slice(0,3).map(([c,v]) => nameOf(c,v)))}.`,
      reasoning:lines,plain,
      why:WHY[FAMILY[rule.t]]![i % 2]!,
      ...(first ? {check:`If ${first.X} were in ${at(first.p)}, ${first.cc.c ?? `the clue could not hold: ${first.cc.f}`}.`} : {}),
      state:snap(st),
    };
  };

  const contradictionOfClue = (i:number,st:LS,app:App):Res => {
    const rule = puzzle.clues[i]!.rule, its = clueItems[i]!;
    const V:View = {nm:clueNames[i]!,ms:its.map(([c,v]) => st.m[c]![v]!),n,axis};
    const r = app.keep.findIndex(x => x === 0);
    const lines = [`Clue ${i + 1} says: “${puzzle.clues[i]!.text}”`,`In ${axis} terms: ${meaning(rule,V.nm,axis,n).f}`];
    nums(V.ms[r]!,n).slice(0,3).forEach(p => lines.push(`${V.nm[r]} in ${at(p)} fails: ${cons(rule,r,p,V).f}.`));
    lines.push(`${cap(V.nm[r]!)} has no spot left that works, so clue ${i + 1} cannot be satisfied.`);
    return {ok:false,clue:i + 1,lines,deps:its.map(([c,v]) => st.t[c]![v]!).filter(d => d >= 0)};
  };

  const propagate = (st:LS,out:Raw[]):Res => {
    for (let guard = 0;guard < 400;guard++) {
      // Impossible cells and spots nobody can take.
      for (let c = 0;c < k;c++) {
        for (let v = 0;v < n;v++) if (st.m[c]![v] === 0) return {ok:false,lines:[`${nameOf(c,v)} has no spot left at all.`],deps:[st.t[c]![v]!]};
        for (let p = 0;p < n;p++) if (!st.m[c]!.some(m => m >> p & 1)) {
          return {ok:false,lines:[`Every ${puzzle.categories[c]!.name} is ruled out of ${at(p)}, but each ${axis} must hold exactly one ${puzzle.categories[c]!.name}.`],deps:st.t[c]!.filter(d => d >= 0)};
        }
      }
      const apps = puzzle.clues.map((_,i) => apply(i,st));
      const bad = apps.findIndex(a => a.empty);
      if (bad >= 0) return contradictionOfClue(bad,st,apps[bad]!);
      // 1. A settled item takes its spot away from the rest of its category.
      for (let c = 0;c < k;c++) for (let v = 0;v < n;v++) {
        const m = st.m[c]![v]!;
        if (popc(m) !== 1) continue;
        const others = st.m[c]!.map((_,w) => w).filter(w => w !== v && (st.m[c]![w]! & m));
        if (!others.length) continue;
        const p = Math.log2(m), id = newId();
        const deps = [st.t[c]![v]!,...others.map(w => st.t[c]![w]!)].filter(d => d >= 0);
        const cat = puzzle.categories[c]!.name;
        if (others.some(w => st.m[c]![w] === m)) {
          return {ok:false,lines:[`${nameOf(c,v)} and ${nameOf(c,others.find(w => st.m[c]![w] === m)!)} are both certain to be in ${at(p)}, but a ${axis} holds only one ${cat}.`],deps};
        }
        others.forEach(w => {st.m[c]![w]! &= ~m;st.t[c]![w] = id;});
        const lines = [
          `${nameOf(c,v)} can only be in ${at(p)}.`,
          `Every ${axis} holds exactly one ${cat}, and ${at(p)} is now taken by ${nameOf(c,v)}.`,
          `So ${joinAnd(others.map(w => nameOf(c,w)))} cannot be in ${at(p)} either.`,
          leftText(st,others.map(w => [c,w] as [number,number])),
        ];
        out.push({id,deps,kind:'deduce',title:`${nameOf(c,v)} is settled: ${at(p)}`,
          summary:`${cap(at(p))} is taken by ${nameOf(c,v)}, so no other ${cat} can be there.`,reasoning:lines,
          plain:`Think of ${at(p)} as a seat with one place card for each ${cat}. ${nameOf(c,v)} already holds it, so ${joinAnd(others.map(w => nameOf(c,w)))} must look elsewhere.`,
          why:'Each category is a one-to-one match with the spots: no two items of the same category can share a spot, so a spot taken by one is unavailable to the others.',
          check:`Look along the ${cat} row: ${nameOf(c,v)} sits in ${at(p)}, so ${nameOf(c,others[0]!)} cannot also be in ${at(p)}.`,
          state:snap(st)});
        return propagate(st,out);
      }
      // 2. A clue that removes something. Prefer clues that settle an item, then easier clue types.
      let best = -1, bestScore = Infinity;
      apps.forEach((a,i) => {
        if (!a.any) return;
        const settles = clueItems[i]!.some(([c,v],r) => popc(st.m[c]![v]!) > 1 && popc(a.keep[r]!) === 1);
        const score = (settles ? 0 : 100) + RANK[puzzle.clues[i]!.rule.t] * 10 + i / 100;
        if (score < bestScore) {best = i;bestScore = score;}
      });
      if (best >= 0) {out.push(clueStep(best,st,apps[best]!));continue;}
      // 3. A spot only one item can still take.
      for (let c = 0;c < k;c++) for (let p = 0;p < n;p++) {
        const owners = st.m[c]!.map((_,v) => v).filter(v => st.m[c]![v]! >> p & 1);
        if (owners.length !== 1 || popc(st.m[c]![owners[0]!]!) === 1) continue;
        const v = owners[0]!, id = newId(), cat = puzzle.categories[c]!.name;
        const dropped = nums(st.m[c]![v]! & ~(1 << p),n);
        const deps = [...st.t[c]!,st.t[c]![v]!].filter(d => d >= 0);
        st.m[c]![v] = 1 << p;st.t[c]![v] = id;
        out.push({id,deps,kind:'deduce',title:`${cap(at(p))} must hold ${nameOf(c,v)}`,
          summary:`${nameOf(c,v)} is the only ${cat} that can still go in ${at(p)}, so it goes there.`,
          reasoning:[
            `Look at ${at(p)} in the ${cat} row: it has to hold exactly one ${cat}.`,
            `Everything else in the ${cat} row has already been ruled out of ${at(p)}, so ${nameOf(c,v)} is the only candidate left.`,
            `So ${nameOf(c,v)} must be in ${at(p)}, which also means it cannot be in ${where(dropped.reduce((a,q) => a | 1 << q,0))}.`,
            leftText(st,[[c,v]]),
          ],
          plain:`${cap(at(p))} still needs someone from the ${cat} row, and only ${nameOf(c,v)} is still allowed to stand there. The seat cannot stay empty, so ${nameOf(c,v)} takes it.`,
          why:'Every spot must contain exactly one item from each category. If only one item can still fill a spot, that item has to go there.',
          check:`Try giving ${at(p)} to any other ${cat}: each one has already been crossed off it.`,
          state:snap(st)});
        return propagate(st,out);
      }
      return {ok:true};
    }
    return {ok:true};
  };

  const solved = (st:LS) => st.m.every(row => row.every(m => popc(m) === 1));

  const search = (st:LS,out:Raw[],depth:number):Res => {
    const r = propagate(st,out);
    if (!r.ok || depth > 8) return r;
    while (!solved(st)) {
      let cell:[number,number]|undefined, bestCount = 99;
      for (let c = 0;c < k;c++) for (let v = 0;v < n;v++) {
        const cnt = popc(st.m[c]![v]!);
        if (cnt > 1 && cnt < bestCount) {bestCount = cnt;cell = [c,v];}
      }
      if (!cell) break;
      let only:number|undefined;
      const [c,v] = cell;
      const cands = only !== undefined ? [only] : nums(st.m[c]![v]!,n).sort((a,b) => Number(a === sol[c]![v]) - Number(b === sol[c]![v]));
      for (const cand of cands) {
        if (popc(st.m[c]![v]!) === 1) break;
        if (!(st.m[c]![v]! >> cand & 1)) continue;
        const trial = cloneLS(st);
        const aid = newId();
        trial.m[c]![v] = 1 << cand;
        const before = st.t[c]![v]!;
        trial.t[c]![v] = aid;
        const buf:Raw[] = [];
        whatIfs++;
        const name = nameOf(c,v);
        buf.push({id:aid,deps:[before].filter(d => d >= 0),kind:'assume',
          title:`What if ${name} is in ${at(cand)}?`,
          summary:`Try ${name} in ${at(cand)} and see whether the clues still hold.`,
          reasoning:[
            `Straight deductions have run dry: no clue removes anything more on its own.`,
            `${name} has only ${bestCount} ${plural(bestCount,'spot','spots')} left (${where(st.m[c]![v]!)}), the fewest of anything on the board, so it is the cheapest thing to test.`,
            `Suppose ${name} is in ${at(cand)}. We follow every consequence through the clues, exactly as before.`,
            `If a clue breaks, that spot is impossible and we can cross it off.`,
          ],
          plain:`We are stuck, so we try one answer on for size. It is like trying a key in a lock: if it jams, that key is out; if it turns, we keep going.`,
          why:'Proof by contradiction: if assuming something forces a clue to break, the assumption cannot be true in the real answer.',
          check:`Keep a pencil mark: this is only a what-if, so nothing from here counts until it is confirmed.`,
          state:snap(trial)});
        const rr = search(trial,buf,depth + 1);
        out.push(...buf);
        if (rr.ok) {Object.assign(st,{m:trial.m,t:trial.t});return {ok:true};}
        const cid = newId();
        st.m[c]![v]! &= ~(1 << cand);st.t[c]![v] = cid;
        out.push({id:cid,deps:[aid,...rr.deps],kind:'contradiction',clue:rr.clue,
          title:`${name} cannot be in ${at(cand)}`,
          summary:`That what-if breaks ${rr.clue ? `clue ${rr.clue}` : 'the one-item-per-spot rule'}, so ${name} is not in ${at(cand)}.`,
          reasoning:[`Following the what-if through:`,...rr.lines,`That is a contradiction, so the assumption was wrong.`,`We undo the what-if and cross ${at(cand)} off ${name}'s list. ${leftText(st,[[c,v]])}`],
          plain:`The key jammed. Following it through, the clues stopped agreeing with each other, so that guess cannot be right and we throw it away.`,
          why:'If a supposition leads to something impossible, its opposite must be true (here: that spot is not available to this item).',
          check:`Re-read ${rr.clue ? `clue ${rr.clue}` : 'the grid'} with ${name} in ${at(cand)}: it fails.`,
          state:snap(st)});
        const r2 = propagate(st,out);
        if (!r2.ok) return r2;
      }
    }
    return {ok:true};
  };

  const root:LS = {m:puzzle.categories.map(c => c.values.map(() => full)),t:puzzle.categories.map(c => c.values.map(() => -1))};
  const raw:Raw[] = [];
  const final = search(root,raw,0);
  void final;
  let steps = raw;
  if (steps.length > MAX_STEPS - 1) steps = steps.slice(0,MAX_STEPS - 1);
  // Done step
  const rows = Array.from({length:n},(_,p) => {
    const items = puzzle.categories.map((cat,c) => {const v = root.m[c]!.findIndex(m => m === 1 << p);return v >= 0 ? nameOf(c,v) : '?';});
    return `${cap(at(p))}: ${items.join(', ')}`;
  });
  const lastDeps = steps.slice(-3).map(s => s.id);
  steps.push({id:newId(),deps:lastDeps,kind:'done',title:'The full answer',
    summary:'Every item has exactly one place and every clue holds.',
    reasoning:[...rows,`Check this against the clues one by one: each of the ${puzzle.clues.length} clues is true for this arrangement.`],
    plain:'Everything is placed, nothing is left to guess, and re-reading each clue against the finished row shows it all agrees.',
    why:'We only ever removed spots that clearly break a clue, so what remains is the one arrangement that fits everything.',
    check:'Read each clue once more against the finished row. They all hold.',
    state:snap(root)});
  const walk = finalize(steps);

  // Intuition from the trace.
  const topClue = work.indexOf(Math.max(...work));
  const firstRule = firstClue >= 0 ? puzzle.clues[firstClue]!.rule : undefined;
  const START:Record<RuleType,string> = {
    at:'it pins one item to an exact spot, which is a free foothold',
    same:'it welds two items together, so anything learned about one is learned about the other',
    end:'it limits an item to just two spots, the two ends',
    leftOf:'a left-right pair cannot touch the edges of the row, which removes spots at once',
    between:'something in the middle of two others can never sit at either end',
    either:'it halves the options by saying exactly one of two things is true',
    before:'an item that must be left of another cannot be in the last spot',
    adjacent:'neighbours need room next to them, which rules out awkward spots',
    notAt:'it removes one spot directly',
    differ:'it keeps two items apart',
    notAdjacent:'it forbids neighbours, which bites once one item is placed',
  };
  const TRAP:Partial<Record<RuleType,string>> = {
    either:'Watch the "but not both" in either/or clues: the item matches exactly one of the two, so if you place one match, the other is automatically out.',
    between:'"Between" does not mean "next to". There can be other items in the gap, and it works in either direction, so do not assume left-to-right.',
    leftOf:'"Directly left of" is stricter than "somewhere left of": it means exactly one spot to the left, with nothing in between.',
    notAdjacent:'"Not next to" still allows two items to share a spot or sit far apart; only the neighbouring spots are forbidden.',
    before:'"Somewhere left of" allows any gap, so it only rules out spots at the far edge until you know more.',
    adjacent:'"Next to" works in both directions, so use it to rule out spots that have no neighbour, not to guess a side.',
  };
  const trapRule = (['either','between','leftOf','notAdjacent','before','adjacent'] as RuleType[]).find(t => puzzle.clues.some(cl => cl.rule.t === t));
  const intuition = [
    firstRule ? `Where to look first: start with clue ${firstClue + 1}. ${cap(START[firstRule.t])}. Scan the clues for ones that name an exact place, an end of the row, or a fixed pair before the vague ones.` : 'Where to look first: scan the clues for ones that name an exact place, an end of the row, or a fixed pair.',
    whatIfs ? `The key insight: plain deductions ran out, so we tested one spot and watched for a clue to break. When a what-if leads to a contradiction, that spot can be crossed off for good. It happened ${whatIfs} ${plural(whatIfs,'time','times')} here.`
      : `The key insight: clue ${topClue + 1} did the most work, crossing off ${work[topClue]} ${plural(work[topClue]!,'possibility','possibilities')}. The solution never needed a guess; every step followed from the clues before it.`,
    'How to find it yourself: write a short list of possible spots under each item. Take one clue at a time, ask "from which spots could this clue still be true?", and cross off the rest. Whenever an item has one spot, remove that spot from everything else in its row.',
    trapRule ? `A common trap: ${TRAP[trapRule]}` : 'A common trap: do not guess early. A hunch that is not forced by a clue usually costs you time to undo.',
    'A shortcut: after every deduction, look along each row for a spot that only one item can still take. That single-candidate check is the quickest source of new facts, and it is easy to forget.',
    whatIfs ? 'If you feel stuck, do not guess blindly: pick the item with the fewest options, test one option, and follow it until a clue breaks.' : 'If you feel stuck, re-read the clues you skipped: after a few placements, a clue that looked useless often suddenly removes several spots.',
  ];
  return {kind:'logic',steps:walk,intuition};
}

// ---------------------------------------------------------------------------------------------
// Truth and lies
// ---------------------------------------------------------------------------------------------

type PS = {s:number[];t:number[];assumed:number[]};
const clonePS = (x:PS):PS => ({s:[...x.s],t:[...x.t],assumed:[...x.assumed]});

export function buildLiarsWalkthrough(puzzle:LiarsPuzzle):Walkthrough {
  const {people,statements} = puzzle;
  const N = people.length;
  const T = puzzle.truthLabel, L = puzzle.lieLabel;
  const label = (v:boolean|number) => (v === true || v === 1) ? T : L;
  const article = (w:string) => /^[aeiou]/i.test(w) ? 'an' : 'a';
  const aLabel = (v:boolean|number) => `${article(label(v))} ${label(v)}`;
  const idx = (name:string) => people.indexOf(name);
  const involved = statements.map(e => e.rule.t === 'count' ? people.map((_,i) => i) : [...new Set([idx(e.speaker),...referenced(e.rule).map(idx)])]);
  const speaker = statements.map(e => idx(e.speaker));
  let nextId = 0;
  const newId = () => nextId++;
  const snap = (st:PS):WalkState => ({kind:'liars',states:[...st.s],assumed:[...st.assumed]});
  const stat = (i:number) => `${statements[i]!.speaker} says: “${statements[i]!.text}”`;
  const credit:number[] = statements.map(() => 0);
  let assumptions = 0, cracked = '';

  const PLAIN:Record<string,string> = {
    is:'This is a plain claim about one person. An honest speaker is simply right; a liar is simply wrong.',
    same:'This compares two people. A liar flips it: if the speaker lies, the two are actually different.',
    differ:'This compares two people. A liar flips it: if the speaker lies, the two are actually the same.',
    count:'This counts a group. An honest speaker gets the count right; a liar gets it wrong.',
    anyOf:'"At least one" is only false when none of them fit. So a liar saying it means nobody in that list fits.',
    allOf:'"All of them" is false as soon as one does not fit. So a liar saying it means at least one does not.',
    exactlyOne:'"Exactly one" is false when it is both or neither. So a liar saying it means both or neither.',
    ifThen:'"If A then B" is only false when A is true and B is false. So a liar saying it forces exactly that.',
  };
  const WHYS = [
    'A truth-teller\'s statement must be true and a liar\'s statement must be false. So each statement links the speaker\'s type to what they claim, and we may only keep the ways of filling in the rest that satisfy that link.',
    'Every statement is a condition: the speaker is honest exactly when the statement is true. Any assignment that breaks that condition is impossible, and the ones left may force someone\'s type.',
  ];

  type Local = {unknown:number[];ok:boolean[][]};
  const evalLocal = (i:number,st:PS):Local => {
    const unknown = involved[i]!.filter(p => st.s[p] === -1);
    const ok:boolean[][] = [];
    for (let mask = 0;mask < 1 << unknown.length;mask++) {
      const assign = st.s.map(v => v === 1);
      unknown.forEach((p,j) => {assign[p] = Boolean(mask >> j & 1);});
      if (truthOf(statements[i]!.rule,people,assign) === assign[speaker[i]!]) ok.push(unknown.map((_,j) => Boolean(mask >> j & 1)));
    }
    return {unknown,ok};
  };

  const stateWords = (st:PS,ps:number[]) => ps.filter(p => st.s[p] !== -1).map(p => `${people[p]} is ${aLabel(st.s[p]!)}`);

  type Res = {ok:true}|{ok:false;clue?:number;lines:string[];deps:number[]};

  const statementLines = (i:number,st:PS,loc:Local):string[] => {
    const sp = speaker[i]!;
    const lines = [stat(i)];
    if (st.s[sp] !== -1) lines.push(`${people[sp]} is ${aLabel(st.s[sp]!)}, so what ${people[sp]} says must be ${st.s[sp] === 1 ? 'true' : 'false'}.`);
    else lines.push(`We do not know yet what ${people[sp]} is, but ${T}s only say true things and ${L}s only say false things, so the statement and ${people[sp]}'s type have to agree.`);
    const known = stateWords(st,involved[i]!.filter(p => p !== sp));
    if (known.length) lines.push(`We already know: ${joinAnd(known)}.`);
    return lines;
  };

  const propagate = (st:PS,out:Raw[]):Res => {
    for (let guard = 0;guard < 200;guard++) {
      const locals = statements.map((_,i) => evalLocal(i,st));
      const bad = locals.findIndex(l => l.ok.length === 0);
      if (bad >= 0) {
        const loc = locals[bad]!, sp = speaker[bad]!;
        const lines = statementLines(bad,st,loc);
        if (!loc.unknown.length) {
          const truth = truthOf(statements[bad]!.rule,people,st.s.map(v => v === 1));
          lines.push(`Everyone involved is decided, and the statement is actually ${truth ? 'true' : 'false'}, but ${people[sp]} is ${aLabel(st.s[sp]!)} who must say something ${st.s[sp] === 1 ? 'true' : 'false'}.`);
        } else lines.push(`Whichever way we fill in ${joinAnd(loc.unknown.map(p => people[p]!))}, the statement clashes with what ${people[sp]} is.`);
        return {ok:false,clue:bad + 1,lines,deps:involved[bad]!.map(p => st.t[p]!).filter(d => d >= 0)};
      }
      // Pick the statement that forces someone, with the fewest unknowns first.
      let best = -1, bestScore = Infinity;
      locals.forEach((loc,i) => {
        if (!loc.unknown.length) return;
        const forced = loc.unknown.filter((_,j) => loc.ok.every(a => a[j] === loc.ok[0]![j]));
        if (!forced.length) return;
        const score = loc.unknown.length * 10 + i / 100;
        if (score < bestScore) {best = i;bestScore = score;}
      });
      if (best < 0) return {ok:true};
      const loc = locals[best]!, sp = speaker[best]!, id = newId();
      const deps = involved[best]!.map(p => st.t[p]!).filter(d => d >= 0);
      const forcedIdx = loc.unknown.map((_,j) => j).filter(j => loc.ok.every(a => a[j] === loc.ok[0]![j]));
      const lines = statementLines(best,st,loc);
      const total = 1 << loc.unknown.length;
      lines.push(`Try every way to fill in ${joinAnd(loc.unknown.map(p => people[p]!))}: that is ${total} ${plural(total,'way','ways')}, and only ${loc.ok.length} ${plural(loc.ok.length,'makes','make')} the statement agree with ${people[sp]}'s type.`);
      let firstCheck = '';
      forcedIdx.forEach(j => {
        const p = loc.unknown[j]!, val = loc.ok[0]![j]!;
        let line = `In ${loc.ok.length === 1 ? 'that one' : 'all of those'}, ${people[p]} is ${aLabel(val)}.`;
        if (loc.unknown.length === 1 && st.s[sp] !== -1) {
          const assign = st.s.map(v => v === 1);assign[p] = !val;
          const truth = truthOf(statements[best]!.rule,people,assign);
          line += ` If ${people[p]} were ${aLabel(!val)}, the statement would be ${truth ? 'true' : 'false'}, but ${people[sp]} can only say things that are ${st.s[sp] === 1 ? 'true' : 'false'}.`;
          firstCheck ||= `If ${people[p]} were ${aLabel(!val)}, the statement would be ${truth ? 'true' : 'false'}, but ${people[sp]} can only say ${st.s[sp] === 1 ? 'true' : 'false'} things.`;
        } else firstCheck ||= `Flip ${people[p]} to ${aLabel(!val)} and no way of filling in the rest makes the statement agree with ${people[sp]}'s type.`;
        lines.push(line);
        st.s[p] = val ? 1 : 0;st.t[p] = id;
      });
      credit[best]! += forcedIdx.length;
      const names = forcedIdx.map(j => people[loc.unknown[j]!]!);
      const first = forcedIdx[0]!;
      const fp = loc.unknown[first]!;
      out.push({id,deps,kind:'deduce',clue:best + 1,
        title:`${people[sp]}'s statement settles ${joinAnd(names)}`,
        summary:`${joinAnd(forcedIdx.map(j => `${people[loc.unknown[j]!]} is ${aLabel(loc.ok[0]![j]!)}`))}.`,
        reasoning:lines,
        plain:`${PLAIN[statements[best]!.rule.t]} Put that together with what is already known, and ${people[fp]} has to be ${aLabel(st.s[fp]!)}; the other choice makes ${people[sp]} contradict themselves.`,
        why:WHYS[best % 2]!,check:firstCheck,state:snap(st)});
    }
    return {ok:true};
  };

  const undecided = (st:PS) => st.s.map((_,i) => i).filter(i => st.s[i] === -1);

  const search = (st:PS,out:Raw[],depth:number):Res => {
    const r = propagate(st,out);
    if (!r.ok || depth > 6) return r;
    while (undecided(st).length) {
      const score = (p:number) => {const k = statements.findIndex(e => e.speaker === people[p]);return statements[k]!.rule.t === 'count' ? N : referenced(statements[k]!.rule).length;};
      const pick = undecided(st).sort((a,b) => score(b) - score(a) || a - b)[0]!;
      const trial = clonePS(st);
      const aid = newId();
      trial.s[pick] = 1;trial.assumed.push(pick);
      const before = st.t[pick]!;trial.t[pick] = aid;
      const entry = statements.find(e => e.speaker === people[pick])!;
      const mentions = entry.rule.t === 'count' ? 'everyone' : `${referenced(entry.rule).length} other ${plural(referenced(entry.rule).length,'person','people')}`;
      const buf:Raw[] = [{id:aid,deps:[before].filter(d => d >= 0),kind:'assume',
        title:`Assume ${people[pick]} is ${aLabel(1)}`,
        summary:`Suppose ${people[pick]} tells the truth and follow every consequence.`,
        reasoning:[
          'No statement settles anyone on its own any more, so we use case analysis: pick someone, assume a type, and see whether the statements stay consistent.',
          `${people[pick]}'s statement (“${entry.text}”) involves ${mentions}, so settling ${people[pick]} unlocks the most consequences.`,
          `Suppose ${people[pick]} is ${aLabel(1)}. Then everything ${people[pick]} says is true.`,
          `We follow that through each statement. If something clashes, ${people[pick]} cannot be ${aLabel(1)}.`,
        ],
        plain:`We try the honest version of ${people[pick]} first. If it works, great; if the story falls apart, ${people[pick]} must be the other kind.`,
        why:'There are only two types, so if one assumption leads to a contradiction, the other type must be true.',
        check:'This is only a what-if. Nothing from here counts until we confirm it.',state:snap(trial)}];
      assumptions++;
      const rr = search(trial,buf,depth + 1);
      out.push(...buf);
      if (rr.ok) {
        Object.assign(st,{s:trial.s,t:trial.t,assumed:st.assumed});
        out.push({id:newId(),deps:[aid],kind:'deduce',title:`${people[pick]} being ${aLabel(1)} works out`,
          summary:`With ${people[pick]} as ${aLabel(1)}, every statement is consistent.`,
          reasoning:[`We assumed ${people[pick]} is ${aLabel(1)} and followed the consequences.`,`Everyone ended up decided, and every statement agrees with its speaker's type.`,`The riddle has exactly one consistent answer, so this is it.`],
          plain:'The honest guess held together from start to finish, so we keep it.',
          why:'A complete assignment where each statement matches its speaker satisfies every condition, so it is the answer.',
          check:'Read each statement against the final types: honest speakers say true things, liars false ones.',state:snap(st)});
        return {ok:true};
      }
      const cid = newId();
      st.s[pick] = 0;st.t[pick] = cid;
      cracked ||= people[pick]!;
      out.push({id:cid,deps:[aid,...rr.deps],kind:'contradiction',clue:rr.clue,
        title:`${people[pick]} cannot be ${aLabel(1)}, so ${people[pick]} is ${aLabel(0)}`,
        summary:`The assumption clashes with ${rr.clue ? `statement ${rr.clue}` : 'the statements'}, so ${people[pick]} is ${aLabel(0)}.`,
        reasoning:['Following the assumption through:',...rr.lines,`That is a contradiction: ${people[pick]} cannot be ${aLabel(1)}.`,`There are only two types, so ${people[pick]} must be ${aLabel(0)}. We undo the what-if and keep that.`],
        plain:`Honest ${people[pick]} makes the statements argue with each other, so that cannot be. The only other kind is ${aLabel(0)}.`,
        why:'Proof by contradiction: an assumption that forces an impossibility is false. With exactly two types, the other one must hold.',
        check:`Assume ${people[pick]} is ${aLabel(1)} and re-check statement ${rr.clue ?? ''}: it fails.`.replace('statement :','statements:'),state:snap(st)});
      const r2 = propagate(st,out);
      if (!r2.ok) return r2;
    }
    return {ok:true};
  };

  const root:PS = {s:people.map(() => -1),t:people.map(() => -1),assumed:[]};
  const raw:Raw[] = [];
  search(root,raw,0);
  let steps = raw.length > MAX_STEPS - 1 ? raw.slice(0,MAX_STEPS - 1) : raw;
  steps.push({id:newId(),deps:steps.slice(-3).map(s => s.id),kind:'done',title:'The full answer',
    summary:`${joinAnd(people.map((p,i) => `${p} is ${aLabel(root.s[i]!)}`))}.`,
    reasoning:[...people.map((p,i) => `${p} is ${aLabel(root.s[i]!)}.`),'Check: every statement is true when its speaker is honest and false when its speaker is a liar.'],
    plain:'Everyone has a type, and nobody contradicts themselves, so the picture is complete.',
    why:'Each step only kept the possibilities that satisfy the condition on every statement.',
    check:'Go through each statement once more with these types.',state:snap(root)});
  const walk = finalize(steps);
  const bestSt = credit.indexOf(Math.max(...credit));
  const intuition = [
    walk[0]?.kind === 'assume' ? `Where to look first: no single statement settles anyone by itself here, so start with the person whose statement mentions the most others (${walk[0].title.replace(/^Assume /,'').replace(/ is .*$/,'')}). Their claim touches the most other statements, so it spreads consequences fastest.`
      : `Where to look first: look for statements that settle someone without any guessing, such as ones that talk about the speaker, count the whole group, or contain just one unknown. Here the first useful one was statement ${walk.find(s => s.clue)?.clue ?? 1}.`,
    assumptions ? `The key insight: when nothing was forced, we assumed ${walk.find(s => s.kind === 'assume')?.title.replace(/^Assume /,'') ?? `${people[0]} is honest`} and followed the consequences. ${cracked ? 'A what-if led to a contradiction, so the opposite had to be true.' : 'It held together to the end.'}`
      : `The key insight: statement ${bestSt + 1} did the most work. Every type followed directly from the statements, so no assumption was needed.`,
    'How to find it yourself: pick the person whose statement mentions the most others, assume they are honest, and chase each consequence. Keep a small table (honest, liar, unknown) and update it after every statement.',
    'A common trap: a liar\'s statement is not just "partly wrong", it is completely false. "Both are knaves" being false only means at least one is not, and "at least one" being false means none of them are.',
    'A shortcut: "If A then B" is false only when A is true and B is false. So when a liar says it, you learn two facts at once. A contradiction in a what-if is just as useful as a success: it tells you the opposite type for certain.',
    'Always check your finished table against every statement. Honest speakers must be saying true things and liars false things, with no exceptions.',
  ];
  return {kind:'liars',steps:walk,intuition};
}

// ---------------------------------------------------------------------------------------------
// Spatial assembly
// ---------------------------------------------------------------------------------------------

export function buildAssemblyWalkthrough(board:AssemblyBoard,solution:string[],rules:Rule[]):Walkthrough {
  const labels = board.pieces.map(p => p.label);
  const ids = board.pieces.map(p => p.id);
  const cols = board.columns, rows = labels.length / cols;
  let cur = allPositions;
  const used = new Set<number>();
  let nextId = 0;
  const certain = (set:number[][]):(string|null)[] => {
    const slots:(string|null)[] = labels.map(() => null);
    if (!set.length) return slots;
    labels.forEach((_,i) => {const s = set[0]![i]!;if (set.every(v => v[i] === s)) slots[s] = ids[i]!;});
    return slots;
  };
  const raw:Raw[] = [];
  let prevCertain = certain(cur);
  const biggest:{k:number;cut:number}[] = [];
  let firstSettled = '';
  while (cur.length > 1 && used.size < rules.length) {
    let bestK = -1, bestSet:number[][]|undefined;
    rules.forEach((rule,k) => {
      if (used.has(k)) return;
      const f = cur.filter(rule.test);
      if (f.length < cur.length && (!bestSet || f.length < bestSet.length)) {bestK = k;bestSet = f;}
    });
    if (bestK < 0 || !bestSet) break;
    used.add(bestK);
    const before = cur.length, after = bestSet.length;
    const rule = rules[bestK]!;
    const gone = cur.find(v => !rule.test(v))!;
    const mentioned = labels.map((l,i) => ({l,i})).filter(({l}) => rule.text.includes(l)).slice(0,3);
    const slots = certain(bestSet);
    const fresh = slots.map((id,s) => ({id,s})).filter(({id,s}) => id && prevCertain[s] !== id);
    cur = bestSet;prevCertain = slots;
    biggest.push({k:bestK,cut:before - after});
    const lines = [
      ...(raw.length === 0 ? [`The board has ${rows} rows and ${cols} columns. Slots are numbered 1 to ${labels.length} in reading order, left to right across each row, from the top down.`] : []),
      `Clue ${bestK + 1} says: “${rule.text}”`,
      `Before this clue, ${before} ${plural(before,'arrangement','arrangements')} fit everything we know so far.`,
      `This clue throws out ${before - after} of them, the ones where the tiles do not satisfy it${mentioned.length ? ` (for example with ${joinAnd(mentioned.map(({l,i}) => `${l} in slot ${gone[i]! + 1}`))}, the clue fails)` : ''}.`,
      `Clue ${bestK + 1} leaves ${after} ${plural(after,'arrangement','arrangements')}.`,
      fresh.length ? `In every remaining arrangement ${joinAnd(fresh.map(({id,s}) => `${labels[ids.indexOf(id!)]} is in slot ${s + 1}`))}, so ${fresh.length === 1 ? 'that tile is' : 'those tiles are'} settled.` : 'No single tile is certain yet, but far fewer arrangements are possible.',
    ];
    if (fresh.length && !firstSettled) firstSettled = `${labels[ids.indexOf(fresh[0]!.id!)]} (slot ${fresh[0]!.s + 1})`;
    raw.push({id:nextId++,deps:raw.length ? [raw[raw.length - 1]!.id] : [],kind:'deduce',clue:bestK + 1,
      title:after === 1 ? `Clue ${bestK + 1} leaves one arrangement` : `Clue ${bestK + 1} leaves ${after} arrangements`,
      summary:`Clue ${bestK + 1} leaves ${after} ${plural(after,'arrangement','arrangements')}${fresh.length ? ` and settles ${joinAnd(fresh.map(({id}) => labels[ids.indexOf(id!)]!))}` : ''}.`,
      reasoning:lines,
      plain:`Imagine every way of laying the tiles out on a table. Each clue is a rule that sweeps away the layouts that break it. After clue ${bestK + 1}, only ${after} ${plural(after,'layout is','layouts are')} left standing.`,
      why:'A clue is true in the real answer, so any arrangement that breaks it cannot be the answer. Applying clues one by one can only shrink the list of possibilities.',
      check:gone && mentioned.length ? `Take an eliminated layout with ${joinAnd(mentioned.map(({l,i}) => `${l} in slot ${gone[i]! + 1}`))} and read the clue against it: it is false.` : `Pick any layout that was removed and read clue ${bestK + 1} against it: it is false.`,
      state:{kind:'assembly',slots,remaining:after}});
  }
  const finalSlots = solution.map(id => id) as (string|null)[];
  const order = solution.map(id => labels[ids.indexOf(id)]!);
  raw.push({id:nextId++,deps:raw.slice(-2).map(s => s.id),kind:'done',title:'The full arrangement',
    summary:'Every tile has one slot and every clue holds.',
    reasoning:[...order.map((l,s) => `Slot ${s + 1}: ${l}`),`All ${rules.length} clues are true for this arrangement, and it is the only one that survives them all.`],
    plain:'One layout is left standing, and reading each clue against it shows they all agree.',
    why:'We only discarded arrangements that break a clue, so the survivor is the answer.',
    check:'Read every clue against the finished layout. Each one is true.',
    state:{kind:'assembly',slots:finalSlots,remaining:1}});
  const top = [...biggest].sort((a,b) => b.cut - a.cut)[0];
  const intuition = [
    `Where to look first: there are 720 ways to arrange six tiles, so a good first clue is one that cuts that number hard. ${top ? `Clue ${top.k + 1} removed ${top.cut} arrangements in one go.` : ''}`.trim(),
    firstSettled ? `The first tile to become certain was ${firstSettled}. Once a tile is fixed, every clue that mentions it gets much sharper.` : 'The tiles became certain only at the end, so look for clues that work together.',
    'How to find it yourself: think in rows and columns, not just slots. Ask which row and which column each clue allows, rather than testing full layouts.',
    'A common trap: "same row" does not mean "next to each other", and "above" means any higher row, not just the row directly above.',
    'A shortcut: "exactly one of" clues look scary but are strong: once one of the two tiles is placed, the other is decided.',
  ];
  return {kind:'assembly',steps:finalize(raw),intuition};
}
