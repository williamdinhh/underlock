import {createServer} from 'node:http';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {readFile, realpath} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {ApiFailure,Workshop} from './workshop.ts';
import type {Command} from './workshop.ts';
import {LIMITS} from './schema.ts';
import type {ChallengeInput,StudioDifficulty} from '../shared/challenge.ts';

const TOKEN = /^[a-z0-9_-]{1,64}$/i;
const COOKIE = 'underlock_room';
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const MIME:Record<string,string> = {
  '.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.webp':'image/webp',
  '.ico':'image/x-icon',
  '.woff2':'font/woff2',
  '.avif':'image/avif',
  '.jpg':'image/jpeg',
};
const CSP = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'";

function json(response:ServerResponse,status:number,body:unknown,extra:Record<string,string> = {}):void {
  response.writeHead(status,{
    'content-type':'application/json; charset=utf-8',
    'cache-control':'no-store',
    ...extra,
  });
  response.end(JSON.stringify(body));
}

function securityHeaders(response:ServerResponse):void {
  response.setHeader('x-content-type-options','nosniff');
  response.setHeader('referrer-policy','no-referrer');
  response.setHeader('x-frame-options','DENY');
  response.setHeader('content-security-policy',CSP);
}

const TUTOR_BODY_MAX = 8_192; // Tighten to 2_048 once the client stops sending its own copy of `history`.

function pathnameOf(request:IncomingMessage):string {
  try { return new URL(request.url ?? '/','http://127.0.0.1').pathname; } catch { return ''; }
}

function roomId(request:IncomingMessage):string|undefined {
  const value = request.headers.cookie?.split(';').find((item) => item.trimStart().startsWith(`${COOKIE}=`))
    ?.trim().slice(COOKIE.length + 1);
  return value && TOKEN.test(value) ? value : undefined;
}

function assertSameOrigin(request:IncomingMessage):void {
  const host = request.headers.host ?? '';
  const origin = request.headers.origin;
  if ((origin && origin.toLowerCase() !== `http://${host.toLowerCase()}`) ||
      ['cross-site','same-site'].includes(String(request.headers['sec-fetch-site']))) {
    throw new ApiFailure(403,'This request did not originate from the workshop.');
  }
}

async function readBody(request:IncomingMessage,maxBytes=2_048,uniqueKeys:readonly string[] = []):Promise<Record<string,unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume();
    throw new ApiFailure(415,'Send a JSON request.');
  }
  const size = Number(request.headers['content-length']);
  if (size > maxBytes) {
    request.resume();
    throw new ApiFailure(413,'The workshop request is too large.');
  }
  const chunks:Buffer[] = [];
  let total = 0;
  for await (const chunk of request.iterator({destroyOnReturn:false})) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) {
      request.resume();
      throw new ApiFailure(413,'The workshop request is too large.');
    }
    chunks.push(buffer);
  }
  try {
    const text = Buffer.concat(chunks).toString('utf8');
    // JSON.parse keeps the last duplicate key; refuse bodies that repeat a guarded key.
    for (const key of uniqueKeys) {
      if ((text.match(new RegExp(`(?<!\\\\)"${key}"\\s*:`,'g'))?.length ?? 0) > 1) throw new ApiFailure(400,'Unexpected or missing request fields.');
    }
    const parsed:unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string,unknown>;
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    /* Deliberately emit the same public error for every JSON parse failure. */
  }
  throw new ApiFailure(400,'That JSON request is not valid.');
}

function identifier(value:unknown):string {
  if (typeof value !== 'string' || !TOKEN.test(value)) throw new ApiFailure(400,'That workshop identifier is not valid.');
  return value;
}

function fields(body:Record<string,unknown>,...expected:string[]):void {
  if (Object.keys(body).length !== expected.length || expected.some((name) => !Object.hasOwn(body,name))) {
    throw new ApiFailure(400,'Unexpected or missing request fields.');
  }
}

function challengeInput(body:Record<string,unknown>):ChallengeInput {
  if (body.mode === 'machine') {
    fields(body,'mode','spec');
    return {mode:'machine',spec:body.spec};
  }
  if (body.mode !== 'teaser' && body.mode !== 'idea') throw new ApiFailure(400,'Choose a challenge type.');
  const hasAnswer = body.mode === 'teaser' && Object.hasOwn(body,'answer');
  fields(body,'mode','prompt',...(hasAnswer ? ['answer'] : []));
  const max = body.mode === 'idea' ? 160 : 2000;
  if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > max) {
    throw new ApiFailure(400,`Enter a description of 1–${max} characters.`);
  }
  const prompt = body.prompt.trim();
  if (body.mode === 'idea') return {mode:'idea',prompt};
  if (hasAnswer && (typeof body.answer !== 'string' || !body.answer.trim() || body.answer.length > 160)) {
    throw new ApiFailure(400,'The answer must be 1–160 characters when provided.');
  }
  return {mode:'teaser',prompt,...(typeof body.answer === 'string' ? {answer:body.answer.trim()} : {})};
}

