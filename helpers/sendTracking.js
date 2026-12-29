'use strict';

// Which codes did one Home-app action send, and did the BroadLink confirm them?
//
// A set handler can send several codes, through timers and pauses, and many accessory types
// share the code path. AsyncLocalStorage follows the action through every await, so sendData
// can note each result against the action that caused it, whatever the accessory type.

const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

/** Run fn and resolve { sent, failed, missing }: codes sent, not confirmed, and not in the config. */
const trackSends = (fn) => {
  const record = { sent: 0, failed: 0, missing: 0 };
  return storage.run(record, async () => {
    await fn();
    return record;
  });
};

/** Called for every code sent: counts it against the action that is running, if any. */
const noteSend = (ok) => {
  const record = storage.getStore();
  if (!record) {return;}
  record.sent += 1;
  if (!ok) {record.failed += 1;}
};

/** The action needs a code the config doesn't have, so it can't be done. */
const noteMissing = () => {
  const record = storage.getStore();
  if (record) {record.missing += 1;}
};

module.exports = { trackSends, noteSend, noteMissing };
