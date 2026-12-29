const persistentState = require('./helpers/persistentState');
const { trackSends } = require('../helpers/sendTracking');
const { getDevice } = require('../helpers/getDevice');
const { getHap } = require('../helpers/hap');

const NOT_FOUND = 'has not been found on the network yet';
let mqtt; // loaded on first use: only accessories with mqttURL need it

const addSaveProxy = (name, target, saveFunc) => {
  const handler = {
    set(target, key, value) {
      target[key] = value;

      saveFunc(target);

      return true
    }
  }

  return new Proxy(target, handler);
}

// HomeKit gives up on a write after about 9 s. An action that takes longer (a long code sequence)
// is answered before that and corrected afterwards if it fails.
const CONFIRM_LIMIT = 7;

const settledWithin = (promise, seconds) => new Promise((resolve) => {
  const timer = setTimeout(resolve, seconds * 1000);
  promise.then((value) => {
    clearTimeout(timer);
    resolve(value);
  });
});

class HomebridgeAccessory {

  constructor(log, config = {}, serviceManagerType = 'ServiceManager') {
    this.serviceManagerType = serviceManagerType;

    const { disableLogs, host, name, data, persistState, resendDataAfterReload, resendDataAfterReloadDelay } = config;

    this.log = (!disableLogs && log) ? log : () => { };
    if (this.logLevel === undefined) {this.logLevel = 2;} //Default to info
    this.config = config;

    this.host = host;
    this.name = name;
    this.data = data;

    this.state = {}

    this.checkConfig(config)
    this.setupServiceManager()
    this.loadState()

    this.setDefaults();

    this.subscribeToMQTT();
  }

  setDefaults() {
    if (this.config.allowResend === undefined) {
      if (this.config.preventResendHex === undefined) {
        this.config.allowResend = true;
      } else {
        this.config.allowResend = !this.config.preventResendHex;
      }
    }
  }

  restoreStateOrder() { }

  correctReloadedState() { }

  checkConfig(config) {
    const { name, log, logLevel } = this;
    if (typeof config !== 'object') {return;}

    Object.keys(config).forEach((key) => {
      const value = config[key];

      // IR/RF codes are text by nature (an all-digit hex code is still a code)
      if (key === 'data') {return;}

      if (value === 'true' || value === 'false') {
        throw new Error(`"${key}" must be ${value} without quotes, not "${value}"`);
      } else if (Array.isArray(value)) {
        value.forEach((item) => {
          this.checkConfig(item);
        })
      } else if (typeof value === 'object') {
        this.checkConfig(value);
      } else if (value === '0' || (typeof value === 'string' && parseInt(value) !== 0 && !isNaN(parseInt(value)))) {

        if (typeof value === 'string' && value.split('.').length - 1 > 1) {return;}
        if (typeof value === 'string' && !value.match(/^\d\.{0,1}\d*$/)) {return;}

        throw new Error(`"${key}" must be the number ${value} without quotes, not "${value}"`);
      }
    })
  }

  /** Without codes, or with a sensor of another source, there is nothing it needs a BroadLink for. */
  needsBroadlink() {
    return Boolean(this.data);
  }

  /** Why this accessory's BroadLink can't be used now (not found, locked, not responding), or null. */
  unavailableReason() {
    if ((this.config.isUnitTest && !this.host) || !this.needsBroadlink()) {return null;}
    const device = getDevice({ host: this.host });
    if (!device) {return NOT_FOUND;} // logged once for all accessories (helpers/getDevice.js)
    const why = typeof device.availability === 'function' ? device.availability() : null;

    const before = this._unavailableWhy || null;
    if (why !== before) {
      this._unavailableWhy = why;
      if (why && this.logLevel <= 3) {this.log(`\x1b[33m[WARNING]\x1b[0m ${this.name}: "No Response" in the Home app, its BroadLink ${device.host.address} ${why}.`);}
      if (!why && before && device && this.logLevel <= 2) {this.log(`\x1b[35m[INFO]\x1b[0m ${this.name}: its BroadLink works again.`);}
    }
    return why;
  }

  identify(callback) {
    const { name, log, logLevel } = this

    if (logLevel <= 1) {log(`Identify requested for ${name}`);}

    callback();
  }

  performSetValueAction({ host, data, log, name }) {
    throw new Error('The "performSetValueAction" method must be overridden.');
  }

