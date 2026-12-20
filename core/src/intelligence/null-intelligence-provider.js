// No-op IntelligenceProvider — the default. Produces zero insights, makes
// no network call, requires no credential. Using this provider IS
// "deterministic-only mode": the analysis application service's report is
// built entirely from Metrics/Findings with an empty insights list.
export function createNullIntelligenceProvider() {
  return {
    name: 'null',
    async analyze(_context) {
      return { insights: [] };
    },
  };
}
