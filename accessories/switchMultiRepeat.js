const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const delayForDuration = require('../helpers/delayForDuration');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { codesOf } = require('../helpers/codes');

const SwitchAccessory = require('./switch');

class SwitchMultiAccessory extends SwitchAccessory {

  constructor(log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    const { data } = this

    if (!Array.isArray(data)) {return log('The "switch-multi-repeat" type requires the config value for "data" an array of objects.')}

    const nonObjects = data.filter(obj => typeof obj !== 'object')
    if (nonObjects.length > 0) {return log('The "switch-multi-repeat" type requires the config value for "data" an array of objects.')}
  }

  setDefaults() {
    super.setDefaults();

    const { config } = this;

    config.interval = config.interval || 1;
  }

  reset() {
    super.reset();

    // Clear Timeouts
    if (this.intervalTimeoutPromise) {
      this.intervalTimeoutPromise.cancel();
      this.intervalTimeoutPromise = null;
    }

    if (this.pauseTimeoutPromise) {
      this.pauseTimeoutPromise.cancel();
      this.pauseTimeoutPromise = null;
    }
  }

  checkStateWithPing() { }

  async setSwitchState(hexData) {
    const { config } = this;
    const { interval } = config;

    if (!hexData) {
      this.checkAutoOnOff();

      return;
    }

    await catchDelayCancelError(async () => {
      // Itterate through each hex config in the array
      const steps = codesOf(hexData);
      for (let index = 0; index < steps.length; index++) {
        const { pause } = steps[index]

        await this.performRepeatSend(steps[index]);

        if (pause) {
          this.pauseTimeoutPromise = delayForDuration(pause);
          await this.pauseTimeoutPromise;
        } else if (index < steps.length - 1) {
          this.intervalTimeoutPromise = delayForDuration(interval);
          await this.intervalTimeoutPromise;
        }
      }

      this.checkAutoOnOff();
    });
  }

  async performRepeatSend(hexConfig) {
    const { data } = hexConfig;
    const interval = hexConfig.interval || 1;
    const sendCount = hexConfig.sendCount || 1;
    const sends = [];

    // Itterate through each hex config in the array
    for (let index = 0; index < sendCount; index++) {
      sends.push(this.sendCode(data));

      if (index < sendCount - 1) {
        this.intervalTimeoutPromise = delayForDuration(interval);
        await this.intervalTimeoutPromise;
      }
    }

    return (await Promise.all(sends)).every(Boolean);
  }

  setupServiceManager() {
    const { data, log, name, config, serviceManagerType } = this;

    setTimeout(() => {
      log(`\x1b[33m[Warning] \x1b[0m${name}: The "switch-multi-repeat" accessory is now deprecated and shall be removed in the future. Check out the updated "switch" documentation at http://github.com/lprhodes/homebridge-broadlink-rm`);
    }, 1600)

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Switch, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.On,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: Array.isArray(data) ? data : data.on,
        offData: Array.isArray(data) ? undefined : data.off,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });
  }
}

module.exports = SwitchMultiAccessory;
