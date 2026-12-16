import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createServer as createTcpServer} from 'node:net';
import {createServer as createHttpServer} from 'node:http';
import {setImmediate,setTimeout} from 'node:timers/promises';
import {acquireLiveLease,configuredModelRouting,configuredTransport,ModelBudget,ModelFailure,ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';

const REQUEST:ModelRequest = {messages:[{role:'user',content:'Test the workshop.'}],maxTokens:32};
const RESPONSE:ModelResponse = {message:{role:'assistant',content:'ok'},usage:{prompt_tokens:8,completion_tokens:2}};

test('queued and running calls share a real permit cap even when transport ignores abort', async () => {
  const pool = new ModelPool();
  const calls:((value:ModelResponse)=>void)[] = [];
  let inFlight = 0;
  let peak = 0;
  const transport:ModelTransport = {model:'fixture',complete:() => new Promise((resolve) => {
    peak = Math.max(peak,++inFlight);
    calls.push((result) => {inFlight--;resolve(result);});
  })};
  const controls = Array.from({length:4},() => new AbortController());
  const budgets = controls.map(({signal}) => new ModelBudget({maxCalls:1,timeoutMs:500,signal}));
  try {
    const pending = budgets.map((budget) => pool.complete(transport,REQUEST,budget));
    const runningAbort = assert.rejects(pending[0],{code:'cancelled'});
    const queuedAbort = assert.rejects(pending[2],{code:'cancelled'});
    await setImmediate();
    assert.equal(calls.length,2);
    assert.equal(pool.queued,2);
    controls[0].abort();
    controls[2].abort();
    await Promise.all([runningAbort,queuedAbort]);
    assert.equal(pool.inFlight,2);
    assert.equal(pool.queued,1);
    assert.equal(budgets[2].stats.calls,1);
    assert.equal(budgets[2].stats.dispatched,0);
    calls[0](RESPONSE);
    await setImmediate();
    assert.equal(calls.length,3);
    assert.equal(peak,2);
    calls[1](RESPONSE);
    calls[2](RESPONSE);
    await Promise.all([pending[1],pending[3]]);
    assert.deepEqual(budgets[3].stats,{calls:1,dispatched:1,reservedTokens:Buffer.byteLength(JSON.stringify(REQUEST.messages)) + 2 + REQUEST.maxTokens,promptTokens:8,
      completionTokens:2,unreportedUsage:0,reportedCost:0,unreportedCost:1});
  } finally {
    for (const budget of budgets) budget.dispose();
    for (const resolve of calls) resolve(RESPONSE);
  }
});

test('absolute deadlines include queue wait and exhausted reservation budgets fail without dispatch',async () => {
  const pool = new ModelPool({concurrency:1});
  let calls = 0;
  let release = () => {};
  const transport:ModelTransport = {model:'fixture',complete:() => new Promise((resolve) => {
    calls++;
    release = () => resolve(RESPONSE);
  })};
  const runningBudget = new ModelBudget({maxCalls:1,timeoutMs:400});
  const shortBudget = new ModelBudget({maxCalls:2,timeoutMs:12});
  const tooSmall = new ModelBudget({maxCalls:5,maxReservedTokens:1,timeoutMs:400});
  try {
    const running = pool.complete(transport,REQUEST,runningBudget);
    const expired = assert.rejects(pool.complete(transport,REQUEST,shortBudget),{code:'timeout'});
    await assert.rejects(pool.complete(transport,REQUEST,tooSmall),{code:'budget'});
    await Promise.all([expired,setTimeout(18)]);
    assert.equal(calls,1);
    assert.equal(shortBudget.stats.calls,1);
    assert.equal(shortBudget.stats.dispatched,0);
    assert.equal(pool.queued,0);
    release();
    await running;
  } finally {runningBudget.dispose();shortBudget.dispose();tooSmall.dispose();release();}
});

test('process-wide call reservations cannot be bypassed by a new job',async () => {
  const pool = new ModelPool({maxTotalCalls:1});
  const first = new ModelBudget({maxCalls:1,timeoutMs:100});
  const second = new ModelBudget({maxCalls:1,timeoutMs:100});
  const transport:ModelTransport = {model:'fixture',complete:async () => RESPONSE};
  try {
    await pool.complete(transport,REQUEST,first);
    await assert.rejects(pool.complete(transport,REQUEST,second),{code:'process-limit'});
  } finally {first.dispose();second.dispose();}
});

test('real LiteLLM HTTP adapter translates tool protocol and records usage without exposing errors',async () => {
  const requests:unknown[] = [];
  const headers:string[] = [];
  let protocolStatus = 200;
  const provider = createHttpServer((req,res) => {
    assert.equal(req.url,'/v1/chat/completions');
    headers.push(req.headers.authorization ?? '');
    const chunks:Buffer[] = [];
    req.on('data',(chunk:Buffer) => chunks.push(chunk));
    req.on('end',() => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(protocolStatus,{'content-type':'application/json','x-litellm-response-cost':'0.00041'});
      res.end(JSON.stringify(protocolStatus === 200
        ? {choices:[{message:{content:null,tool_calls:[{id:'call1',type:'function',function:{name:'inspect',arguments:'{}'}}]}}],
          usage:{prompt_tokens:19,completion_tokens:11}}
        : {error:'SENSITIVE_FIXTURE_RESPONSE'}));
    });
  });
  provider.listen(0,'127.0.0.1');
  await once(provider,'listening');
  const address = provider.address();
  assert.ok(address && typeof address === 'object');
  const env = {LITELLM_BASE_URL:`http://127.0.0.1:${address.port}/v1/`,LITELLM_API_KEY:'local-fake-key',LITELLM_MODEL:'stub-model'};
  const transport = configuredTransport(env);
  assert.ok(transport);
  const budget = new ModelBudget({maxCalls:4,timeoutMs:2_000});
  const pool = new ModelPool();
  try {
    assert.equal(configuredTransport({...env,LITELLM_MODEL:''})?.model,'external/opus-5-5');
    assert.equal(configuredTransport({...env,UNDERLOCK_OFFLINE:'1'}),undefined);
    assert.equal(configuredTransport({...env,LITELLM_BASE_URL:'http://example.test/v1'}),undefined);
    const first = await pool.complete(transport,REQUEST,budget);
    assert.equal(first.message.tool_calls?.[0].function.name,'inspect');
    const followup:ModelRequest = {
      ...REQUEST,messages:[...REQUEST.messages,first.message,{role:'tool',tool_call_id:'call1',content:'{}'}],
    };
    await pool.complete(transport,followup,budget);
    assert.equal(budget.stats.promptTokens,38);
    assert.equal(budget.stats.reportedCost,0.00082);
    assert.deepEqual(headers,['Bearer local-fake-key','Bearer local-fake-key']);
    assert.deepEqual(requests[1],{model:'stub-model',messages:followup.messages,max_tokens:32});
    // The optional sampling temperature is sent only when a request sets it.
    await pool.complete(transport,{...REQUEST,temperature:1},budget);
    assert.equal((requests[2] as {temperature?:number}).temperature,1);
    assert.equal('temperature' in (requests[1] as object),false);
    protocolStatus = 429;
    await assert.rejects(pool.complete(transport,REQUEST,budget),(error) =>
      error instanceof ModelFailure && error.code === 'rate-limit' && !error.message.includes('SENSITIVE_FIXTURE_RESPONSE'));
  } finally {
    budget.dispose();
    provider.closeAllConnections();
    await new Promise<void>((done) => provider.close(() => done()));
  }
});

