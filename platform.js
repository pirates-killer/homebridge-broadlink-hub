'use strict';

const assert = require('assert');
const { HomebridgePlatform } = require('./base');

const npmPackage = require('./package.json');
const Accessory = require('./accessories');
const broadlink = require('./helpers/broadlink');
const { discoverDevices } = require('./helpers/getDevice');
const { createAccessory } = require('./helpers/accessoryCreator');
const configCheck = require('./helpers/configCheck');

const classTypes = {
  'air-conditioner': Accessory.AirCon,
  'air-purifier': Accessory.AirPurifier,
  'humidifier-dehumidifier': Accessory.HumidifierDehumidifier,
  'learn-ir': Accessory.LearnCode,
  'learn-code': Accessory.LearnCode,
  'switch': Accessory.Switch,
  'garage-door-opener': Accessory.GarageDoorOpener,
  'lock': Accessory.Lock,
  'switch-multi': Accessory.SwitchMulti,
  'switch-multi-repeat': Accessory.SwitchMultiRepeat,
  'switch-repeat': Accessory.SwitchRepeat,
  'fan': Accessory.Fan,
  'fanv1': Accessory.Fanv1,
  'outlet': Accessory.Outlet,
  'light': Accessory.Light,
  'window': Accessory.Window,
  'window-covering': Accessory.WindowCovering,
  'tv': Accessory.TV,
  'temperatureSensor': Accessory.TemperatureSensor,
  'humiditySensor': Accessory.HumiditySensor,
  'heater-cooler': Accessory.HeaterCooler
}

// Transport options accepted at platform level and per hosts entry.
const { CONNECTION_OPTIONS, PLATFORM: PLATFORM_NAME, combineBlocks, mainBridgeBlocks } = require('./helpers/combineBlocks');

let homebridgeRef

