import { parseAmazonInput } from './amazon-input.js';
import { AMAZON_CAPABILITIES } from './capabilities.js';
import { normalizeAmazonPayload } from './amazon-normalizer.js';

// `source` is injected — a FixtureAmazonSource in tests/dev, a real provider
// source later (see apify-source.js) — so acquisition is swappable without
// changing this contract. Fulfils the generic shape in marketplace-connector.js.
export function createAmazonConnector({ source }) {
  return {
    identify(input) {
      return parseAmazonInput(input);
    },

    capabilities() {
      return AMAZON_CAPABILITIES;
    },

    async acquire(input, options = {}) {
      const identity = this.identify(input);
      const { rawPayload, provenance } = await source.fetch(identity, options);
      return { identity, rawPayload, provenance };
    },

    normalize(rawPayload, identity, options = {}) {
      return normalizeAmazonPayload(rawPayload, identity, options);
    },
  };
}
