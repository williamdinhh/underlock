import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createHttpApp} from './http.ts';
import {Workshop} from './workshop.ts';
import {puzzleBank} from './puzzle-bank.ts';
import {acquireLiveLease,configuredConcurrency,configuredModelRouting,configuredTransport,ModelPool} from './model.ts';

const root = fileURLToPath(new URL('../',import.meta.url));
try { process.loadEnvFile(resolve(root,'.env')); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Could not load local workshop configuration.');
}

const port = Number(process.env.PORT?.trim() || '4173');
if (!Number.isInteger(port) || port < 0 || port > 65_535) throw Error('PORT must be a number between 0 and 65535.');

let transport = configuredTransport();
let lease:Awaited<ReturnType<typeof acquireLiveLease>>;
let libraryMessage = process.env.UNDERLOCK_OFFLINE === '1'
  ? 'Offline mode · Workshop prototypes are ready.'
  : 'AI generation is not configured. A workshop prototype is ready.';
if (transport) {
  try { lease = await acquireLiveLease(); }
  catch { libraryMessage = 'Could not start AI generation. Workshop prototypes are still available.'; }
  if (!lease) {
    if (libraryMessage.startsWith('AI generation')) libraryMessage = 'AI generation is busy on another local process. Restart after it finishes; prototypes are ready.';
    transport = undefined;
  }
}

const workshop = new Workshop({
  transport,
  automaticGeneration:false,
  puzzleBank,
  routing:transport ? configuredModelRouting(transport) : undefined,
  pool:new ModelPool({concurrency:configuredConcurrency(),maxTotalCalls:240}),
  libraryMessage,
  batchSize:process.env.UNDERLOCK_CANDIDATES === '2' ? 2 : 1,
  onDiagnostic:(code) => console.error('Workshop operator signal:',code),
  onUsage:process.env.LITELLM_LOG_USAGE === '1' ? (stats) => console.info('Workshop model usage:',JSON.stringify(stats)) : undefined,
});
const server = createHttpApp(workshop,{dist:resolve(root,'dist')});
server.on('error',(error:NodeJS.ErrnoException) => {
  console.error(`Workshop could not listen on the configured port (${error.code ?? 'error'}).`);
  process.exitCode = 1;
  workshop.shutdown();
  void lease?.close();
});
server.listen(port,'127.0.0.1',() => {
  const bound = server.address();
  console.info(`Underlock is ready at http://127.0.0.1:${typeof bound === 'object' && bound ? bound.port : port} (${transport ? 'live' : 'library'} mode)`);
});

for (const signal of ['SIGINT','SIGTERM'] as const) {
  process.once(signal,() => {
    workshop.shutdown();
    // Keep the loopback lease until exit so a canceled-but-unsettled request cannot admit another owner.
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0),1_000).unref();
  });
}