const BroadlinkRMPlatform = class extends HomebridgePlatform {

  /**
   * Homebridge keeps the accessories in its cache ("dynamic platform"): they are restored before
   * we run, we re-attach our services to them, and only an accessory removed from the config (or
   * disabled) is removed from HomeKit. One that fails to set up is kept, showing "No Response".
   * The IDs are "BroadlinkRM:<name>", the ones the plugin has always used, so rooms and
   * automations carry over from any earlier version.
   */
  constructor (log, config = {}, api) {
    api = api || homebridgeRef;
    const adopted = adoptMainBridgeBlocks(config, api);
    super(log, adopted.config, homebridgeRef || api);
    this.api = api;
    this.cachedAccessories = new Map();                 // UUID -> PlatformAccessory
    this.reportAdopted(adopted);

    if (config.staticAccessories !== undefined && log) {
      log('\x1b[33m[WARNING]\x1b[0m "staticAccessories" is no longer supported and is ignored: Homebridge always keeps the accessories in its cache now. Remove it from the config.');
    }

    // Homebridge 2.5+: a bridge can run with HomeKit (HAP) switched off, Matter only. This plugin
    // publishes HomeKit accessories, so they would not show up anywhere: say so.
    if (api && typeof api.isHapEnabled === 'function' && api.isHapEnabled() === false && log) {
      log('\x1b[33m[WARNING]\x1b[0m HomeKit (HAP) is switched off for this bridge, so its BroadLink accessories are not shown in the Home app. Turn HomeKit on in the bridge settings (Matter is not used by this plugin).');
    }

    if (api && typeof api.on === 'function') {
      api.on('didFinishLaunching', () => {
        this.syncAccessories().catch((err) => {
          log(`\x1b[31m[ERROR]\x1b[0m Setting up accessories failed: ${err.stack || err.message}. Your accessories stay in HomeKit; fix the cause and restart.`);
          for (const accessory of this.cachedAccessories.values()) {this.markUnavailable(accessory);}
        });
      });
    }
  }

  /** Explain, once, that several main-bridge blocks were combined (see adoptMainBridgeBlocks). */
  reportAdopted ({ count, notes = [] }) {
    if (!count) {return;}
    const { log } = this;
    log(`\x1b[33m[WARNING]\x1b[0m ${count} BroadLink platform blocks are on the main bridge. Homebridge runs only one, so this one runs the accessories and devices of all ${count}: nothing is lost, and Homebridge's "configured multiple times" error for the others can be ignored. To tidy up, open the BroadLink Hub settings page and press "Combine".`);
    for (const note of notes) {log(`\x1b[35m[INFO]\x1b[0m Combining blocks: ${note}`);}
  }

  addAccessories (accessories) {
    const { config, log, logLevel } = this;

    this.discoverBroadlinkDevices();
    this.showMessage();
    this.reportUnknownOptions();

    if (!config.accessories) {config.accessories = []}

    // Add a Learn Code accessory if none exist in the config
    const learnIRAccessories = (config && config.accessories && Array.isArray(config.accessories)) ? config.accessories.filter((accessory) => (accessory.type === 'learn-ir' || accessory.type === 'learn-code')) : [];

    if (learnIRAccessories.length === 0) {

      if (!config.hideLearnButton) {
        const learnCodeAccessory = new Accessory.LearnCode(log, { name: 'Learn', scanFrequency: false });
        accessories.push(learnCodeAccessory);
      }

      if (!config.hideScanFrequencyButton) {
        const scanFrequencyAccessory = new Accessory.LearnCode(log, { name: 'Scan Frequency', scanFrequency: true });
        accessories.push(scanFrequencyAccessory);
      }
    }

    // Iterate through the config accessories
    const tvs = [];
    this.failedAccessories = [];
    config.accessories.forEach((accessory) => {
      if (accessory && accessory.disabled) {return;}

      let homeKitAccessory;
      try {
        if (!accessory || typeof accessory !== 'object') {throw new Error('each item in "accessories" must be an object');}
        if (!accessory.name) {throw new Error('it has no "name"');}
        if (!accessory.type) {throw new Error(`it has no "type" (for example "switch")`);}
        if (!classTypes[accessory.type]) {throw new Error(`${npmPackage.displayName} doesn't support accessories of type "${accessory.type}"`);}

        homeKitAccessory = new classTypes[accessory.type](log, accessory);
      } catch (err) {
        const name = accessory && accessory.name;
        log(`\x1b[31m[CONFIG ERROR]\x1b[0m Accessory ${name ? `"${name}"` : `#${config.accessories.indexOf(accessory) + 1}`} was not set up: ${err.message}.`);
        this.failedAccessories.push({ name, error: err });
        return;
      }

      if (classTypes[accessory.type] === classTypes.tv) {
        const subType = String(accessory.subType || '').toLowerCase();
        if(subType === 'stb'){homeKitAccessory.subType = homebridgeRef.hap.Categories.TV_SET_TOP_BOX;}
        if(subType === 'receiver'){homeKitAccessory.subType = homebridgeRef.hap.Categories.AUDIO_RECEIVER;}
        if(subType === 'stick'){homeKitAccessory.subType = homebridgeRef.hap.Categories.TV_STREAMING_STICK;}

        if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m Adding Accessory ${accessory.type} (${accessory.subType})`);}
        tvs.push(homeKitAccessory);
        return;
      }

      if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m Adding Accessory ${accessory.type} (${accessory.subType})`);}
      accessories.push(homeKitAccessory);
    });

    if (tvs.length > 0) {
      {
        const TV = homebridgeRef.hap.Categories.TELEVISION;
        homebridgeRef.publishExternalAccessories(npmPackage.name, tvs.map(tv => createAccessory(tv, tv.name, TV, homebridgeRef, tv.subType)));

        log('');
        log(`**************************************************************************************************************`);
        log(`You added TVs in your configuration!`);
        log(`Due to a HomeKit limitation you need to add any TVs to the Home app by using the Add Accessory function.`);
        log(`There you'll find your TVs and you can use the same PIN as you using for this HomeBridge instance.`);
        log(`**************************************************************************************************************`);
        log('');
      }
    }
  }

  discoverBroadlinkDevices () {
    const { config, log, logLevel } = this;
    const { hosts } = config;

    // Platform-wide transport defaults; any host entry may override them.
    const deviceOptions = {};
    for (const k of CONNECTION_OPTIONS) {
      if (config[k] !== undefined) {deviceOptions[k] = config[k];}
    }

    // An empty list is what the settings page left behind without devices: search, as it says
    if (!hosts || (Array.isArray(hosts) && !hosts.length)) {
      if (logLevel <=2) {log(`\x1b[35m[INFO]\x1b[0m Automatically discovering Broadlink RM devices.`)}
      discoverDevices(true, log, logLevel, config.deviceDiscoveryTimeout, deviceOptions);
      return;
    }

    // Combined legacy blocks (see adoptMainBridgeBlocks) where one found its device by discovery.
    discoverDevices(Boolean(config._discover), log, logLevel, config.deviceDiscoveryTimeout, deviceOptions);
    if (logLevel <=2) {log(`\x1b[35m[INFO]\x1b[0m Automatic Broadlink RM device discovery has been disabled as the "hosts" option has been set.`)}

    assert(Array.isArray(hosts), `\x1b[31m[CONFIG ERROR] \x1b[33mhosts\x1b[0m should be an array of objects.`);

    hosts.forEach((host) => {
      assert(host && typeof host === 'object', `\x1b[31m[CONFIG ERROR] \x1b[0m Each item in the \x1b[33mhosts\x1b[0m array should be an object.`);

      const { address, isRFSupported, isRM4, mac, port } = host;
      assert(address, `\x1b[31m[CONFIG ERROR] \x1b[0m Each object in the \x1b[33mhosts\x1b[0m option should contain a value for \x1b[33maddress\x1b[0m (e.g. "192.168.1.23").`);
      assert(mac, `\x1b[31m[CONFIG ERROR] \x1b[0m Each object in the \x1b[33mhosts\x1b[0m option should contain a unique value for \x1b[33mmac\x1b[0m (e.g. "34:ea:34:e7:d7:28").`);

      const options = {};
      for (const k of CONNECTION_OPTIONS) {
        if (host[k] !== undefined) {options[k] = host[k];}
      }

      // The device is asked for its real type and MAC first; the isRM4 /
      // isRFSupported flags are only a fallback if it doesn't answer.
      broadlink.addManualHost({ address, mac, port: port || 80, isRM4, isRFSupported, options })
        .catch((err) => log(`\x1b[31m[ERROR]\x1b[0m Could not add host ${address}: ${err.message}`));
    });
  }

  /** Misspelled or unknown options are ignored; say so once at startup. */
  reportUnknownOptions () {
    const { config, log } = this;
    const warn = (where, unknown) => {
      if (!unknown.length) {return;}
      const list = unknown.map(configCheck.describe).join(', ');
      log(`\x1b[33m[CONFIG WARNING]\x1b[0m ${where}: unknown option${unknown.length > 1 ? 's' : ''} ${list}, ignored.`);
    };

    warn('Platform', configCheck.unknownPlatformOptions(config));
    (Array.isArray(config.hosts) ? config.hosts : []).forEach((host, i) => {
      if (host && typeof host === 'object') {warn(`hosts #${i + 1}${host.address ? ` (${host.address})` : ''}`, configCheck.unknownHostOptions(host));}
    });
    (Array.isArray(config.accessories) ? config.accessories : []).forEach((accessory) => {
      if (accessory && typeof accessory === 'object' && !accessory.disabled) {
        warn(`"${accessory.name || accessory.type}"`, configCheck.unknownAccessoryOptions(accessory));
      }
    });
  }

  showMessage () {
    const { log } = this;
    log(`\x1b[35m[INFO]\x1b[0m ${npmPackage.displayName} ${npmPackage.version}`);
  }
}

