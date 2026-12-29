'use strict';

const broadlink = require('./broadlink');

// address / mac -> device. Devices come from discovery, the "hosts" config,
// or tests (addDevice with a fake).
const devices = new Map();
let listening = false;

// Automatic discovery: often at first, then now and then for as long as a BroadLink is missing.
// After a power cut Homebridge is often ready long before the router and the BroadLink are.
const OFTEN_MS = 2000;
const SELDOM_MS = 30000;
const SWEEP_EVERY = { often: 10, seldom: 2 }; // rounds between two questions to every address of the subnet
let searchTimer = null;

// "host" values of accessories (IP or MAC) that no known device has
const missing = new Set();

const register = (device) => {
  devices.set(device.host.address, device);
  if (device.host.macAddress) {devices.set(device.host.macAddress.toLowerCase(), device);}
  for (const host of missing) {if (find(host)) {missing.delete(host);}}
};

const find = (host) => devices.get(host) || devices.get(String(host).toLowerCase().replace(/-/g, ':'));

/** Something to look for: no BroadLink yet, one an accessory names, or one that went away (it may have a new address). */
const searching = () => !devices.size || missing.size > 0 || [...devices.values()].some((d) => d.state === 'inactive');

/** Look for devices until everything is there, and again when something goes missing. */
const search = ({ seconds, log, often = OFTEN_MS, seldom = SELDOM_MS }) => {
  clearTimeout(searchTimer);
  const startedAt = Date.now();
  let round = 0;
  let told = false;

  const look = () => {
    const atStart = Date.now() - startedAt < seconds * 1000;
    if (!atStart && !told) {
      told = true;
      round = 0; // the first of the seldom rounds asks every address
      const what = devices.size ? [...missing].join(', ') : 'No BroadLink';
      if (!devices.size || missing.size) {log(`\x1b[33m[WARNING]\x1b[0m ${what} ${devices.size ? 'was not found' : 'found'} on the network yet. Its accessories show "No Response" in the Home app; the search goes on. Is it powered and on the same network?`);}
    }
    if (atStart || searching()) {
      broadlink.discover();
      // Broadcasts are often dropped by Wi-Fi access points; asking every address of the local
      // subnet finds those devices too.
      if (round % (atStart ? SWEEP_EVERY.often : SWEEP_EVERY.seldom) === 0 && (round === 0 || searching())) {broadlink.discoverOnce().catch(() => {});}
      round += 1;
    } else {
      round = 0; // ask every address at once when something goes missing
    }
    searchTimer = setTimeout(look, atStart ? often : seldom);
    searchTimer.unref();
  };
  look();
};

/**
 * Start device management.
 * @param {boolean} automatic  search the network (when no "hosts" configured)
 */
const discoverDevices = (automatic = true, log, logLevel, deviceDiscoveryTimeout = 60, deviceOptions = {}) => {
  broadlink.log = log;
  broadlink.debug = logLevel <= 1;
  broadlink.deviceOptions = deviceOptions;

  if (!listening) {
    listening = true;
    broadlink.on('deviceAdded', register);
    broadlink.on('deviceReady', (device) => {
      log(`\x1b[35m[INFO]\x1b[0m Discovered ${device.model} (0x${device.type.toString(16)}) at ${device.host.address} (${device.host.macAddress})`);
      register(device);
    });
    broadlink.on('deviceMoved', (device) => {
      log(`\x1b[35m[INFO]\x1b[0m ${device.model} (${device.host.macAddress}) has a new address: ${device.host.address}`);
      register(device); // its old address keeps working as "host" too
    });
  }

  if (automatic) {search({ seconds: deviceDiscoveryTimeout, log });}
};

const addDevice = (device) => {
  if (!device.isUnitTestDevice && (devices.has(device.host.address) || devices.has(device.host.macAddress))) {return;}
  register(device);
};

const getDevice = ({ host, log, learnOnly }) => {
  if (host) {
    const found = find(host);
    if (!found) {missing.add(host);}
    return found;
  }

  // No host given: use the first device (that can learn, if asked).
  const all = [...new Set(devices.values())];
  const device = learnOnly ? all.find((d) => d.enterLearning) : all[0];
  if (!device && log && devices.size) {log(`${learnOnly ? 'Learn Code' : 'Send data'} (no suitable device found)`);}
  return device;
};

module.exports = { getDevice, discoverDevices, addDevice, search, searching };
