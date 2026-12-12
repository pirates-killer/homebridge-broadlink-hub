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
const CONNECTION_OPTIONS = ['timeout', 'retries', 'sendGap', 'adaptiveTimeout'];

let homebridgeRef

const BroadlinkRMPlatform = class extends HomebridgePlatform {

  constructor (log, config = {}) {
    super(log, config, homebridgeRef);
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

    if (!hosts) {
      if (logLevel <=2) {log(`\x1b[35m[INFO]\x1b[0m Automatically discovering Broadlink RM devices.`)}
      discoverDevices(true, log, logLevel, config.deviceDiscoveryTimeout, deviceOptions);
      return;
    }

    discoverDevices(false, log, logLevel, undefined, deviceOptions);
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

// ---------------------------------------------------------------------------------------------
// Cached accessories ("dynamic platform").
//
// With the classic static platform, Homebridge rebuilds the bridge from scratch on every start.
// If the plugin ever starts without some accessory, HomeKit forgets it, with its room, scenes and
// automations. Here Homebridge keeps our accessories in its cache: they are restored before we
// run, we re-attach our services to them, and only an accessory removed from the config (or
// disabled) is removed from HomeKit. One that fails to set up is kept, showing "No Response".
//
// The accessory IDs are the ones Homebridge gave the static platform ("BroadlinkRM:<name>"),
// so switching keeps every room and automation. Homebridge allows only one cached-accessory
// instance of a platform per bridge, so if several "BroadlinkRM" blocks share one bridge they
// all stay static (each child bridge is its own process and can use the cache).

const PLATFORM_NAME = 'BroadlinkRM';

const isOurPlatform = (p) => p && typeof p.platform === 'string' &&
  (p.platform === PLATFORM_NAME || p.platform.endsWith(`.${PLATFORM_NAME}`));

/** Why this block must stay static, or null when it can use cached accessories. */
const staticReason = (config, api) => {
  if (!api || typeof api.registerPlatformAccessories !== 'function' || !api.platformAccessory) {return 'no Homebridge API';}
  if (config.staticAccessories === true) {return '"staticAccessories" is set';}
  if (config._bridge) {return null;}                    // a child bridge runs this block alone
  try {
    const fs = require('fs');
    const all = JSON.parse(fs.readFileSync(api.user.configPath(), 'utf8')).platforms || [];
    const onMain = all.filter((p) => isOurPlatform(p) && !p._bridge);
    return onMain.length > 1 ? `${onMain.length} BroadLink platform blocks share the main bridge` : null;
  } catch (err) {
    return `config.json could not be read (${err.message})`;
  }
};

class BroadlinkRMDynamicPlatform extends BroadlinkRMPlatform {
  constructor (log, config, api) {
    super(log, config);
    this.api = api;
    this.cachedAccessories = new Map();                 // UUID -> PlatformAccessory

    api.on('didFinishLaunching', () => {
      this.syncAccessories().catch((err) => {
        log(`\x1b[31m[ERROR]\x1b[0m Setting up accessories failed: ${err.stack || err.message}. Your accessories stay in HomeKit; fix the cause and restart.`);
        for (const accessory of this.cachedAccessories.values()) {this.markUnavailable(accessory);}
      });
    });
  }

  /** Called by Homebridge for each cached accessory before didFinishLaunching. */
  configureAccessory (accessory) {
    this.cachedAccessories.set(accessory.UUID, accessory);
  }

  uuidFor (name) {
    return this.api.hap.uuid.generate(`${PLATFORM_NAME}:${name}`);
  }

  async syncAccessories () {
    const { api, log } = this;
    const instances = [];

    await this.addAccessories(instances);
    this.prepareAccessories(instances);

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
  }

  /** Put the accessory instance's services on the (new or cached) HomeKit accessory. */
  attachServices (accessory, instance) {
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
  }

  /** Every read and write of a kept-but-broken accessory answers "No Response". */
  markUnavailable (accessory) {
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
  }
}

/**
 * What Homebridge constructs for each "BroadlinkRM" block: the cached-accessory platform when it
 * can be used, otherwise the classic static one (see staticReason).
 */
const createPlatform = function (log, config = {}, api) {
  const why = staticReason(config, api || homebridgeRef);
  if (!why) {return new BroadlinkRMDynamicPlatform(log, config, api || homebridgeRef);}
  if (api && log && config.staticAccessories !== true) {
    log(`\x1b[33m[WARNING]\x1b[0m Accessories are not cached by Homebridge (${why}). A start with an accessory missing can make HomeKit forget its room and automations; run each BroadLink block as a child bridge to avoid this.`);
  }
  return new BroadlinkRMPlatform(log, config);
};

module.exports = BroadlinkRMPlatform;
module.exports.createPlatform = createPlatform;
module.exports.BroadlinkRMDynamicPlatform = BroadlinkRMDynamicPlatform;
module.exports.staticReason = staticReason;