test('role aliases default to Opus designers and Sonnet playtesters, with complex revisions opt-in',() => {
  const env = {LITELLM_API_KEY:'fixture-key',LITELLM_BASE_URL:'https://example.test/v1'};
  const primary = configuredTransport(env)!;
  assert.equal(primary.model,'external/opus-5-5');
  const defaults = configuredModelRouting(primary,env);
  assert.equal(defaults.playtestTransport?.model,'external/sonnet-5-5');
  assert.equal(defaults.complexRevisionTransport,undefined);
  assert.equal(defaults.tutorTransport?.model,'external/haiku-5-5');

  const overrides = configuredModelRouting(primary,{
    ...env,LITELLM_PLAYTEST_MODEL:primary.model,LITELLM_COMPLEX_MODEL:'external/gpt-6.1-sol',
  });
  assert.equal(overrides.playtestTransport,undefined,'same primary alias needs no retry routing');
  assert.equal(overrides.complexRevisionTransport?.model,'external/gpt-6.1-sol');
  assert.equal(configuredModelRouting(primary,{...env,LITELLM_TUTOR_MODEL:'external/tiny'}).tutorTransport?.model,'external/tiny');
  assert.equal(configuredModelRouting(primary,{...env,LITELLM_TUTOR_MODEL:primary.model}).tutorTransport,undefined);
  const custom = {...env,LITELLM_MODEL:'custom-sonnet'};
  assert.equal(configuredModelRouting(configuredTransport(custom)!,custom).playtestTransport,undefined,
    'custom gateways keep one model unless the operator configures roles');
});

test('a loopback lease excludes a second process and is reacquired after owner exit',async () => {
  // Find a free test port without touching the installation's designated live port.
  const finder = createTcpServer();
  finder.listen(0,'127.0.0.1');
  await once(finder,'listening');
  const address = finder.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;
  await new Promise<void>((done) => finder.close(() => done()));
  const child = spawn(process.execPath,['--input-type=module','-e',`
    import {acquireLiveLease} from './server/model.ts';
    const lease = await acquireLiveLease(${port});
    if (!lease) process.exit(2);
    console.log('held');
  `],{stdio:['ignore','pipe','pipe']});
  const ended = once(child,'exit');
  let lease:Awaited<ReturnType<typeof acquireLiveLease>>;
  try {
    const held = once(child.stdout,'data').then(([data]) => String(data).trim());
    const ready = await Promise.race([held,ended.then(() => 'exited'),setTimeout(1_000,'timeout',{ref:false})]);
    assert.equal(ready,'held');
    assert.equal(await acquireLiveLease(port),undefined);
    child.kill();
    await ended;
    lease = await acquireLiveLease(port);
    assert.ok(lease);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await ended;
    await lease?.close();
  }
});
