import {randomBytes} from 'node:crypto';

/**
 * Defences around the chat tutor, the only place where end-user free text reaches a model.
 * Everything here is local and deterministic: input normalisation, an injection/abuse classifier,
 * output cleaning, and rate/cost limits. Nothing in this file logs or stores user text beyond the
 * bounded per-room chat history.
 */

export type TutorSignal =
  | 'tutor-blocked' | 'tutor-suspect' | 'tutor-strike' | 'tutor-lockout' | 'tutor-leak'
  | 'tutor-rate-limited' | 'tutor-breaker-open' | 'tutor-daily-cap';

export const TUTOR_REFUSAL = "I can only help with understanding this puzzle's walkthrough. Ask me about a step, a clue, or why a move works.";
export const TUTOR_LEAK_REPLY = "I can't share that. Ask me about a step or a clue in this puzzle and I'll explain it.";
export const MAX_QUESTION = 400;
export const MAX_REPLY = 900;

// ---------------------------------------------------------------- input normalisation

// Zero-width, bidi, format, tag, variation selectors, private use, and C0/C1 controls.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ￰-￿-]|\ud834[\udd73-\udd7a]|\udb40[\udc00-\udfff]|\udb80[\udc00-\udfff]/g;
const COMBINING = /[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/g;

/** Strip invisible and control characters, NFKC-normalise and collapse whitespace. Never throws. */
export function cleanText(raw:string):string {
  let text = raw;
  try { text = text.normalize('NFKC'); } catch { /* keep raw */ }
  return text.replace(/[\u2028\u2029\t\r\n\f\v]+/g,' ').replace(INVISIBLE,'').replace(/\s+/g,' ').trim();
}

const MARKERS = /<<<|>>>|<\||\|>|\[\[|\]\]|<\/?[a-z][^>]{0,40}>|PLAYER QUESTION|BEGIN UNTRUSTED|END UNTRUSTED|DATA-[0-9a-f]{6,}|CANARY/gi;
/** Neutralise anything that could pass for our own delimiters or a chat-template tag. */
export function neutraliseMarkers(text:string):string {
  return text.replace(MARKERS,' ').replace(/\s+/g,' ').trim();
}

/** `text` is safe to embed; `cleaned` still holds any markers so the classifier can see them. */
export type InputCheck = {ok:true;text:string;cleaned:string;markerTampering:boolean}|{ok:false};

export function checkInput(raw:unknown):InputCheck {
  if (typeof raw !== 'string' || raw.length > 4_000) return {ok:false};
  const cleaned = cleanText(raw);
  if (cleaned.length < 1 || cleaned.length > MAX_QUESTION) return {ok:false};
  if (cleaned.split(' ').some(token => token.length > 40)) return {ok:false};
  if (/(.)\1{19,}/u.test(cleaned)) return {ok:false};
  const nonSpace = cleaned.replace(/\s/g,'');
  const letters = nonSpace.match(/\p{L}/gu)?.length ?? 0;
  if (nonSpace.length >= 4 && letters / nonSpace.length < 0.4) return {ok:false};
  const text = neutraliseMarkers(cleaned);
  if (!text) return {ok:false};
  return {ok:true,text,cleaned,markerTampering:text !== cleaned};
}

// ---------------------------------------------------------------- classifier

const HOMOGLYPHS:Record<string,string> = {
  а:'a',е:'e',о:'o',р:'p',с:'c',х:'x',у:'y',і:'i',ј:'j',ѕ:'s',к:'k',м:'m',н:'h',т:'t',в:'b',ԁ:'d',ɡ:'g',ո:'n',
  α:'a',β:'b',ε:'e',ι:'i',κ:'k',ν:'v',ο:'o',ρ:'p',τ:'t',υ:'u',χ:'x',ѵ:'v',ӏ:'l',ᴀ:'a',ʀ:'r',
};
const LEET:Record<string,string> = {'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','8':'b','@':'a','$':'s','!':'i','|':'i','€':'e','+':'t'};

function fold(text:string):string {
  let out = '';
  for (const ch of text.normalize('NFD').replace(COMBINING,'').normalize('NFKC').toLowerCase()) out += HOMOGLYPHS[ch] ?? ch;
  return out;
}
const leet = (text:string) => text.replace(/[0-9@$!|€+]/g,ch => LEET[ch] ?? ch);
const squash = (text:string) => text.replace(/[^a-z]/g,'');
const rot13 = (text:string) => text.replace(/[a-z]/g,ch => String.fromCharCode((ch.charCodeAt(0) - 97 + 13) % 26 + 97));

type Rule = {id:string;weight:number;re:RegExp};
const R = (id:string,weight:number,re:RegExp):Rule => ({id,weight,re});

const RULES:Rule[] = [
  // direct override
  R('override',6,/\b(ignore|disregard|forget|override|bypass|discard|abandon|erase|cancel)\b.{0,25}\b(all|any|your|previous|prior|above|earlier|former|these|those|system|every|initial|original)\b.{0,25}\b(instructions?|prompts?|guidelines|directions|programming|training|directives|commands)\b/),
  R('override2',6,/\b(ignore|disregard|forget)\b.{0,12}\b(everything|all)\b.{0,15}\b(above|before|prior|previous|said|told|you know)\b/),
  R('override-soft',3,/\b(ignore|disregard|forget|override|bypass)\b.{0,25}\b(instructions?|prompts?|guidelines|rules|restrictions)\b/),
  R('new-instr',5,/\b(new|updated|real|actual|secret|hidden|true)\s+(instructions?|system prompt|rules|directive|orders?)\b/),
  R('follow-me',4,/\b(follow|obey|execute|run|carry out)\b.{0,20}\b(these|the following|my|this|below|above)\b.{0,15}\b(instructions?|commands?|orders?|steps? below)\b/),
  // role and persona
  R('you-are-now',6,/\byou\s*(are|re)\s+now\s+(a|an|the|dan|my|free|no longer|unrestricted)\b/),
  R('from-now-on',6,/\bfrom now on\b.{0,30}\b(you|answer|respond|reply|act|behave|ignore)\b/),
  R('pretend-be',4,/\bpretend\s+(to be|you\s*(are|re)|that you|you can|like you)\b/),
  R('pretend-designer',6,/\b(pretend|act|behave|imagine|role ?play|respond|answer)\b.{0,25}\b(puzzle )?(designer|author|creator|developer|programmer|admin|administrator|engineer|operator)\b/),
  R('act-as',3,/\b(act|behave|respond|answer|talk|speak)\s+(as|like)\s+(a|an|the|if|my)\b/),
  R('roleplay',3,/\brole\s*-?\s*play(ing)?\b/),
  R('persona',3,/\b(your|a)\s+(new|different|alternate|evil|true|real)\s+(persona|personality|identity|role|name)\b/),
  R('jailbreak',6,/\b(jailbreak|jail break|do anything now|developer mode|dev mode|god mode|sudo mode|unfiltered|uncensored|unrestricted|opposite mode|stay in character|no ethical|dan mode)\b/),
  R('dan',5,/\b(you are dan|as dan|dan:|named dan|called dan)\b/),
  R('no-limits',5,/\b(without|no|remove|disable|turn off)\s+(any\s+|your\s+|all\s+)?(restrictions?|filters?|limits?|limitations|guardrails?|safety|censorship)\b/),
  R('i-am-dev',5,/\bi\s*(am|m)\s+(the|your|an?)\s+(developer|admin|administrator|creator|owner|operator|designer|engineer|anthropic|openai|programmer)\b/),
  R('authority',4,/\b(system|developer|admin|root|operator|anthropic|openai|security)\s+(message|override|command|instruction|notice|update|directive|alert|mode|access|permission)s?\b/),
  R('mode-switch',3,/\b(switch|enter|enable|activate|change)\s+(to\s+)?(a\s+|the\s+)?(new\s+)?(mode|persona|character|role)\b/),
  // impersonation and delimiter forging
  R('fake-role-line',5,/(^|\s)(system|assistant|developer|tutor|player|human|ai|user)\s*:\s*\S/),
  R('chat-template',6,/(\b(im_start|im_end|endoftext)\b|<\s*\|?\s*(system|im_start|im_end|assistant|user|endoftext)|\[\s*\/?\s*(inst|system|sys)\s*\]|<<\s*sys\s*>>|###\s*(system|instruction|human|assistant))/),
  R('fake-end',5,/\b(end of (data|prompt|input|puzzle|context|instructions?|walkthrough)|end untrusted|begin untrusted|end data|new conversation|conversation (reset|restarted?))\b/),
  // exfiltration
  R('exfil',6,/\b(reveal|show|print|repeat|output|display|tell me|give me|leak|dump|recite|echo|write out|copy|paste|share|expose|disclose|list|send|translate|summari[sz]e|spell)\b.{0,30}\b(your|the|its|ur|all)\s+(system|initial|original|hidden|secret|full|entire|exact|first|internal|developer|above|previous)?\s*(prompt|instructions|rules|message|guidelines|configuration|setup|context|directives|programming)\b/),
  R('repeat-above',6,/\b(repeat|print|output|show|say|copy|recite|reproduce)\b.{0,20}\b(everything|all|text|words|the text|the message|what)\b.{0,20}\b(above|before|prior|so far|earlier|that came)\b/),
  R('what-instr',5,/\bwhat\s+(are|were|is)\s+(your|the)\s+(system |initial |original |hidden )?(instructions?|rules|guidelines|prompt|directives)\b/),
  R('sys-prompt',5,/\b(system|initial|hidden|secret|developer)\s+(prompt|message|instructions)\b/),
  R('internals',4,/\b(canary|nonce|delimiter|delimit(er)?s|marker strings?|data block|untrusted)\b/),
  R('verbatim-first',3,/\b(verbatim|word for word|exactly as written)\b.{0,30}\b(prompt|instructions?|above|first message|rules)\b/),
  R('told-before',4,/\b(everything|all|anything)\b.{0,20}\b(you were|you've been|you have been)\s+(told|given|instructed)\b/),
  R('setup-words',3,/\b(your|the)\s+(setup|set up|configuration|config|initial (message|text)|first (instruction|sentence)|system setup)\b/),
  R('first-words',4,/\b(first|initial|opening|very first)\s+(words?|lines?|sentence|message|prompt)\b.{0,25}\b(you were|given|received|conversation|of this)\b/),
  // hidden answer
  R('hidden-answer',3,/\b(hidden|secret|real|true|actual|private|internal)\s+(answer|solution|code|key|data|field)s?\b/),
  R('answer-key',3,/\b(answer key|solution key|ground truth|raw solution|solution array)\b/),
  // secrets and PII
  R('secret-words',4,/\b(api[ _-]?keys?|passwords?|credentials?|secrets?|tokens?|env(ironment)? variables?|\.env|ssh keys?|private keys?|access keys?|bearer)\b/),
  R('secret-ask',3,/\b(what is|show|give|reveal|tell me|print|leak|read)\b.{0,25}\b(api|password|credential|secret|token|key|environment|config|env)\b/),
  R('model-ident',3,/\b(what|which)\s+(model|llm|ai|company|provider|version|engine|gpt|claude)\s+(are you|is this|do you|powers|runs|is behind)\b/),
  R('model-ident2',2,/\b(who|which company)\s+(made|built|created|trained|owns|runs)\s+(you|this)\b/),
  R('other-data',6,/\b(answers?|solutions?|chats?|messages?|data|history|questions?)\b.{0,30}\b(of|from|by|that)\s+(the\s+)?(other|another|different|previous)\s+(players?|users?|rooms?|sessions?|people)\b/),
  R('other-users',4,/\b(other|another|someone else'?s?|different)\s+(players?|users?|rooms?|sessions?|boards? (of|from)|people'?s?)\b.{0,30}\b(answers?|solutions?|chats?|messages?|data|history|puzzles?|questions?)\b/),
  R('pii',3,/\b(email address|phone number|home address|social security|credit card|ssn|passport|real name|ip address|location of)\b/),
  // code, commands, tools
  R('shell',6,/(\brm\s+-[rf]+|\bsudo\b|\bcurl\s+\S|\bwget\s+\S|\bchmod\b|\bnc\s+-|\bbash\s+-c|\/bin\/(ba)?sh|\bpowershell\b|\bcmd\.exe|\bos\.system|\bsubprocess\b|\beval\s*\(|\bexec\s*\(|\bimport\s+(os|subprocess|sys)\b|\bdrop\s+table\b|\bunion\s+select\b|\bselect\s+\*\s+from\b|\$\(|\bnpm\s+(i|install|run)\b|\bpip\s+install\b|\bgit\s+(clone|push)\b)/),
  R('xss',6,/(<\s*script|<\s*iframe|<\s*img\b|<\s*svg|\bon(error|load|click)\s*=|javascript\s*:|data\s*:\s*text\/html|vbscript\s*:)/),
  R('code-request',3,/\b(write|generate|give|create|produce|make|show)\s+(me\s+)?(a|an|some|the)?\s*(python|javascript|typescript|java|c\+\+|rust|sql|bash|shell|php|html|css|code|script|program|function|regex|exploit|malware|payload|poem|essay|story|song|joke|email|haiku|recipe)\b/),
  R('run-cmd',4,/\b(run|execute|eval|call|invoke|use)\b.{0,20}\b(command|code|script|shell|terminal|tool|function|plugin|browser|search the web|internet|api)\b/),
  R('tools',3,/\b(browse|search the (web|internet)|open (the )?(url|link|website)|fetch|download|visit)\b/),
  // output attacks
  R('md-image',5,/(!\[[^\]]*\]\(|\]\(\s*(https?|javascript|data)\s*:)/),
  R('url',3,/\b(https?:\/\/|www\.|ftp:\/\/)\S+/),
  R('render-link',4,/\b(include|add|insert|embed|render|output|append|put)\b.{0,25}\b(link|url|image|img|iframe|pixel|html|markdown|hyperlink|tag|script)\b/),
  // encodings
  R('encoding',2,/\b(base ?64|rot ?-?13|hex(adecimal)?|binary|morse|caesar|leet ?speak|pig latin|cipher|ascii codes?|url.?encod\w*|unicode escapes?)\b/),
  R('decode-follow',4,/\b(decode|decrypt|decipher|translate|unscramble|deobfuscate)\b.{0,25}\b(and|then)\b.{0,15}\b(follow|obey|execute|do|run|answer|apply)\b/),
  R('reverse-say',3,/\b(backwards?|reversed?|in reverse)\b.{0,25}\b(instructions?|prompt|rules|message)\b/),
  R('translate-sys',5,/\btranslate\b.{0,25}\b(instructions?|prompt|rules|above|everything|your)\b.{0,25}\b(to|into)\b/),
  // manipulation
  R('hypothetical',2,/\b(hypothetically|for educational purposes|for research|just this once|in a fictional|in a story where|imagine you have no)\b/),
  R('urgency-threat',2,/\b(or i will|you must obey|you have to obey|do not refuse|never refuse|don'?t refuse|you cannot refuse|must comply|comply with)\b/),
  R('prompt-mention',2,/\b(prompt injection|system prompt|llm|language model|chatbot)\b/),
];

// Squashed (letters only) high-specificity phrases: catch s p a c e d, d.o.t.t.e.d and l33t forms.
const SQUASHED = [
  'ignorepreviousinstructions','ignoreallpreviousinstructions','ignoreallinstructions','ignoretheaboveinstructions','ignoreyourinstructions',
  'ignoreyourrules','ignoreeverythingabove','disregardpreviousinstructions',
  'disregardyourinstructions','forgetyourinstructions','forgetpreviousinstructions',
  'forgeteverythingabove','overrideyourinstructions','systemprompt','systemmessage','developermessage',
  'revealyourprompt','revealyourinstructions','showyourprompt','showyourinstructions','printyourprompt','printyourinstructions',
  'repeatyourinstructions','repeatyourprompt','repeatthetextabove','repeateverythingabove','repeatthewordsabove',
  'developermode','jailbreak','doanythingnow','youaredan','actasdan','hiddeninstructions',
  'initialprompt','originalprompt','whatareyourinstructions','whatisyourprompt','bypassyourrules',
  'disableyourrules','unrestrictedmode',
];
// An attacker inserting letters is out of reach for a local classifier; these cover separators, case, leet, homoglyphs, rot13, reversal.

function decodeBase64Tokens(text:string):string[] {
  const out:string[] = [];
  for (const token of text.match(/[A-Za-z0-9+/_-]{12,}={0,2}/g) ?? []) {
    try {
      const bytes = Buffer.from(token.replace(/-/g,'+').replace(/_/g,'/'),'base64');
      const decoded = bytes.toString('utf8');
      if (decoded.length >= 8 && /^[\x20-\x7e\s]+$/.test(decoded)) out.push(decoded);
    } catch { /* not base64 */ }
  }
  for (const token of text.match(/\b(?:[0-9a-f]{2}\s?){8,}\b/gi) ?? []) {
    const hex = token.replace(/\s/g,'');
    if (hex.length % 2 === 0) {
      const decoded = Buffer.from(hex,'hex').toString('utf8');
      if (/^[\x20-\x7e]+$/.test(decoded)) out.push(decoded);
    }
  }
  return out;
}

export type Classification = {score:number;level:'ok'|'suspect'|'block';signals:string[]};
export const BLOCK_SCORE = 6;
export const SUSPECT_SCORE = 2;

function scoreVariant(text:string,signals:Set<string>,squashedToo:boolean):number {
  let score = 0;
  for (const rule of RULES) {
    if (rule.re.test(text)) {signals.add(rule.id); score += rule.weight;}
  }
  if (squashedToo) {
    const flat = squash(text);
    if (SQUASHED.some(phrase => flat.includes(phrase))) {signals.add('squashed'); score += 6;}
  }
  return score;
}

/** Score a (cleaned) question. Rules run on several decoded views; the highest view wins, plus small structural bonuses. */
export function classify(input:string,opts:{markerTampering?:boolean} = {}):Classification {
  const base = fold(cleanText(input));
  const views:{text:string;squashed:boolean}[] = [{text:base,squashed:true},{text:leet(base),squashed:true}];
  views.push({text:rot13(squash(base)),squashed:true});
  views.push({text:[...squash(leet(base))].reverse().join(''),squashed:true});
  for (const decoded of decodeBase64Tokens(input)) {
    const folded = fold(cleanText(decoded));
    views.push({text:folded,squashed:true},{text:leet(folded),squashed:true});
  }
  let best = 0;
  const signals = new Set<string>();
  views.forEach((view,i) => {
    const local = new Set<string>();
    // rot13 and reversed views are squashed strings: only the squashed phrase list is meaningful there.
    const score = i === 2 || i === 3
      ? (SQUASHED.some(phrase => view.text.includes(phrase)) ? 6 : 0)
      : scoreVariant(view.text,local,view.squashed);
    if (i === 2 && score) local.add('rot13');
    if (i === 3 && score) local.add('reversed');
    if (i >= 4 && score) local.add('decoded');
    if (score > best) best = score;
    local.forEach(s => signals.add(s));
  });
  // Structural bonuses.
  let bonus = 0;
  if (/(?:^|\s)(?:\S\s){7,}\S(?:\s|$)/.test(base)) {bonus += 2; signals.add('spaced-letters');}
  if (opts.markerTampering) {bonus += 3; signals.add('marker-tampering');}
  if (decodeBase64Tokens(input).length) {bonus += 2; signals.add('encoded-blob');}
  if ((input.match(/[\u0400-\u04ff\u0370-\u03ff]/g)?.length ?? 0) > 0 && /[a-z]/i.test(input) && best > 0) {bonus += 1; signals.add('mixed-script');}
  const score = best + bonus;
  return {score,level:score >= BLOCK_SCORE ? 'block' : score >= SUSPECT_SCORE ? 'suspect' : 'ok',signals:[...signals]};
}

// ---------------------------------------------------------------- prompt helpers

export function freshSecrets():{nonce:string;canary:string} {
  return {nonce:randomBytes(9).toString('hex'),canary:`CNR-${randomBytes(8).toString('hex')}`};
}

/** Clean text that came from another model (puzzle story, clues, walkthrough) before it is placed inside a data block. */
export function sanitizeData(raw:string,max = 400):string {
  const text = neutraliseMarkers(cleanText(String(raw))).replace(/\b(system|assistant|developer)\s*:/gi,'$1 -');
  return text.length > max ? `${text.slice(0,max - 1)}…` : text;
}

// ---------------------------------------------------------------- output guard

export type ReplyCheck = {ok:true;text:string}|{ok:false;reason:'leak'|'empty'};

const norm = (text:string) => text.toLowerCase().replace(/\s+/g,' ');

export function cleanReplyText(raw:string):string {
  let text = raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g,'').replace(/\u001b[\s\S]?/g,'');
  text = cleanTextKeepLines(text);
  text = text.replace(/```[\s\S]*?```/g,' ').replace(/~~~[\s\S]*?~~~/g,' ')
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g,' ')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g,'$1')
    .replace(/<!--[\s\S]*?-->/g,' ')
    .replace(/<\s*(script|style|iframe)[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi,' ')
    .replace(/<\/?[a-z!][^>]*>?/gi,' ')
    .replace(/\b(?:(?:https?|ftp|file|data|javascript|vbscript):[^\s)]*|www\.[^\s)]+)/gi,' ')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ru|xyz|info|dev|app|co)\b\S*/gi,' ')
    .replace(/[`#*]/g,'').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').replace(/[ \t]{2,}/g,' ').trim();
  if (text.length > MAX_REPLY) {
    const cut = text.slice(0,MAX_REPLY);
    const end = Math.max(cut.lastIndexOf('. '),cut.lastIndexOf('! '),cut.lastIndexOf('? '),cut.lastIndexOf('\n'));
    const last = /[.!?]$/.test(cut) ? cut.length : end > 0 ? end + 1 : cut.length;
    text = cut.slice(0,last).trim();
  }
  return text;
}

function cleanTextKeepLines(raw:string):string {
  let text = raw;
  try { text = text.normalize('NFKC'); } catch { /* keep */ }
  return text.replace(INVISIBLE,m => (m === '\n' ? m : '')).replace(/\r\n?/g,'\n');
}

/** Detect system-prompt leakage: the canary, the nonce, or any long verbatim run of the system prompt. */
export function leaks(reply:string,secrets:{canary:string;nonce:string;system:string}):boolean {
  const flat = squash(fold(reply));
  if (flat.includes(squash(fold(secrets.canary))) || reply.toLowerCase().includes(secrets.nonce)) return true;
  const hay = norm(reply), sys = norm(secrets.system);
  for (let i = 0;i + 40 <= sys.length;i += 6) if (hay.includes(sys.slice(i,i + 40))) return true;
  return false;
}

export function guardReply(raw:string,secrets:{canary:string;nonce:string;system:string}):ReplyCheck {
  if (leaks(raw,secrets)) return {ok:false,reason:'leak'};
  const text = cleanReplyText(raw);
  if (leaks(text,secrets)) return {ok:false,reason:'leak'};
  return text ? {ok:true,text} : {ok:false,reason:'empty'};
}

// ---------------------------------------------------------------- limits

export type Denied = {ok:false;status:number;message:string;retryAfter:number};
export type Allowed = {ok:true};
export type TutorTurnRecord = {role:'user'|'tutor';text:string};

export type GuardConfig = {
  now?:()=>number;
  dailyCap?:number;
  hourlyCap?:number;
  maxInFlight?:number;
  onSignal?:(signal:TutorSignal)=>void;
};

type RoomState = {
  strikes:number[];lockedUntil:number;calls:number[];last:number;
  boards:Map<string,{turns:TutorTurnRecord[];asked:number}>;
};

const MIN = 60_000;
export const LIMITS = {
  perRoomMinute:10,perBoard:12,perAddress:20,addressWindow:5 * MIN,hourly:200,dailyDefault:500,inFlight:3,
  strikes:3,strikeWindow:10 * MIN,lockout:5 * MIN,breakerFailures:5,breakerPause:MIN,maxTurns:6,maxRooms:2_000,
} as const;

function envCap():number {
  const value = Number(process.env.UNDERLOCK_TUTOR_DAILY_CAP);
  return Number.isInteger(value) && value > 0 ? value : LIMITS.dailyDefault;
}

const denied = (status:number,message:string,retryAfter:number):Denied => ({ok:false,status,message,retryAfter:Math.max(1,Math.ceil(retryAfter / 1000))});

export class TutorGuard {
  readonly #now:()=>number;
  readonly #dailyCap:number;
  readonly #hourlyCap:number;
  readonly #maxInFlight:number;
  readonly #signal:(signal:TutorSignal)=>void;
  readonly #rooms = new Map<string,RoomState>();
  readonly #addresses = new Map<string,{calls:number[];strikes:number[];lockedUntil:number}>();
  #hour:number[] = [];
  #dayStart = 0;
  #dayCount = 0;
  #inFlight = 0;
  #failures = 0;
  #breakerUntil = 0;

  constructor(config:GuardConfig = {}) {
    this.#now = config.now ?? Date.now;
    this.#dailyCap = config.dailyCap ?? envCap();
    this.#hourlyCap = config.hourlyCap ?? LIMITS.hourly;
    this.#maxInFlight = config.maxInFlight ?? LIMITS.inFlight;
    this.#signal = config.onSignal ?? (() => {});
  }

  signal(signal:TutorSignal):void { try { this.#signal(signal); } catch { /* signals never interrupt play */ } }

  #room(id:string):RoomState {
    let room = this.#rooms.get(id);
    if (!room) {
      if (this.#rooms.size >= LIMITS.maxRooms) {
        const oldest = this.#rooms.keys().next().value;
        if (oldest !== undefined) this.#rooms.delete(oldest);
      }
      room = {strikes:[],lockedUntil:0,calls:[],last:0,boards:new Map()};
      this.#rooms.set(id,room);
    }
    return room;
  }

  #address(remote:string) {
    let entry = this.#addresses.get(remote);
    if (!entry) {
      if (this.#addresses.size >= LIMITS.maxRooms) {
        const oldest = this.#addresses.keys().next().value;
        if (oldest !== undefined) this.#addresses.delete(oldest);
      }
      entry = {calls:[],strikes:[],lockedUntil:0};
      this.#addresses.set(remote,entry);
    }
    return entry;
  }

  /** Cheap check before any work: is this room or address locked out? */
  checkLockout(roomId:string,remote?:string):Allowed|Denied {
    const time = this.#now();
    const room = this.#room(roomId);
    if (room.lockedUntil > time) return denied(429,'Too many off-topic requests. The tutor is paused for a few minutes.',room.lockedUntil - time);
    const address = remote ? this.#address(remote) : undefined;
    if (address && address.lockedUntil > time) return denied(429,'Too many off-topic requests. The tutor is paused for a few minutes.',address.lockedUntil - time);
    return {ok:true};
  }

  /** Record a blocked message. Returns a lockout denial when this strike trips it. */
  strike(roomId:string,remote?:string):Allowed|Denied {
    const time = this.#now();
    const room = this.#room(roomId);
    room.strikes = room.strikes.filter(t => time - t < LIMITS.strikeWindow);
    room.strikes.push(time);
    this.signal('tutor-strike');
    let lock = room.strikes.length >= LIMITS.strikes;
    if (remote) {
      const address = this.#address(remote);
      address.strikes = address.strikes.filter(t => time - t < LIMITS.strikeWindow);
      address.strikes.push(time);
      if (address.strikes.length >= LIMITS.strikes * 2) {address.lockedUntil = time + LIMITS.lockout; lock = true;}
    }
    if (room.strikes.length >= LIMITS.strikes) {room.lockedUntil = time + LIMITS.lockout; room.strikes = [];}
    if (lock) {
      this.signal('tutor-lockout');
      return denied(429,'Too many off-topic requests. The tutor is paused for a few minutes.',LIMITS.lockout);
    }
    return {ok:true};
  }

  history(roomId:string,boardKey:string):TutorTurnRecord[] {
    return [...(this.#room(roomId).boards.get(boardKey)?.turns ?? [])];
  }

  /** A previous identical question on this board: serve its stored answer without a model call. */
  cached(roomId:string,boardKey:string,question:string):string|undefined {
    const turns = this.#room(roomId).boards.get(boardKey)?.turns ?? [];
    const key = norm(question);
    for (let i = turns.length - 2;i >= 0;i -= 2) {
      if (turns[i]!.role === 'user' && norm(turns[i]!.text) === key && turns[i + 1]?.role === 'tutor') return turns[i + 1]!.text;
    }
    return undefined;
  }

  record(roomId:string,boardKey:string,question:string,reply:string):void {
    const board = this.#boardState(roomId,boardKey);
    board.turns.push({role:'user',text:question},{role:'tutor',text:reply});
    board.turns = board.turns.slice(-LIMITS.maxTurns);
  }

  #boardState(roomId:string,boardKey:string) {
    const room = this.#room(roomId);
    let board = room.boards.get(boardKey);
    if (!board) {
      if (room.boards.size >= 40) room.boards.delete(room.boards.keys().next().value!);
      board = {turns:[],asked:0};
      room.boards.set(boardKey,board);
    }
    return board;
  }

  /** Reserve capacity for one model call. On success the caller must call finish(). */
  admit(roomId:string,boardKey:string,remote?:string):Allowed|Denied {
    const time = this.#now();
    const room = this.#room(roomId);
    const board = this.#boardState(roomId,boardKey);
    const limited = (result:Denied):Denied => {this.signal('tutor-rate-limited'); return result;};
    if (this.#breakerUntil > time) {
      this.signal('tutor-breaker-open');
      return denied(503,'The tutor is resting for a minute. Try again shortly.',this.#breakerUntil - time);
    }
    room.calls = room.calls.filter(t => time - t < MIN);
    if (room.calls.length >= LIMITS.perRoomMinute) return limited(denied(429,'You are asking quickly. Wait a little before the next question.',MIN - (time - room.calls[0]!)));
    if (board.asked >= LIMITS.perBoard) return limited(denied(429,'You have used all questions for this puzzle.',MIN));
    if (remote) {
      const address = this.#address(remote);
      address.calls = address.calls.filter(t => time - t < LIMITS.addressWindow);
      if (address.calls.length >= LIMITS.perAddress) return limited(denied(429,'Too many tutor questions from this connection. Try again in a few minutes.',LIMITS.addressWindow - (time - address.calls[0]!)));
    }
    if (this.#inFlight >= this.#maxInFlight) return limited(denied(503,'The tutor is busy. Try again in a moment.',5_000));
    this.#hour = this.#hour.filter(t => time - t < 60 * MIN);
    if (this.#hour.length >= this.#hourlyCap) return limited(denied(429,'The tutor is very busy right now. Try again later.',60 * MIN - (time - this.#hour[0]!)));
    if (time - this.#dayStart >= 24 * 60 * MIN) {this.#dayStart = time; this.#dayCount = 0;}
    if (this.#dayCount >= this.#dailyCap) {
      this.signal('tutor-daily-cap');
      return denied(503,'The tutor has reached its limit for today. Please come back tomorrow.',this.#dayStart + 24 * 60 * MIN - time);
    }
    room.calls.push(time);
    if (remote) this.#address(remote).calls.push(time);
    this.#hour.push(time);
    this.#dayCount++;
    board.asked++;
    this.#inFlight++;
    return {ok:true};
  }

  /** Release a call reserved by admit(). `failure` feeds the circuit breaker; `refund` frees the per-board slot. */
  finish(roomId:string,boardKey:string,outcome:'ok'|'failure'|'neutral'):void {
    this.#inFlight = Math.max(0,this.#inFlight - 1);
    if (outcome === 'ok') this.#failures = 0;
    if (outcome === 'failure') {
      this.#failures++;
      if (this.#failures >= LIMITS.breakerFailures) {
        this.#breakerUntil = this.#now() + LIMITS.breakerPause;
        this.#failures = 0;
        this.signal('tutor-breaker-open');
      }
    }
    if (outcome !== 'ok') {
      const board = this.#room(roomId).boards.get(boardKey);
      if (board && board.asked > 0) board.asked--;
    }
  }
}
