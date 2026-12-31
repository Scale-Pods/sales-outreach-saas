// Preloaded by scripts/run-tests.mjs: a test that tries to reach anything but this machine fails to
// connect, so the offline checks can never send mail, call a provider or touch a real database.
const net = require('net');

const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);
const connect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  let host = 'localhost';
  if (first && typeof first === 'object') host = first.path ? 'localhost' : first.host || 'localhost';
  else if (typeof first === 'number' && typeof args[1] === 'string') host = args[1];
  if (!LOCAL.has(host)) {
    const error = new Error(`network is off in tests: ${host}`);
    error.code = 'ENETBLOCKED';
    process.stderr.write(`[no-network] blocked ${host}\n`);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return connect.apply(this, args);
};
