'use strict';

// Unknown options: a misspelled option ("speedSetle") is silently ignored by the accessory,
// which then behaves as if it wasn't set. Report them at startup, with the closest known name.
// The list comes from the code and the docs (scripts/known-options.js).

const known = require('./knownOptions.json');

const HOST_OPTIONS = ['address', 'mac', 'isRM4', 'isRFSupported', 'port', 'timeout', 'retries', 'sendGap', 'adaptiveTimeout'];

/** Edit distance with transpositions, small strings only. */
const distance = (a, b) => {
  a = a.toLowerCase();
  b = b.toLowerCase();
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) {d[0][j] = j;}
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);}
    }
  }
  return d[a.length][b.length];
};

const closest = (key, candidates) => {
  let best = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const dist = distance(key, c);
    if (dist < bestDistance) {best = c; bestDistance = dist;}
  }
  return bestDistance <= Math.max(1, Math.min(3, Math.floor(key.length / 4))) ? best : null;
};

// Keys people use for notes are fine.
const isNote = (key) => key.startsWith('_') || /^(comment|comments|note|notes|description)$/i.test(key);

const check = (config, candidates) => Object.keys(config || {})
  .filter((key) => !isNote(key) && !candidates.includes(key))
  .map((key) => ({ key, suggestion: closest(key, candidates) }));

/** Unknown options of one accessory; [] for types without a list (heater-cooler). */
const unknownAccessoryOptions = (config) => {
  const own = config && known.types[config.type];
  return own ? check(config, [...known.common, ...own]) : [];
};

const unknownPlatformOptions = (config) => check(config, known.platform);

const unknownHostOptions = (host) => check(host, HOST_OPTIONS);

const describe = ({ key, suggestion }) => `"${key}"${suggestion ? ` (did you mean "${suggestion}"?)` : ''}`;

module.exports = { unknownAccessoryOptions, unknownPlatformOptions, unknownHostOptions, describe, distance };
