import {createServer} from 'node:net';

export interface ToolCall {
  id: string;
  type: 'function';
  function: {name: string; arguments: string};
}

export type ModelMessage =
  | {role:'system'|'user'; content:string}
  | {role:'assistant'; content:string|null; tool_calls?:ToolCall[]}
  | {role:'tool'; tool_call_id:string; content:string};

export interface ModelTool {
  type: 'function';
  function: {name:string; description:string; parameters:Record<string,unknown>};
}

/**
 * What a model call is for. Local bookkeeping only: it is never sent to the gateway (configuredTransport builds the body field by field).
 * designer: wrote the puzzle structure and text. themer: supplied only a title or tile names for a structure drawn by code.
 * solver: blind solver that sees only public text or controls. tool-solver: solver that is handed server tools which filter or route.
 */
export type ModelRole = 'designer'|'themer'|'solver'|'tool-solver'|'coach'|'tutor'|'wording'|'reviewer';

export interface ModelRequest {
  /** Required by convention at every call site; an untagged call is counted as `untagged` and a test fails on it. */
  role?: ModelRole;
  messages: ModelMessage[];
  tools?: ModelTool[];
  maxTokens: number;
  /** Optional sampling temperature (0-2). Sent to the gateway only when set. */
  temperature?: number;
}

export interface ModelResponse {
  message: Extract<ModelMessage,{role:'assistant'}>;
  usage?: {prompt_tokens:number; completion_tokens:number};
  cost?: number;
}

export interface ModelTransport {
  model: string;
  complete(request:ModelRequest, signal:AbortSignal): Promise<ModelResponse>;
}

export interface ModelRouting {
  playtestTransport?:ModelTransport;
  complexRevisionTransport?:ModelTransport;
  tutorTransport?:ModelTransport;
}

type ModelFailureCode = 'budget'|'process-limit'|'timeout'|'cancelled'|'busy'|'provider'|'rate-limit'|'protocol';

export class ModelFailure extends Error {
  readonly code:ModelFailureCode;
  constructor(code:ModelFailureCode) {
    super(code);
    this.code = code;
  }
}

export interface ModelStats {
  calls: number;
  dispatched: number;
  reservedTokens: number;
  promptTokens: number;
  completionTokens: number;
  unreportedUsage: number;
  reportedCost: number;
  unreportedCost: number;
}

export class ModelBudget {
  transportFailure?:'provider'|'rate-limit';
  readonly signal: AbortSignal;
  readonly #controller = new AbortController();
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly #maxCalls: number;
  readonly #maxReservedTokens: number;
  readonly #roles: Record<string,number> = {};
  readonly #stats: ModelStats = {calls:0,dispatched:0,reservedTokens:0,promptTokens:0,completionTokens:0,unreportedUsage:0,reportedCost:0,unreportedCost:0};