BroadlinkRMPlatform.setHomebridge = (homebridge) => {
  homebridgeRef = homebridge
}

/**
 * Homebridge runs one instance of the platform per bridge and refuses further blocks on the same
 * bridge. Configs from before 0.3.0 may still have several blocks on the main bridge: the first
 * one (the one Homebridge constructs) takes over the others' accessories and devices, in memory,
 * so nothing disappears from HomeKit. The settings page's "Combine" button makes it permanent.
 */
const adoptMainBridgeBlocks = (config, api) => {
  if (!config || config._bridge || !api || !api.user || typeof api.user.configPath !== 'function') {return { config };}
  let blocks;
  try {
    const fs = require('fs');
    blocks = mainBridgeBlocks(JSON.parse(fs.readFileSync(api.user.configPath(), 'utf8')).platforms);
  } catch {
    return { config };
  }
  if (blocks.length < 2) {return { config };}
  const { block, notes } = combineBlocks([config, ...blocks.slice(1)], { runtime: true });
  return { config: block, count: blocks.length, notes };
};

BroadlinkRMPlatform.prototype.configureAccessory = function (accessory) {
  this.cachedAccessories.set(accessory.UUID, accessory);
};

BroadlinkRMPlatform.prototype.uuidFor = function (name) {
  return this.api.hap.uuid.generate(`${PLATFORM_NAME}:${name}`);
};

