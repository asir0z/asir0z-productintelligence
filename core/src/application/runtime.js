import { initDb, openReadOnlyDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { createOpenAiIntelligenceProvider } from '../intelligence/openai-intelligence-provider.js';

export function createRuntimeIntelligenceProvider({
  mode = 'null',
  apiKey = null,
  model = 'gpt-4o-mini',
} = {}) {
  const normalizedMode = String(mode ?? 'null').trim().toLowerCase();

  if (normalizedMode === '' || normalizedMode === 'null' || normalizedMode === 'none') {
    return undefined;
  }

  if (normalizedMode === 'openai') {
    if (!apiKey) throw new Error('PI_INTELLIGENCE_PROVIDER=openai requires OPENAI_API_KEY');
    return createOpenAiIntelligenceProvider({ apiKey, model });
  }

  throw new Error(`unsupported PI_INTELLIGENCE_PROVIDER "${normalizedMode}" — expected null or openai`);
}

export function createProductIntelligenceRuntime(config = {}) {
  // Enforce shared environment variable logic so CLI and HTTP have strict parity.
  // Use PI_DB_PATH as the unified standard, fallback to core specific or default
  const dbPath = config.dbPath ?? process.env.PI_DB_PATH ?? process.env.PI_CORE_DB_PATH ?? undefined;
  const apifyToken = config.apifyToken ?? process.env.APIFY_TOKEN ?? null;
  const allowNewRun = config.allowNewRun ?? process.env.PI_CORE_ALLOW_NEW_APIFY_RUN === 'true';
  const fixturePath = config.fixturePath ?? process.env.PI_CORE_TEST_FIXTURE ?? null;
  const eventSink = config.eventSink ?? undefined;

  const mode = config.intelligenceMode ?? process.env.PI_INTELLIGENCE_PROVIDER ?? 'null';
  const apiKey = config.openAiApiKey ?? process.env.OPENAI_API_KEY ?? null;
  const model = config.openAiModel ?? process.env.PI_OPENAI_MODEL ?? 'gpt-4o-mini';

  let intelligenceProvider = config.intelligenceProvider;
  if (intelligenceProvider === undefined) {
    intelligenceProvider = createRuntimeIntelligenceProvider({ mode, apiKey, model });
  }

  return {
    dbPath,
    apifyToken,
    allowNewRun,
    fixturePath,
    eventSink,
    intelligenceProvider,
    getDb() { return initDb(dbPath); },
    getReadOnlyDb() { return openReadOnlyDb(dbPath); },
    getRepository(db) { return createRepository(db); }
  };
}
