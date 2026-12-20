// Pure presentation transforms preserve the caller's response shape.
// Inputs must be canonical EN responses; retain them when switching locale.
export function localizeHistoryResponse<T>(response: T, locale: string): T;
export function localizeDecisionResponse<T>(response: T, locale: string): T;
export function localizeCompareResponse<T>(response: T, locale: string): T;
export function localizeMetricFieldValue<T>(metricKey: string, field: string, value: T, locale: string): T | string;