function studioDifficulty(body:Record<string,unknown>,allowAdaptive:boolean):StudioDifficulty|'adaptive' {
  if (Object.keys(body).length === 0) return 'expert';
  fields(body,'difficulty');
  const value = body.difficulty;
  if (allowAdaptive && value === 'adaptive') return value;
  if (value !== 'hard' && value !== 'expert' && value !== 'master' && value !== 'impossible') {
    throw new ApiFailure(400,'Choose a puzzle difficulty.');
  }
  return value;
}

function readCommand(pathname:string, body:Record<string,unknown>):Command {
  switch (pathname) {
    case '/api/action':
      fields(body,'puzzleId','actionId');
      return {type:'action',actionId:identifier(body.actionId)};
    case '/api/open':
      fields(body,'puzzleId','readyToken');
      return {type:'open',readyToken:identifier(body.readyToken)};
    case '/api/difficulty':
      fields(body,'puzzleId','direction');
      if (body.direction !== 'easier' && body.direction !== 'harder' && body.direction !== 'adaptive') {
        throw new ApiFailure(400,'Choose adaptive, easier, or harder.');
      }
      return {type:'difficulty',direction:body.direction};
    case '/api/mechanic': {
      fields(body,'puzzleId','mechanic');
      const {mechanic} = body;
      if (mechanic !== 'mix' && mechanic !== 'sequence' && mechanic !== 'routing' && mechanic !== 'hybrid' && mechanic !== 'balance') {
        throw new ApiFailure(400,'Choose one of the supported puzzle types.');
      }
      return {type:'mechanic',mechanic};
    }
    case '/api/calibrate': {
      const legacyPrediction = Object.hasOwn(body,'predictsRoute');
      fields(body,'puzzleId','mechanic','pace',...(legacyPrediction ? ['predictsRoute'] : []));
      const {mechanic,pace,predictsRoute} = body;
      if ((mechanic !== 'mix' && mechanic !== 'sequence' && mechanic !== 'routing' && mechanic !== 'hybrid' && mechanic !== 'balance') ||
          (pace !== 'guided' && pace !== 'balanced' && pace !== 'expert' && pace !== 'master') || (legacyPrediction && typeof predictsRoute !== 'boolean')) {
        throw new ApiFailure(400,'Choose a puzzle type and starting challenge level.');
      }
      return {type:'calibrate',profile:{mechanic,pace}};
    }
    case '/api/reset':
    case '/api/hint':
    case '/api/prepare':
    case '/api/retry':
      fields(body,'puzzleId');
      return {type:pathname.slice(5) as 'reset'|'hint'|'prepare'|'retry'};
    default:
      throw new ApiFailure(404,'Workshop endpoint not found.');
  }
}

