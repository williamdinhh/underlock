import type {Origin,Provenance,VerifiedCheck} from '../shared/public.ts';
import type {ModelBudget} from './model.ts';

/** Model calls by declared role (see ModelRole in model.ts). */
export type Roles = Readonly<Record<string,number>>;

/**
 * How a puzzle was made. This is the ONLY place that turns what really happened (the calls the budget counted) into a label.
 * - designed: a model wrote the structure and text (logic, liars, machines). Needs at least one `designer` call or it is downgraded.
 * - drawn: code drew the structure from a random seed; a model supplied a title or tile names (`themer`) and/or solved it.
 * - player: the player supplied the machine, teaser or idea; a model only solved or (idea) designed from it.
 */
export type Making = 'designed'|'drawn'|'player-machine'|'player-idea'|'player-teaser';
export type OriginOptions = {/** When set, decides whether 'reviewer' is listed: a reviewer call that returned no usable verdict is not a review. */reviewed?:boolean;/** The independent second algorithm agreed on the solution count (logic and liars only). */secondVerifier?:boolean;/** The deterministic engine checked the puzzle. False only for a teaser, which has no engine. */engine?:boolean};

export const emptyRoles:Roles = Object.freeze({});

/** Calls made between two snapshots of the same budget. */
export function diffRoles(before:Roles,after:Roles):Roles {
  const out:Record<string,number> = {};
  for (const key of Object.keys(after)) if ((after[key] ?? 0) - (before[key] ?? 0) > 0) out[key] = after[key]! - (before[key] ?? 0);
  return out;
}

export function sumRoles(...parts:Roles[]):Roles {
  const out:Record<string,number> = {};
  for (const part of parts) for (const [key,value] of Object.entries(part)) out[key] = (out[key] ?? 0) + value;
  return out;
}

export function verifiedFrom(roles:Roles,options:OriginOptions = {}):VerifiedCheck[] {
  const checks:VerifiedCheck[] = [];
  if (options.engine !== false) checks.push('engine');
  if (options.secondVerifier) checks.push('second-verifier');
  if ((roles.solver ?? 0) > 0) checks.push('blind-solver');
  if ((roles['tool-solver'] ?? 0) > 0) checks.push('tool-assisted-solver');
  if ((roles.reviewer ?? 0) > 0 && options.reviewed !== false) checks.push('reviewer');
  return checks;
}

export function totalCalls(roles:Roles):number {
  return Object.values(roles).reduce((sum,value) => sum + value,0);
}

/** Origin of a freshly generated puzzle, computed from the roles that actually ran. */
export function generatedOrigin(making:Making,roles:Roles,options:OriginOptions = {}):Origin {
  let provenance:Provenance;
  if (making === 'designed' || making === 'player-idea') provenance = (roles.designer ?? 0) > 0 ? 'ai-designed' : 'code-generated';
  else if (making === 'drawn') provenance = 'code-generated';
  else provenance = 'player-supplied';
  // A player idea is still the player's text, but the machine was designed by the model: say so.
  return {provenance,verifiedBy:verifiedFrom(roles,options),modelCalls:totalCalls(roles)};
}

/** Attach the designer's already-sanitised how-to line to an origin (it travels with the machine). */
export function withGuidance(origin:Origin,howToPlay?:string):Origin {
  return howToPlay ? {...origin,howToPlay} : origin;
}

/** Origin of hand-written content. Nothing was designed by a model and no model call was made. */
export function fixedOrigin(provenance:'workshop-bank'|'starter'|'practice'):Origin {
  return {provenance,verifiedBy:['engine'],modelCalls:0};
}

export function budgetRoles(budget:ModelBudget):Roles {return budget.roles;}

/** Origin fields to spread into a payload. */
export function stamp(origin:Origin):{provenance:Provenance;verifiedBy:VerifiedCheck[];modelCalls?:number} {
  return {provenance:origin.provenance,verifiedBy:[...origin.verifiedBy],...(origin.modelCalls !== undefined ? {modelCalls:origin.modelCalls} : {})};
}
