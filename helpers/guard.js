'use strict';

// Homebridge's Verified rules: a plugin must catch and log its own errors. Timers and
// fire-and-forget promises run outside any HomeKit handler, so an error there would reach
// Node as an uncaught exception / unhandled rejection and could stop Homebridge. These
// wrappers log it instead.

const report = (log, what, err) => {
  const msg = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
  try {(log || console.error)(`\x1b[31m[ERROR]\x1b[0m ${what}: ${msg}`);} catch { /* logging must not throw */ }
};

/** Wrap a callback (timer, event): sync throws and rejected promises are logged. */
const guard = (log, what, fn) => (...args) => {
  try {
    const result = fn(...args);
    if (result && typeof result.catch === 'function') {result.catch((err) => report(log, what, err));}
    return result;
  } catch (err) {
    report(log, what, err);
    return undefined;
  }
};

/** Run a promise fire-and-forget, logging a rejection. */
const settle = (log, what, promise) => {
  Promise.resolve(promise).catch((err) => report(log, what, err));
};

module.exports = { guard, settle, report };