async function staticFile(response:ServerResponse, root:string, pathname:string, head:boolean):Promise<void> {
  if (pathname === '/') pathname = '/index.html';
  // Explicit files only; no source maps, dotfiles, or paths outside the built client.
  const type = MIME[extname(pathname)];
  if (!type || !/^\/(?:assets\/)?[\w][\w.-]*$/.test(pathname) || pathname.includes('..')) {
    throw new ApiFailure(404,'Not found.');
  }
  let bytes:Buffer;
  try {
    const realRoot = await realpath(root);
    const file = await realpath(resolve(realRoot,`.${pathname}`));
    if (!file.startsWith(realRoot + sep)) throw Error('outside dist');
    bytes = await readFile(file);
  } catch {
    if (pathname === '/index.html') throw new ApiFailure(503,'Build the app before starting the workshop.');
    throw new ApiFailure(404,'Not found.');
  }
  response.writeHead(200,{
    'content-type':type,
    'content-length':bytes.length,
    'cache-control':pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  response.end(head ? undefined : bytes);
}

export function createHttpApp(workshop:Workshop,{dist=resolve('dist')}: {dist?:string} = {}) {
  const server = createServer({requestTimeout:10_000,headersTimeout:5_000,keepAliveTimeout:3_000},(request,response) => {
    securityHeaders(response);
    const route = async () => {
      const host = request.headers.host ?? '';
      if (!LOCAL_HOST.test(host)) throw new ApiFailure(403,'Workshop is available on localhost only.');
      const target = request.url ?? '/';
      if (!target.startsWith('/') || target.startsWith('//')) throw new ApiFailure(400,'Invalid request path.');
      const pathname = new URL(target,'http://127.0.0.1').pathname;
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        if (pathname === '/api/state' && request.method === 'GET') {
          assertSameOrigin(request);
          return json(response,200,workshop.view(roomId(request)));
        }
        if (request.method !== 'POST') throw new ApiFailure(405,'Use the workshop application to call this endpoint.');
        assertSameOrigin(request);
        const body = await readBody(request,pathname === '/api/challenge' ? LIMITS.bytes + 128 : pathname === '/api/tutor' ? TUTOR_BODY_MAX : undefined,pathname === '/api/tutor' ? ['kind','boardId','step','message','history'] : []);
        if (pathname === '/api/session') {
          fields(body);
          const {id,snapshot} = workshop.session(roomId(request));
          response.setHeader('set-cookie',`${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=7200`);
          return json(response,200,snapshot);
        }
        if (pathname === '/api/code-guess' || pathname === '/api/code-coach') {
          fields(body,'boardId','guess');
          const {guess} = body;
          if (typeof guess !== 'string' || !/^\d{5}$/.test(guess) || new Set(guess).size !== 5) {
            throw new ApiFailure(400,'Enter five different digits.');
          }
          const boardId = identifier(body.boardId);
          if (pathname === '/api/code-guess') return json(response,200,workshop.guessCode(roomId(request),boardId,guess));
          const controller = new AbortController();
          const disconnect = () => controller.abort();
          if (response.destroyed) return;
          response.once('close',disconnect);
          try {
            const result = await workshop.coachGuess(roomId(request),boardId,guess,controller.signal);
            if (!response.destroyed) return json(response,200,result);
            return;
          } finally {
            response.off('close',disconnect);
          }
        }
        if (pathname === '/api/code-replay') {
          fields(body,'boardId');
          return json(response,200,workshop.revealCode(roomId(request),identifier(body.boardId)));
        }
        if (pathname === '/api/code-hint') {
          fields(body,'boardId');
          return json(response,200,workshop.hintCode(roomId(request),identifier(body.boardId)));
        }
        if (pathname === '/api/assembly-guess') {
          fields(body,'boardId','order');
          const {order} = body;
          if (!Array.isArray(order) || order.length > 9) throw new ApiFailure(400,'Enter a tile arrangement.');
          return json(response,200,workshop.guessAssembly(roomId(request),identifier(body.boardId),order.map(identifier)));
        }
        if (pathname === '/api/assembly-hint' || pathname === '/api/assembly-replay') {
          const hasSlots = pathname === '/api/assembly-hint' && Object.hasOwn(body,'slots');
          fields(body,'boardId',...(hasSlots ? ['slots'] : []));
          if (hasSlots && (!Array.isArray(body.slots) || body.slots.length !== 6 || body.slots.some(slot=>slot !== null && typeof slot !== 'string'))) {
            throw new ApiFailure(400,'Provide six valid positions.');
          }
          const boardId = identifier(body.boardId);
          const data = pathname === '/api/assembly-hint' ? workshop.hintAssembly(roomId(request),boardId,hasSlots ? body.slots as (string|null)[] : undefined) :
            workshop.revealAssembly(roomId(request),boardId);
          return json(response,200,data);
        }
        if (pathname === '/api/tutor') {
          // `history` is accepted for older clients but ignored: the server keeps the conversation itself.
          fields(body,'kind','boardId','step','message',...(Object.hasOwn(body,'history') ? ['history'] : []));
          const {kind,step,message,history} = body;
          if (kind !== 'logic' && kind !== 'liars' && kind !== 'assembly') throw new ApiFailure(400,'Choose a puzzle kind.');
          if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step > 100) throw new ApiFailure(400,'Choose a valid step.');
          if (typeof message !== 'string' || message.length > 2_000) throw new ApiFailure(400,'Write a question of up to 400 characters.');
          if (history !== undefined && (!Array.isArray(history) || history.length > 24)) throw new ApiFailure(400,'Provide the recent chat.');
          const boardId = identifier(body.boardId);
          const controller = new AbortController();
          const disconnect = () => controller.abort();
          if (response.destroyed) return;
          response.once('close',disconnect);
          try {
            const result = await workshop.askTutor(roomId(request),{kind,boardId,step,message},controller.signal,request.socket.remoteAddress);
            if (!response.destroyed) return json(response,200,result);
            return;
          } finally {
            response.off('close',disconnect);
          }
        }
        if (pathname === '/api/logic-practice') {
          fields(body);
          return json(response,200,workshop.practiceLogic(roomId(request)));
        }
        if (pathname === '/api/logic-guess' || pathname === '/api/logic-hint') {
          const hasGrid = Object.hasOwn(body,'grid');
          fields(body,'boardId',...(hasGrid ? ['grid'] : []));
          const {grid} = body;
          if (hasGrid && (!Array.isArray(grid) || grid.length > 6 || grid.some(row => !Array.isArray(row) || row.length > 6))) throw new ApiFailure(400,'Provide a valid grid.');
          if (pathname === '/api/logic-guess' && !hasGrid) throw new ApiFailure(400,'Provide a grid.');
          const boardId = identifier(body.boardId);
          return json(response,200,pathname === '/api/logic-guess' ? workshop.guessLogic(roomId(request),boardId,grid) :
            workshop.hintLogic(roomId(request),boardId,hasGrid ? grid : undefined));
        }
        if (pathname === '/api/logic-replay') {
          fields(body,'boardId');
          return json(response,200,workshop.revealLogic(roomId(request),identifier(body.boardId)));
        }
        if (pathname === '/api/liars-practice') {
          fields(body);
          return json(response,200,workshop.practiceLiars(roomId(request)));
        }
        if (pathname === '/api/liars-guess' || pathname === '/api/liars-hint') {
          const hasStates = Object.hasOwn(body,'states');
          fields(body,'boardId',...(hasStates ? ['states'] : []));
          const {states} = body;
          if (hasStates && (!Array.isArray(states) || states.length > 6 || states.some(v => !Number.isInteger(v)))) throw new ApiFailure(400,'Provide valid picks.');
          if (pathname === '/api/liars-guess' && !hasStates) throw new ApiFailure(400,'Provide your picks.');
          const boardId = identifier(body.boardId);
          return json(response,200,pathname === '/api/liars-guess' ? workshop.guessLiars(roomId(request),boardId,states) :
            workshop.hintLiars(roomId(request),boardId,hasStates ? states : undefined));
        }
        if (pathname === '/api/liars-replay') {
          fields(body,'boardId');
          return json(response,200,workshop.revealLiars(roomId(request),identifier(body.boardId)));
        }
        if (pathname === '/api/next-generated' && Object.hasOwn(body,'fallback')) {
          fields(body,'fallback','difficulty');
          if (body.fallback !== true) throw new ApiFailure(400,'Choose a valid fallback option.');
          const difficulty = studioDifficulty({difficulty:body.difficulty},true);
          return json(response,200,workshop.readyBankPuzzle(roomId(request),difficulty));
        }
        if (pathname === '/api/challenge' || pathname === '/api/code-board' || pathname === '/api/surprise' || pathname === '/api/next-generated' || pathname === '/api/assembly-board' || pathname === '/api/linked-board' || pathname === '/api/escape-board' || pathname === '/api/drift-board' || pathname === '/api/logic-board' || pathname === '/api/liars-board') {
          const input = pathname === '/api/challenge' ? challengeInput(body) : undefined;
          if (pathname === '/api/next-generated' && !Object.hasOwn(body,'difficulty')) throw new ApiFailure(400,'Choose a puzzle difficulty.');
          const difficulty = input ? 'expert' : studioDifficulty(body,pathname === '/api/surprise' || pathname === '/api/next-generated' || pathname === '/api/drift-board');
          const controller = new AbortController();
          const disconnect = () => controller.abort();
          if (response.destroyed) return;
          response.once('close',disconnect);
          try {
            const result = input ? await workshop.challenge(roomId(request),input,controller.signal) :
              await workshop.createCode(roomId(request),controller.signal,pathname === '/api/surprise' || pathname === '/api/next-generated',difficulty,
                pathname === '/api/assembly-board' ? 'assembly' : pathname === '/api/linked-board' ? 'linked' :
                  pathname === '/api/escape-board' ? 'escape' : pathname === '/api/drift-board' ? 'drift' : pathname === '/api/logic-board' ? 'logic' : pathname === '/api/liars-board' ? 'liars' : 'code',pathname === '/api/next-generated');
            if (!response.destroyed) return json(response,200,result);
            return;
          } finally {
            response.off('close',disconnect);
          }
        }
        const command = readCommand(pathname,body);
        return json(response,200,workshop.dispatch(roomId(request),identifier(body.puzzleId),command));
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new ApiFailure(405,'Method not supported.');
      await staticFile(response,dist,pathname,request.method === 'HEAD');
    };
    void route().catch((error:unknown) => {
      if (response.destroyed || response.headersSent) return;
      if (error instanceof ApiFailure) {
        const wait = error.retryAfter ?? ((error.status === 429 || error.status === 503) && pathnameOf(request) === '/api/tutor' ? 5 : undefined);
        return json(response,error.status,{error:error.message},wait !== undefined ? {'retry-after':String(wait)} : {});
      }
      return json(response,500,{error:'The workshop could not complete this request.'});
    });
  });
  server.maxHeadersCount = 48;
  server.maxConnections = 96;
  return server;
}
