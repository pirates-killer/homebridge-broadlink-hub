'use strict';

// Several "BroadlinkRM" platform blocks on the main bridge → one block.
//
// Homebridge runs one instance of a dynamic platform per bridge: a second block on the same
// bridge is refused ("configured multiple times"). Versions before 0.3.0 fell back to the old
// static platform for such setups; now the blocks are combined instead.
//
// Combining keeps every accessory's HomeKit ID: Homebridge derives it from the platform type
// and the accessory's name ("BroadlinkRM:<name>"), never from the block it sits in. So rooms,
// scenes and automations stay. Used by the plugin at startup (in memory, the config file is not
// touched) and by the settings page's "Combine" button (which saves the result).

const CONNECTION_OPTIONS = ['timeout', 'retries', 'sendGap', 'adaptiveTimeout'];
const PLATFORM = 'BroadlinkRM';

const isOurs = (p) => p && typeof p.platform === 'string' &&
  (p.platform === PLATFORM || p.platform.endsWith(`.${PLATFORM}`));

/** The plugin's blocks that run on the main bridge (no "_bridge"), in config order. */
const mainBridgeBlocks = (platforms) => (Array.isArray(platforms) ? platforms : [])
  .filter((p) => isOurs(p) && !p._bridge);

const LOG_ORDER = ['trace', 'debug', 'info', 'warning', 'error', 'critical', 'none'];
const levelOf = (b) => {
  if (b.disableLogs) {return 'none';}
  const l = LOG_ORDER.includes(b.logLevel) ? b.logLevel : 'info';
  return b.debug && LOG_ORDER.indexOf(l) > 1 ? 'debug' : l;
};

const nameOf = (a) => a && (a.uuid_base || a.name);
const hostKey = (h) => String((h && (h.mac || h.address)) || '').toLowerCase().replace(/-/g, ':');

/**
 * Combine blocks into one.
 * Returns { block, problems, notes }: when problems is non-empty the result must not be saved
 * (an accessory or device would be lost or change); notes explain harmless changes.
 * With { runtime: true } (the plugin at startup) nothing is refused: a device found by discovery
 * keeps discovery running ("_discover"), and a repeated name is reported when it is skipped.
 */
const combineBlocks = (blocks, { runtime = false } = {}) => {
  const problems = [];
  const notes = [];
  if (!Array.isArray(blocks) || blocks.length < 2) {return { block: blocks && blocks[0], problems, notes };}

  const label = (b, i) => `block ${i + 1}${b.name ? ` ("${b.name}")` : ''}`;
  const first = blocks[0];
  const block = { ...first, platform: first.platform || PLATFORM };
  delete block.staticAccessories;

  // Devices. A block without "hosts" finds its device by discovery; once combined, "hosts"
  // switches discovery off, so every device must then be listed.
  const withHosts = blocks.filter((b) => Array.isArray(b.hosts) && b.hosts.length);
  if (withHosts.length && withHosts.length !== blocks.length && runtime) {
    block._discover = true;
  } else if (withHosts.length && withHosts.length !== blocks.length) {
    blocks.forEach((b, i) => {
      if (!(Array.isArray(b.hosts) && b.hosts.length)) {
        problems.push(`${label(b, i)} finds its BroadLink automatically. Add that device under Devices first (Find devices on my network), so it isn't lost when the blocks are combined.`);
      }
    });
  }
  if (withHosts.length) {
    const seen = new Map();
    block.hosts = [];
    blocks.forEach((b) => {
      for (const h of b.hosts || []) {
        const entry = { ...h };
        // Connection options set for a whole block go onto its own devices.
        for (const k of CONNECTION_OPTIONS) {
          if (b[k] !== undefined && entry[k] === undefined && b !== first) {entry[k] = b[k];}
        }
        const key = hostKey(entry);
        if (key && seen.has(key)) {continue;}
        if (key) {seen.set(key, true);}
        block.hosts.push(entry);
      }
    });
  } else {
    delete block.hosts;
  }

  // Accessories: all of them, names must stay unique (the name is the HomeKit ID).
  const names = new Map();
  block.accessories = [];
  blocks.forEach((b, i) => {
    for (const a of Array.isArray(b.accessories) ? b.accessories : []) {
      const n = nameOf(a);
      if (n && !(a && a.disabled)) {
        if (names.has(n)) {
          (runtime ? notes : problems).push(`"${n}" is in ${names.get(n)} and in ${label(b, i)}. Rename one of them first: HomeKit needs unique names.`);
        } else {
          names.set(n, label(b, i));
        }
      }
      block.accessories.push(a);
    }
  });

  // The automatic "Learn" / "Scan Frequency" switches: shown if any block showed them.
  for (const k of ['hideLearnButton', 'hideScanFrequencyButton']) {
    if (blocks.some((b) => !b[k])) {delete block[k];} else {block[k] = true;}
  }

  // Logging: the most detailed level any block asked for.
  const level = blocks.map(levelOf).sort((x, y) => LOG_ORDER.indexOf(x) - LOG_ORDER.indexOf(y))[0];
  delete block.debug;
  delete block.disableLogs;
  if (level === 'info') {delete block.logLevel;} else {block.logLevel = level;}

  // Other platform-wide options: the first block's value wins; say when they differed.
  const skip = new Set(['platform', 'name', 'hosts', 'accessories', 'logLevel', 'debug', 'disableLogs',
    'hideLearnButton', 'hideScanFrequencyButton', 'staticAccessories', ...CONNECTION_OPTIONS]);
  blocks.slice(1).forEach((b, j) => {
    for (const [k, v] of Object.entries(b)) {
      if (skip.has(k) || k.startsWith('_')) {continue;}
      if (block[k] === undefined) {block[k] = v;} else if (JSON.stringify(block[k]) !== JSON.stringify(v)) {
        notes.push(`"${k}" differed between the blocks; the value of block 1 is kept (${label(b, j + 1)} had ${JSON.stringify(v)}).`);
      }
    }
  });

  return { block, problems, notes };
};

module.exports = { combineBlocks, mainBridgeBlocks, isOurs, PLATFORM, CONNECTION_OPTIONS };
