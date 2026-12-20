// Transaction ownership for the canonical import boundaries. By default an
// import owns one IMMEDIATE transaction. A caller persisting several
// canonical batches atomically (e.g. one provider document producing
// operational + funnel observations) opens the transaction itself and
// passes externalTransaction: the import then neither begins, commits nor
// rolls back — a REJECTED result tells the caller to roll back.
export function importTransaction(db, externalTransaction = false) {
  if (externalTransaction) return { begin() {}, commit() {}, rollback() {} };
  return {
    begin: () => db.exec('BEGIN IMMEDIATE;'),
    commit: () => db.exec('COMMIT;'),
    rollback: () => db.exec('ROLLBACK;'),
  };
}
