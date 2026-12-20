// Loaded by `npm test` (node --import) before any test file. Tests must use
// their own temporary databases: the application database is refused for the
// whole run (see FORBID_DEFAULT_DB_ENV in src/persistence/db.js). Child
// processes spawned by tests inherit the variable.
//
// Lives outside test/ on purpose: node --test runs every file under test/.
process.env.PI_FORBID_DEFAULT_DB = '1';