BroadlinkRMPlatform.prototype.syncAccessories = async function () {
  const { api, log } = this;
  const instances = await this.buildAccessories();

  const keep = new Set();
  const added = [];
  const updated = [];

  for (const instance of instances) {
    const name = instance.uuid_base || instance.name;
    const uuid = this.uuidFor(name);
    if (keep.has(uuid)) {
      log(`\x1b[31m[CONFIG ERROR]\x1b[0m Two accessories are named "${instance.name}". HomeKit needs unique names; the second one was not added.`);
      continue;
    }
    keep.add(uuid);

    let accessory = this.cachedAccessories.get(uuid);
    const isNew = !accessory;
    if (isNew) {accessory = new api.platformAccessory(instance.name, uuid);}
    this.attachServices(accessory, instance);
    (isNew ? added : updated).push(accessory);
  }

  // In the config but failed to set up: keep it (rooms, scenes), answer "No Response".
  for (const { name } of this.failedAccessories || []) {
    if (!name) {continue;}
    const uuid = this.uuidFor(name);
    const accessory = this.cachedAccessories.get(uuid);
    if (accessory && !keep.has(uuid)) {
      keep.add(uuid);
      this.markUnavailable(accessory);
      log(`\x1b[33m[WARNING]\x1b[0m "${name}" is kept in HomeKit but shows "No Response" until its config is fixed.`);
    }
  }

  const removed = [...this.cachedAccessories.values()].filter((a) => !keep.has(a.UUID));
  for (const accessory of removed) {
    log(`\x1b[35m[INFO]\x1b[0m Removing "${accessory.displayName}" from HomeKit: it is no longer in the config (or is disabled).`);
  }

  if (removed.length) {api.unregisterPlatformAccessories(npmPackage.name, PLATFORM_NAME, removed);}
  if (added.length) {api.registerPlatformAccessories(npmPackage.name, PLATFORM_NAME, added);}
  if (updated.length) {api.updatePlatformAccessories(updated);}

  if (!instances.length && !(this.failedAccessories || []).length) {
    log(`No accessories have been added to the "${this.config.name}" platform config.`);
  }
};

/** Put the accessory instance's services on the (new or cached) HomeKit accessory. */
BroadlinkRMPlatform.prototype.attachServices = function (accessory, instance) {
  const { Service, Characteristic } = this.api.hap;
  const info = accessory.getService(Service.AccessoryInformation);

  // Services restored from the cache have no handlers: replace them with the live ones.
  // HomeKit sees the same IDs, as they follow from the accessory, service type and subtype.
  for (const service of [...accessory.services]) {
    if (service !== info) {accessory.removeService(service);}
  }

  for (const service of (instance.getServices() || []).filter(Boolean)) {
    if (service instanceof Service.AccessoryInformation) {
      for (const c of [Characteristic.Manufacturer, Characteristic.Model, Characteristic.SerialNumber,
        Characteristic.FirmwareRevision, Characteristic.HardwareRevision]) {
        const value = service.getCharacteristic(c).value;
        if (value) {info.setCharacteristic(c, value);}
      }
    } else {
      accessory.addService(service);
    }
  }

  accessory.context.type = instance.config && instance.config.type;
  accessory.removeAllListeners('identify');
  if (instance.identify) {accessory.on('identify', () => instance.identify(() => {}));}
};

/** Every read and write of a kept-but-broken accessory answers "No Response". */
BroadlinkRMPlatform.prototype.markUnavailable = function (accessory) {
  const { Service, HapStatusError, HAPStatus } = this.api.hap;
  const fail = () => {throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);};
  for (const service of accessory.services) {
    if (service instanceof Service.AccessoryInformation) {continue;}
    for (const c of service.characteristics) {
      c.removeAllListeners('get');
      c.removeAllListeners('set');
      c.onGet(fail);
      c.onSet(fail);
    }
  }
};

module.exports = BroadlinkRMPlatform;
module.exports.PLATFORM_NAME = PLATFORM_NAME;
