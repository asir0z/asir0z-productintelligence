import { randomUUID } from 'node:crypto';

// Internal PI identity. Marketplace identifiers (e.g. an ASIN) are never used
// as the primary key — they live in listings.external_id / listings.platform.
export function generateId() {
  return randomUUID();
}

export function nowIso() {
  return new Date().toISOString();
}
