const { assert } = require('../helpers/compat');
const { randomUUID } = require('crypto');
const fs = require('fs');
const { findKey } = require('../helpers/compat');

const delayForDuration = require('../helpers/delayForDuration');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { getDevice } = require('../helpers/getDevice');
const HumidifierAccessory = require('./humidifier-dehumidifier');
const { guard, settle } = require('../helpers/guard');
const { getHap } = require('../helpers/hap');

class HumiditySensorAccessory extends HumidifierAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);
  }

  setDefaults () {
    const { config, state } = this;

    // Set config default values
    config.humidityUpdateFrequency = config.humidityUpdateFrequency || 10;
    config.humidityAdjustment = config.humidityAdjustment || 0;

    state.firstHumidityUpdate = true;
  }

  needsBroadlink () {
    return !this.config.mqttURL && !this.config.humidityFilePath;
  }

  // A sensor without a reading says so ("No Response"): 0 % could set off an automation
  noHumidityYet () {
    const { HapStatusError, HAPStatus } = getHap();
    return { error: new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE) };
  }

  //Method inhertied but not required
  async updateDeviceState () { return;}
  
  getBatteryAlert (callback) {
    const { config, name, state, log, logLevel } = this;

    const batteryAlert = state.batteryLevel <= 20? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL;
    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} Battery Level:`,state.batteryLevel,'Alert:',batteryAlert);}

    callback(null, batteryAlert);
  }
  
  getBatteryLevel (callback) {
    const { config, name, state, log, logLevel } = this;
    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} Battery Level:`,state.batteryLevel);}
    const level = parseFloat(state.batteryLevel);
    callback(null, Number.isFinite(level) ? level : 100); // HAP needs a finite number
  }

  // Service Manager Setup
  setupServiceManager () {
    const { config, name, serviceManagerType } = this;

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.HumiditySensor, this.log);

    this.serviceManager.addGetCharacteristic({
      name: 'currentHumidity',
      type: Characteristic.CurrentRelativeHumidity,
      method: this.getCurrentHumidity,
      bind: this
    });

    if (config.batteryAlerts){
      this.serviceManager.addGetCharacteristic({
        name: 'batteryAlert',
        type: Characteristic.StatusLowBattery,
        method: this.getBatteryAlert,
        bind: this
      })
      
      this.serviceManager.addGetCharacteristic({
        name: 'batteryLevel',
        type: Characteristic.BatteryLevel,
        method: this.getBatteryLevel,
        bind: this
      })
    }
  }
}

module.exports = HumiditySensorAccessory
