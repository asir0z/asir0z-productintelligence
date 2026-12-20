// Shared by the CLI and the HTTP execution boundary (server.js) — both need
// the same idempotent default tenant/store/channel-account bootstrap. Moved
// out of cli.js so it has exactly one implementation.
function getOrCreateByName(db, table, name, insertFn) {
  const existing = db.prepare(`SELECT * FROM ${table} WHERE name = ?`).get(name);
  return existing ?? insertFn();
}

export function bootstrapDefaultContext(db, repo) {
  const tenant = getOrCreateByName(db, 'tenants', 'Default Tenant', () =>
    repo.createTenant({ name: 'Default Tenant' })
  );
  const store = getOrCreateByName(db, 'stores', 'Default Store', () =>
    repo.createStore({ tenantId: tenant.id, name: 'Default Store' })
  );
  const existingChannel = db
    .prepare('SELECT * FROM channel_accounts WHERE store_id = ? AND platform = ?')
    .get(store.id, 'amazon');
  const channelAccount = existingChannel ?? repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  return { tenant, store, channelAccount };
}
