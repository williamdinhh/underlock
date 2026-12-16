import type {LogicRule} from './logic.ts';
import type {LiarsEntry} from './liars.ts';

/**
 * A second, independent verifier. It deliberately shares NO code with solveLogic/solveLiars/holds/truthOf:
 *  - logic: a small constraint solver (bitmask domains, generalised arc consistency per rule, branching on the
 *    smallest domain) over "item -> position" variables, instead of permutation enumeration per category;
 *  - liars: explicit case splitting on each person's type with statements compiled to boolean formulas
 *    (sums of literals), instead of a bitmask loop over a shared evaluator.
 * createLogic/createLiars refuse to publish unless this verifier and the primary one agree on exactly one solution.
 */

/** Operator-signal counters. Any non-zero `disagreements` means the two engines disagree: investigate. */
export const engineSignals = {disagreements:0,gateFailures:0};

type LogicLike = {categories:{name:string;values:string[]}[];clues:{rule:LogicRule}[]};
const norm = (s:string|undefined) => (s ?? '').trim().toLowerCase();
const bitsOf = (mask:number):number[] => {const out:number[] = [];for (let p = 0;mask >> p;p++) if (mask >> p & 1) out.push(p);return out;};
const lowest = (mask:number) => mask & -mask;

/** Meaning of one rule over concrete positions, written from the clue wording (not shared with logic.ts). */
function ruleSatisfied(rule:LogicRule,pos:number[],n:number):boolean {
  const [a,b,c] = pos as [number,number,number];
  switch (rule.t) {
    case 'same': return a === b;
    case 'differ': return a !== b;
    case 'at': return a + 1 === rule.pos;
    case 'notAt': return a + 1 !== rule.pos;
    case 'leftOf': return b - a === 1;
    case 'before': return a < b;
    case 'adjacent': return Math.abs(a - b) === 1;
    case 'notAdjacent': return Math.abs(a - b) > 1 || a === b;
    case 'either': return (a === b ? 1 : 0) + (a === c ? 1 : 0) === 1;
    case 'between': return Math.min(b,c) < a && a < Math.max(b,c);
    case 'end': return a === 0 || a === n - 1;
    default: return false;
  }
}

/** possible[category][value] = allowed 0-based positions (optional restriction, e.g. a what-if). */
export type LogicDomains = number[][][];

/** Every solution (up to `limit`) as placement[category][value] = position. Returns [] if a rule names an unknown value. */
export function solveLogicIndependent(puzzle:LogicLike,limit = 2,domains?:LogicDomains):number[][][] {
  const k = puzzle.categories.length, n = puzzle.categories[0]!.values.length;
  const ids = new Map<string,number>();
  puzzle.categories.forEach((cat,c) => cat.values.forEach((v,i) => ids.set(norm(v),c * n + i)));
  const rules:{rule:LogicRule;items:number[]}[] = [];
  for (const {rule} of puzzle.clues) {
    const names = [rule.a,rule.b,rule.c].filter((x):x is string => x !== undefined);
    const items = names.map(name => ids.get(norm(name)));
    if (items.some(x => x === undefined)) return [];
    rules.push({rule,items:items as number[]});
  }
  const full = (1 << n) - 1;
  const start = new Array<number>(k * n).fill(full);
  if (domains) for (let c = 0;c < k;c++) for (let v = 0;v < n;v++) start[c * n + v] = domains[c]![v]!.reduce((m,p) => m | 1 << p,0) & full;
  const found:number[][][] = [];

  // Remove unsupported positions until nothing changes. Returns false when some domain empties.
  const propagate = (dom:number[]):boolean => {
    for (let changed = true;changed;) {
      changed = false;
      // One item per place within a category: a settled item takes its place from the others.
      for (let c = 0;c < k;c++) for (let v = 0;v < n;v++) {
        const m = dom[c * n + v]!;
        if (m === 0) return false;
        if (m & (m - 1)) continue;
        for (let w = 0;w < n;w++) if (w !== v && dom[c * n + w]! & m) {dom[c * n + w]! &= ~m;changed = true;if (dom[c * n + w] === 0) return false;}
      }
      for (const {rule,items} of rules) {
        const supported = items.map(() => 0);
        const choose = (r:number,chosen:number[]) => {
          if (r === items.length) {
            if (ruleSatisfied(rule,chosen,n)) chosen.forEach((p,j) => {supported[j]! |= 1 << p;});
            return;
          }
          for (const p of bitsOf(dom[items[r]!]!)) {
            // Two items of one category never share a place.
            if (items.slice(0,r).some((other,j) => Math.floor(other / n) === Math.floor(items[r]! / n) && other !== items[r] && chosen[j] === p)) continue;
            if (items.slice(0,r).some((other,j) => other === items[r] && chosen[j] !== p)) continue;
            chosen.push(p);choose(r + 1,chosen);chosen.pop();
          }
        };
        choose(0,[]);
        for (let j = 0;j < items.length;j++) {
          const next = dom[items[j]!]! & supported[j]!;
          if (next !== dom[items[j]!]) {dom[items[j]!] = next;changed = true;}
          if (next === 0) return false;
        }
      }
    }
    return true;
  };

  const search = (dom:number[]) => {
    if (found.length >= limit || !propagate(dom)) return;
    let best = -1, bestSize = 99;
    dom.forEach((m,i) => {const size = bitsOf(m).length;if (size > 1 && size < bestSize) {best = i;bestSize = size;}});
    if (best < 0) {
      // Fully settled: confirm each category is a permutation and every rule holds, independently of propagation.
      const placement = Array.from({length:k},(_,c) => Array.from({length:n},(__,v) => Math.log2(dom[c * n + v]!)));
      if (!placement.every(row => new Set(row).size === n)) return;
      if (!rules.every(({rule,items}) => ruleSatisfied(rule,items.map(i => placement[Math.floor(i / n)]![i % n]!),n))) return;
      found.push(placement);
      return;
    }
    for (const p of bitsOf(dom[best]!)) {
      const next = [...dom];
      next[best] = lowest(1 << p);
      search(next);
      if (found.length >= limit) return;
    }
  };
  search(start);
  return found;
}

