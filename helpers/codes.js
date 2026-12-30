'use strict';

// A code in the config can be written as text ("2600…"), as an object ({ "data": "2600…" }, with
// optional timing or an AC "pseudo-mode"), or as a list of either. Everything that sends goes
// through here, so every accessory accepts every form.

/** The steps to send for a config value: [{ data, pause, sendCount, interval }]. */
const codesOf = (value) => {
  if (value === undefined || value === null) {return [];}
  if (typeof value === 'string') {return [{ data: value }];}
  if (Array.isArray(value)) {return value.map((step) => (typeof step === 'string' ? { data: step } : step || {}));}
  if (typeof value !== 'object') {return [];}
  return Array.isArray(value.data) ? codesOf(value.data) : [value];
};

/** Is there anything to send in this config value? */
const hasCode = (value) => codesOf(value).some(({ data }) => Boolean(data));

/** One button for both, like a power button: sending it again switches the device over. */
const sameCode = (a, b) => {
  const codes = (value) => codesOf(value).map(({ data }) => data).join();
  return hasCode(a) && codes(a) === codes(b);
};

module.exports = { codesOf, hasCode, sameCode };