  constructor({maxCalls,timeoutMs,maxReservedTokens=160_000,signal}:{
    maxCalls:number; timeoutMs:number; maxReservedTokens?:number; signal?:AbortSignal;
  }) {
    this.#maxCalls = maxCalls;
    this.#maxReservedTokens = maxReservedTokens;
    this.signal = signal ? AbortSignal.any([this.#controller.signal,signal]) : this.#controller.signal;
    this.#timer = setTimeout(() => this.#controller.abort(new ModelFailure('timeout')), timeoutMs);
    this.#timer.unref();
  }

  get stats(): ModelStats { return {...this.#stats}; }
  /** Calls that passed the budget gate, by declared role. */
  get roles(): Readonly<Record<string,number>> { return {...this.#roles}; }
  dispose(): void {
    clearTimeout(this.#timer);
    this.#controller.abort(new ModelFailure('cancelled'));
  }

  reserve(request:ModelRequest): void {
    if (this.signal.aborted) throw abortReason(this.signal);
    // UTF-8 bytes + completion allowance is a conservative local reservation, not provider usage.
    const tokens = Buffer.byteLength(JSON.stringify(request.messages)) +
      Buffer.byteLength(JSON.stringify(request.tools ?? [])) + request.maxTokens;
    if (request.maxTokens < 1 || request.maxTokens > 8_000 || this.#stats.calls >= this.#maxCalls ||
        this.#stats.reservedTokens + tokens > this.#maxReservedTokens) throw new ModelFailure('budget');
    this.#stats.calls++;
    this.#roles[request.role ?? 'untagged'] = (this.#roles[request.role ?? 'untagged'] ?? 0) + 1;
    this.#stats.reservedTokens += tokens;
  }

  dispatched(): void { this.#stats.dispatched++; }

  record(result?:ModelResponse): void {
    if (result?.usage) {
      this.#stats.promptTokens += result.usage.prompt_tokens;
      this.#stats.completionTokens += result.usage.completion_tokens;
    } else this.#stats.unreportedUsage++;
    if (result?.cost !== undefined) this.#stats.reportedCost += result.cost;
    else this.#stats.unreportedCost++;
  }
}

function abortReason(signal:AbortSignal): ModelFailure {
  return signal.reason instanceof ModelFailure ? signal.reason : new ModelFailure('cancelled');
}

interface WaitingCall {
  start: () => void;
}

export class ModelPool {
  readonly #concurrency: number;
  readonly #maxQueued: number;
  readonly #maxTotalCalls: number;
  #reservedCalls = 0;
  #active = 0;
  #queue: WaitingCall[] = [];

  constructor({concurrency=2,maxQueued=8,maxTotalCalls=Infinity}: {concurrency?:number;maxQueued?:number;maxTotalCalls?:number} = {}) {
    this.#concurrency = Math.max(1, Math.min(2, Math.trunc(concurrency) || 1));
    this.#maxQueued = Math.max(0, Math.min(32, Math.trunc(maxQueued) || 0));
    this.#maxTotalCalls = maxTotalCalls;
  }

  get inFlight(): number { return this.#active; }
  get queued(): number { return this.#queue.length; }
  get exhausted(): boolean { return this.#reservedCalls >= this.#maxTotalCalls; }

  complete(transport:ModelTransport, request:ModelRequest, budget:ModelBudget): Promise<ModelResponse> {
    if (this.#reservedCalls >= this.#maxTotalCalls) return Promise.reject(new ModelFailure('process-limit'));
    try { budget.reserve(request); }
    catch (error) { return Promise.reject(error); }
    if (this.#active >= this.#concurrency && this.#queue.length >= this.#maxQueued) {
      return Promise.reject(new ModelFailure('busy'));
    }

    this.#reservedCalls++;
    return new Promise((resolve,reject) => {
      let started = false;
      const onAbort = () => {
        if (!started) {
          this.#queue = this.#queue.filter((item) => item !== slot);
          this.#drain();
        }
        reject(abortReason(budget.signal));
      };
      const slot: WaitingCall = {
        start: () => {
          if (budget.signal.aborted) {
            budget.signal.removeEventListener('abort',onAbort);
            reject(abortReason(budget.signal));
            return;
          }
          started = true;
          this.#active++;
          // Reject the caller promptly when canceled, but never release a real transport permit until settlement.
          void Promise.resolve()
            .then(() => {
              if (budget.signal.aborted) throw abortReason(budget.signal);
              budget.dispatched();
              return transport.complete(request,budget.signal);
            })
            .then((result) => {budget.record(result); resolve(result);}, (error:unknown) => {
              budget.record();
              const failure = error instanceof ModelFailure ? error : new ModelFailure('provider');
              if (failure.code === 'provider' || failure.code === 'rate-limit') budget.transportFailure = failure.code;
              reject(failure);
            })
            .finally(() => {
              budget.signal.removeEventListener('abort',onAbort);
              this.#active--;
              this.#drain();
            });
        },
      };
      budget.signal.addEventListener('abort',onAbort,{once:true});
      this.#queue.push(slot);
      this.#drain();
    });
  }

  #drain(): void {
    while (this.#active < this.#concurrency && this.#queue.length) this.#queue.shift()?.start();
  }
}

export const LIVE_LEASE_PORT = 48173;
export const DEFAULT_MODEL = 'external/opus-5-5';
const DEFAULT_PLAYTEST_MODEL = 'external/sonnet-5-5';
const DEFAULT_TUTOR_MODEL = 'external/haiku-5-5';

export function configuredConcurrency():number {
  return Math.max(1, Math.min(2, Math.trunc(Number(process.env.LITELLM_CONCURRENCY?.trim() || '2')) || 1));
}

export async function acquireLiveLease(port=LIVE_LEASE_PORT): Promise<{close():Promise<void>}|undefined> {
  const handle = createServer((socket) => socket.destroy());
  return new Promise((resolve,reject) => {
    handle.once('error',(error:NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') resolve(undefined);
      else reject(error);
    });
    handle.listen({port,host:'127.0.0.1',exclusive:true},() => {
      resolve({close:() => new Promise((done) => handle.close(() => done()))});
    });
  });
}

function object(value:unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readProviderJson(response:Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new ModelFailure('protocol');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128 * 1024) {
        await reader.cancel();
        throw new ModelFailure('protocol');
      }
      text += decoder.decode(value,{stream:true});
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (error) {
    if (error instanceof ModelFailure) throw error;
    throw new ModelFailure('protocol');
  } finally {
    reader.releaseLock();
  }
}

function parseResponse(data:unknown, costHeader:string|null): ModelResponse {
  if (!object(data) || !Array.isArray(data.choices) || !object(data.choices[0]) || !object(data.choices[0].message)) {
    throw new ModelFailure('protocol');
  }
  const raw = data.choices[0].message;
  if (raw.content != null && typeof raw.content !== 'string') throw new ModelFailure('protocol');
  const message:ModelResponse['message'] = {role:'assistant',content:raw.content ?? null};
  if (raw.tool_calls != null) {
    if (!Array.isArray(raw.tool_calls) || raw.tool_calls.length > 12) throw new ModelFailure('protocol');
    const ids = new Set<string>();
    message.tool_calls = raw.tool_calls.map((call:unknown) => {
      if (!object(call) || !object(call.function) || call.type !== 'function' ||
          typeof call.id !== 'string' || call.id.length < 1 || call.id.length > 150 || ids.has(call.id) ||
          typeof call.function.name !== 'string' || call.function.name.length > 70 ||
          typeof call.function.arguments !== 'string' || call.function.arguments.length > 2_000) throw new ModelFailure('protocol');
      ids.add(call.id);
      return {id:call.id,type:'function',function:{name:call.function.name,arguments:call.function.arguments}};
    });
  }
  const result:ModelResponse = {message};
  if (object(data.usage) &&
      typeof data.usage.prompt_tokens === 'number' && Number.isSafeInteger(data.usage.prompt_tokens) && data.usage.prompt_tokens >= 0 &&
      typeof data.usage.completion_tokens === 'number' && Number.isSafeInteger(data.usage.completion_tokens) && data.usage.completion_tokens >= 0) {
    result.usage = {prompt_tokens:data.usage.prompt_tokens,completion_tokens:data.usage.completion_tokens};
  }
  const cost = costHeader?.trim() ? Number(costHeader) : NaN;
  if (Number.isFinite(cost) && cost >= 0) result.cost = cost;
  return result;
}

export function configuredTransport(env:NodeJS.ProcessEnv = process.env, model=env.LITELLM_MODEL?.trim() || DEFAULT_MODEL): ModelTransport|undefined {
  const key = env.LITELLM_API_KEY?.trim();
  const base = env.LITELLM_BASE_URL?.trim();
  if (!key || !base || env.UNDERLOCK_OFFLINE === '1') return undefined;
  let url: URL;
  try { url = new URL(base); } catch { return undefined; }
  const localHttp = url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.search || url.hash) return undefined;
  const path = url.pathname.replace(/\/+$/,'');
  // Proxies may serve their OpenAI-compatible router at either / or /v1.
  url.pathname = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;
  if (!/^[\w./:-]{1,128}$/.test(model)) return undefined;

  return {
    model,
    async complete(request, signal) {
      let response:Response;
      try {
        response = await fetch(url,{
          method:'POST',
          headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},
          body:JSON.stringify({
            model,messages:request.messages,max_tokens:request.maxTokens,
            ...(request.tools?.length ? {tools:request.tools} : {}),
            ...(typeof request.temperature === 'number' && request.temperature >= 0 && request.temperature <= 2 ? {temperature:request.temperature} : {}),
          }),
          redirect:'error',
          signal,
        });
      } catch {
        if (signal.aborted) throw abortReason(signal);
        throw new ModelFailure('provider');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new ModelFailure(response.status === 429 ? 'rate-limit' : 'provider');
      }
      return parseResponse(await readProviderJson(response),response.headers.get('x-litellm-response-cost'));
    },
  };
}

export function configuredModelRouting(primary:ModelTransport, env:NodeJS.ProcessEnv = process.env):ModelRouting {
  const forRole = (alias:string|undefined) => alias && alias !== primary.model ? configuredTransport(env,alias) : undefined;
  const playtest = env.LITELLM_PLAYTEST_MODEL?.trim() || (primary.model === DEFAULT_MODEL ? DEFAULT_PLAYTEST_MODEL : undefined);
  const tutor = env.LITELLM_TUTOR_MODEL?.trim() || (primary.model === DEFAULT_MODEL ? DEFAULT_TUTOR_MODEL : undefined);
  return {
    playtestTransport:forRole(playtest),
    complexRevisionTransport:forRole(env.LITELLM_COMPLEX_MODEL?.trim()),
    tutorTransport:forRole(tutor),
  };
}
