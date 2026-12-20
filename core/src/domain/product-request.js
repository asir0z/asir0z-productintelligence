import { generateId, nowIso } from './ids.js';

// The incoming ask, before identify() resolves it into a ProductIdentity.
// Exists so the application layer has one canonical shape to log/carry
// through the pipeline instead of loose (input, options) parameters.
export function createProductRequest({ platform, input, acquireOptions = {}, requestedBy = null }) {
  if (typeof platform !== 'string' || platform === '') {
    throw new Error('createProductRequest requires a non-empty platform');
  }
  if (typeof input !== 'string' || input.trim() === '') {
    throw new Error('createProductRequest requires a non-empty input');
  }
  return {
    id: generateId(),
    platform,
    input,
    acquireOptions,
    requestedBy,
    createdAt: nowIso(),
  };
}