  async setCharacteristicValue(props, value, callback) {
    const { config, host, log, name, logLevel } = this;

    try {
      const { delay, resendDataAfterReload, allowResend } = config;
      const { service, propertyName, onData, offData, setValuePromise, ignorePreviousValue, confirm } = props;

      const capitalizedPropertyName = propertyName.charAt(0).toUpperCase() + propertyName.slice(1);

      if (delay) {
        if (this.logLevel <= 3) {log(`${name} set${capitalizedPropertyName}: ${value} (delaying by ${delay}s)`);}

        await delayForDuration(delay);
      }

      if (this.logLevel <= 2) {log(`${name} set${capitalizedPropertyName}: ${value}`);}

      if (this.isReloadingState && !resendDataAfterReload) {
        this.state[propertyName] = value;

        if (this.logLevel <= 3) {log(`${name} set${capitalizedPropertyName}: already ${value} (no data sent - A)`);}

        callback(null);
        return;
      }

      if (!ignorePreviousValue && this.state[propertyName] == value && !this.isReloadingState) {
        if (!allowResend) {
          if (this.logLevel <= 3) {log(`${name} set${capitalizedPropertyName}: already ${value} (no data sent - B)`);}

          callback(null);
          return;
        }
      }

      let previousValue = this.state[propertyName];
      if (this.isReloadingState && resendDataAfterReload) {
        previousValue = undefined
      }

      this.state[propertyName] = value;
      const action = this.trackAction(propertyName, previousValue);

      // Set toggle data if this is a toggle
      const data = value ? onData : offData;

      // HomeKit gets its answer at once. If the BroadLink then doesn't confirm the code(s), the
      // tile goes back to what it showed, rather than showing a state the device never got.
      // Locks and garage doors ("confirm") wait for the result, so HomeKit gets the error.
      const done = trackSends(() => {
        if (setValuePromise) {return setValuePromise(data, previousValue);}
        if (data) {return this.performSetValueAction({ host, data, log, name });}
      })
        .then((sends) => {
          const failed = Boolean(sends.failed || sends.missing);
          this.afterSend(props, value, action.finish(value, sends.sent > 0 && !failed), sends);
          return failed;
        })
        .catch((err) => {
          action.finish(value, false);
          log(`\x1b[31m[ERROR]\x1b[0m ${name} set${capitalizedPropertyName}: ${err.message}`);
          return true;
        });

      if (confirm && await settledWithin(done, CONFIRM_LIMIT)) {
        const { HapStatusError, HAPStatus } = getHap();
        callback(new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE));
        return;
      }

      callback(null);
    } catch (err) {
      if (this.logLevel <= 4) {log('setCharacteristicValue error:', err.message)}
      callback(err)
    }
  }

  /**
   * What to go back to if an action fails: the value before it or, when it was started while
   * another one was still being sent, the last value that is known to have worked.
   */
  trackAction(propertyName, previousValue) {
    this.pendingActions = this.pendingActions || {};
    const pending = this.pendingActions[propertyName] = this.pendingActions[propertyName] || { count: 0 };
    if (!pending.count) {pending.confirmed = previousValue;}
    pending.count += 1;

    let finished = false;
    return {
      finish: (value, confirmed) => {
        if (finished) {return pending.confirmed;}
        finished = true;
        pending.count -= 1;
        const goBackTo = pending.confirmed;
        if (confirmed) {pending.confirmed = value;}
        return goBackTo;
      }
    };
  }

  /** Called after a value went back because its code failed (accessories override it). */
  afterRevert() { }

  /** A code of this action wasn't confirmed: show the previous value again. */
  afterSend(props, value, previousValue, { sent, failed, missing }) {
    if (!failed && !missing) {return;}
    const { propertyName, noRevert } = props;
    const capitalizedPropertyName = propertyName.charAt(0).toUpperCase() + propertyName.slice(1);
    const what = !failed ? 'there is no code for it in the config'
      : `${sent > 1 ? `${failed} of ${sent} codes were` : 'the code was'} not confirmed by the BroadLink`;

    const type = this.serviceManager.getCharacteristicTypeForName(propertyName);

    // Never set before: go back to what the Home app showed (off / the lowest value).
    if (previousValue === undefined && type) {
      const { format, minValue } = this.serviceManager.getCharacteristic(type).props;
      previousValue = format === 'bool' ? false : (minValue || 0);
    }

    // Changed again since, or nothing to go back to: just say so.
    if (noRevert || previousValue === undefined || this.state[propertyName] !== value) {
      if (this.logLevel <= 4) {this.log(`\x1b[33m[WARNING]\x1b[0m ${this.name} set${capitalizedPropertyName}: ${value}, but ${what}.`);}
      return;
    }

    this.state[propertyName] = previousValue;
    if (type) {this.serviceManager.updateCharacteristic(type, previousValue);}
    if (this.logLevel <= 4) {this.log(`\x1b[33m[WARNING]\x1b[0m ${this.name} set${capitalizedPropertyName}: ${value} not done, ${what}. Showing ${previousValue} again.`);}
    this.afterRevert(propertyName);
  }

  async getCharacteristicValue(props, callback) {
    const { propertyName } = props;
    const { log, name, logLevel } = this;
    let value;

    const capitalizedPropertyName = propertyName.charAt(0).toUpperCase() + propertyName.slice(1);

    if (this.state[propertyName] === undefined) {
      const thisCharacteristic = this.serviceManager.getCharacteristicTypeForName(propertyName);
      if (this.serviceManager.getCharacteristic(thisCharacteristic).props.format != 'bool' && this.serviceManager.getCharacteristic(thisCharacteristic).props.minValue) {
        value = this.serviceManager.getCharacteristic(thisCharacteristic).props.minValue;
      } else {
        value = 0;
      }
    } else {
      value = this.state[propertyName];
    }

    if (this.logLevel <= 1) {log(`${name} get${capitalizedPropertyName}: ${value}`);}
    callback(null, value);
  }

  loadState() {
    const { config, log, logLevel, name, serviceManager } = this;
    const { host, resendDataAfterReload } = config;
    let { resendDataAfterReloadDelay, persistState } = config;

    // Set defaults
    if (persistState === undefined) {persistState = true;}
    if (!resendDataAfterReloadDelay) {resendDataAfterReloadDelay = 2}

    if (!persistState) {return;}

    // Load state from file
    const restoreStateOrder = this.restoreStateOrder();
    const state = persistentState.load({ host, name }) || {};

    // Allow each accessory to correct the state if necessary
    this.correctReloadedState(state);

    // Proxy so that whenever this.state is changed, it will persist to disk
    this.state = addSaveProxy(name, state, (state) => {
      persistentState.save({ host, name, state });
    });

    // Refresh the UI and resend data based on existing state
    Object.keys(serviceManager.characteristics).forEach((name) => {
      if (this.state[name] === undefined) {return;}

      const characteristcType = serviceManager.characteristics[name];

      // Refresh the UI for any state that's been set once the init has completed
      // Use timeout as we want to make sure this doesn't happen until after all child contructor code has run
      setTimeout(() => {
        if (persistState) {serviceManager.refreshCharacteristicUI(characteristcType);}
      }, 200);

      // Re-set the value in order to resend
      if (resendDataAfterReload) {

        // Delay to allow Broadlink to be discovered
        setTimeout(() => {
          const value = this.state[name];

          serviceManager.setCharacteristic(characteristcType, value);
        }, (resendDataAfterReloadDelay * 1000));
      }
    })

    if (resendDataAfterReload) {
      this.isReloadingState = true;

      setTimeout(() => {
        this.isReloadingState = false;

        if (this.logLevel <= 2) {log(`${name} Accessory Ready`);}
      }, (resendDataAfterReloadDelay * 1000) + 300);
    } else {
      if (this.logLevel <= 2) {log(`${name} Accessory Ready`);}
    }
  }

  getInformationServices() {
    const informationService = new Service.AccessoryInformation();
    informationService
      .setCharacteristic(Characteristic.Manufacturer, this.manufacturer || 'Homebridge Easy Platform')
      .setCharacteristic(Characteristic.Model, this.model || 'Unknown')
      .setCharacteristic(Characteristic.SerialNumber, this.serialNumber || 'Unknown');

    return [informationService];
  }

  getServices() {
    const services = this.getInformationServices();

    services.push(this.serviceManager.service);

    if (this.historyService && this.config.noHistory !== true) {
      //Note that noHistory is not working as intended. Need to pull from platform config
      services.push(this.historyService);
    }

    return services;
  }

  // MQTT Support
  subscribeToMQTT() {
    const { config, log, logLevel, name } = this;
    const { mqttURL, mqttUsername, mqttPassword } = config;
    let { mqttTopic } = config;

    if (!mqttTopic || !mqttURL) {return;}

    this.mqttValues = {};
    this.mqttValuesTemp = {};

    // Perform some validation of the mqttTopic option in the config. 
    if (typeof mqttTopic !== 'string' && !Array.isArray(mqttTopic)) {
      if (this.logLevel <= 4) {log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} \x1b[33mmqttTopic\x1b[0m value is incorrect. Please check out the documentation for more details.`)}

      return;
    }

    if (Array.isArray(mqttTopic)) {
      const erroneousTopics = mqttTopic.filter((mqttTopicObj) => {
        if (typeof mqttTopic !== 'object') {return true;}

        const { identifier, topic } = mqttTopicObj;

        if (!identifier || !topic) {return true;}
        if (typeof identifier !== 'string') {return true;}
        if (typeof topic !== 'string') {return true;}
      });

      if (erroneousTopics.length > 0) {
        if (this.logLevel <= 4) {log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} \x1b[33mmqttTopic\x1b[0m value is incorrect. Please check out the documentation for more details.`)}

        return;
      }
    }

    // mqqtTopic may be an array or an array of objects. Add to a new array if string.
    if (typeof mqttTopic === 'string') {
      const mqttTopicObj = {
        identifier: 'unknown',
        topic: mqttTopic
      }

      mqttTopic = [mqttTopicObj]
    }

    // Create an easily referenced instance variable
    const mqttTopicIdentifiersByTopic = {};
    mqttTopic.forEach(({ identifier, topic }) => {
      mqttTopicIdentifiersByTopic[topic] = identifier;
    })

    // Connect to mqtt
    const mqttClientID = 'mqttjs_' + Math.random().toString(16).substr(2, 8);
    const options = {
      keepalive: 10,
      clientId: this.client_Id,
      protocolId: 'MQTT',
      protocolVersion: 4,
      clean: true,
      reconnectPeriod: 1000,
      connectTimeout: 30 * 1000,
      serialnumber: mqttClientID,
      username: mqttUsername,
      password: mqttPassword,
      will: {
        topic: 'WillMsg',
        payload: 'Connection Closed abnormally..!',
        qos: 0,
        retain: false
      },
      rejectUnauthorized: false
    };

    mqtt = mqtt || require('mqtt');
    const mqttClient = mqtt.connect(mqttURL, options);
    this.mqttClient = mqttClient;

    // Subscribe to topics
    this.isMQTTConnecting = true;

    // Timeout isMQTTConnecting - it's used to prevent error messages about not being connected.
    setTimeout(() => {
      this.isMQTTConnecting = false;
    }, 2000)

    mqttClient.on('connect', () => {
      this.isMQTTConnecting = false;

      if (this.logLevel <= 2) {log(`\x1b[35m[INFO]\x1b[0m ${name} MQTT client connected.`)}

      mqttTopic.forEach(({ topic }) => {
        mqttClient.subscribe(topic)
      })
    })

    mqttClient.on('error', () => {
      this.isMQTTConnecting = false;
    })

    mqttClient.on('message', (topic, message) => {
      const identifier = mqttTopicIdentifiersByTopic[topic];

      this.onMQTTMessage(identifier, message);
    })
  }

  onMQTTMessage(identifier, message) {
    this.mqttValuesTemp[identifier] = message.toString();
  }

  mqttValueForIdentifier(identifier) {
    const { log, logLevel, name } = this;

    if (!this.mqttClient) {
      if (logLevel <= 4) {log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} has an "mqttURL" but no valid "mqttTopic", so there is no value to read.`);}
      return;
    }

    let value = this.mqttValues[identifier];

    // No identifier may have been set in the user's config so let's try "unknown" too
    if (value === undefined) {value = this.mqttValues.unknown;}

    if (!this.mqttClient.connected) {
      if (!this.isMQTTConnecting && logLevel <= 4) {log(`\x1b[31m[ERROR]\x1b[0m ${name} MQTT client is not connected. Value could not be found for topic with identifier "${identifier}".`);}

      return;
    }

    if (value === undefined) {
      if (this.logLevel <= 4) {log(`\x1b[31m[ERROR]\x1b[0m ${name} No MQTT value could be found for topic with identifier "${identifier}".`);}

      return;
    }

    return value;
  }
}

module.exports = HomebridgeAccessory;

const delayForDuration = (duration) => {
  return new Promise((resolve) => {
    setTimeout(resolve, duration * 1000)
  })
}