export const countSolutionsIndependent = (puzzle:LogicLike,limit = 2):number => solveLogicIndependent(puzzle,limit).length;

/** Does one rule hold in a (possibly partial) grid? undefined when an item is unplaced. grid[category][position] = value index. */
export function independentClueStatus(puzzle:LogicLike,ruleIndex:number,grid:number[][]):boolean|undefined {
  const n = puzzle.categories[0]!.values.length;
  const rule = puzzle.clues[ruleIndex]!.rule;
  const where = (name:string|undefined):number|undefined => {
    for (let c = 0;c < puzzle.categories.length;c++) {
      const v = puzzle.categories[c]!.values.findIndex(x => norm(x) === norm(name));
      if (v >= 0) {const p = grid[c]!.indexOf(v);return p < 0 ? undefined : p;}
    }
    return undefined;
  };
  const pos = [rule.a,rule.b,rule.c].filter((x):x is string => x !== undefined).map(where);
  if (pos.some(p => p === undefined)) return undefined;
  return ruleSatisfied(rule,pos as number[],n);
}

// ---------------------------------------------------------------------------------------------
// Truth and lies
// ---------------------------------------------------------------------------------------------

type Truth = (t:(name:string) => boolean) => boolean;

/** Compile a statement to a boolean formula over "is this person truthful" literals. */
function formula(rule:LiarsEntry['rule'],everyone:string[]):Truth {
  const lit = (name:string,kind:'truth'|'lie',t:(n:string) => boolean) => kind === 'truth' ? t(name) : !t(name);
  const sum = (names:string[],kind:'truth'|'lie',t:(n:string) => boolean) => names.reduce((s,name) => s + (lit(name,kind,t) ? 1 : 0),0);
  switch (rule.t) {
    case 'is': return t => lit(rule.target,rule.kind,t);
    case 'same': return t => t(rule.a) === t(rule.b);
    case 'differ': return t => t(rule.a) !== t(rule.b);
    case 'count': return t => {const s = sum(everyone,rule.kind,t);return rule.op === 'exactly' ? s === rule.n : rule.op === 'atLeast' ? s >= rule.n : s <= rule.n;};
    case 'anyOf': return t => sum(rule.names,rule.kind,t) >= 1;
    case 'allOf': return t => sum(rule.names,rule.kind,t) === rule.names.length;
    case 'exactlyOne': return t => sum([rule.a,rule.b],rule.kind,t) === 1;
    case 'ifThen': return t => !t(rule.a) || t(rule.b);
  }
}

/** Every assignment (true = truth-teller) where each speaker is truthful exactly when their statement holds. `fixed[i]` -1/0/1 pre-sets a person. */
export function solveLiarsIndependent(people:string[],entries:LiarsEntry[],limit = 2,fixed?:number[]):boolean[][] {
  const compiled = entries.map(e => ({speaker:e.speaker,holds:formula(e.rule,people)}));
  const found:boolean[][] = [];
  const split = (i:number,chosen:boolean[]) => {
    if (found.length >= limit) return;
    if (i === people.length) {
      const t = (name:string) => chosen[people.indexOf(name)]!;
      // A truth-teller's statement is true; a liar's statement is false.
      if (compiled.every(({speaker,holds}) => (t(speaker) && holds(t)) || (!t(speaker) && !holds(t)))) found.push([...chosen]);
      return;
    }
    const pre = fixed?.[i];
    for (const value of pre === 1 ? [true] : pre === 0 ? [false] : [true,false]) {
      chosen.push(value);split(i + 1,chosen);chosen.pop();
    }
  };
  split(0,[]);
  return found;
}

export const countLiarsSolutionsIndependent = (people:string[],entries:LiarsEntry[],limit = 2):number => solveLiarsIndependent(people,entries,limit).length;

/** Is statement `index` true under a full assignment? (independent evaluation, used to check hints). */
export function independentStatementTruth(people:string[],entry:LiarsEntry,assign:boolean[]):boolean {
  return formula(entry.rule,people)(name => assign[people.indexOf(name)]!);
}
