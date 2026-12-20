import { test } from 'node:test';
import assert from 'node:assert/strict';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';

test('creates a default tenant/store/channel-account on first call', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);
  assert.equal(tenant.name, 'Default Tenant');
  assert.equal(store.name, 'Default Store');
  assert.equal(channelAccount.platform, 'amazon');
  db.close();
});

test('is idempotent — a second call on the same db reuses the same rows, never duplicates', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const first = bootstrapDefaultContext(db, repo);
  const second = bootstrapDefaultContext(db, repo);

  assert.equal(second.tenant.id, first.tenant.id);
  assert.equal(second.store.id, first.store.id);
  assert.equal(second.channelAccount.id, first.channelAccount.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM channel_accounts').get().n, 1);
  db.close();
});
