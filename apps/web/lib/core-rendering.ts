// Shared pure Core presentation code, with no DB, provider, or acquisition
// imports. Keeping the canonical response lets EN/TR switch locally without
// changing analysis history or creating a second analytical implementation.
export { localizeHistoryResponse, localizeDecisionResponse, localizeMetricFieldValue } from "../../../core/src/rendering/live-i18n.js";
