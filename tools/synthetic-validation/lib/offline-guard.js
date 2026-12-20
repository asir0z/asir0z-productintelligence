// Preload with NODE_OPTIONS=--import=<absolute path>. Tests may use loopback
// HTTP services; any attempted external transport fails before connecting.
import net from 'node:net';
const local = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
const fetchTransport = globalThis.fetch;
globalThis.fetch = function(input, ...args) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!local(url.hostname)) throw new Error(`OFFLINE_GUARD: external fetch forbidden (${url.hostname})`);
  return fetchTransport.call(this, input, ...args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : args;
  const first = normalized[0];
  const host = first && typeof first === 'object' ? first.host : typeof normalized[1] === 'string' ? normalized[1] : undefined;
  if (host && !local(host)) throw new Error(`OFFLINE_GUARD: external socket forbidden (${host})`);
  return connect.apply(this, args);
};


