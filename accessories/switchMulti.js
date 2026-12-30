const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const delayForDuration = require('../helpers/delayForDuration')
const SwitchAccessory = require('./switch');
const { codesOf } = require('../helpers/codes');

class SwitchMultiAccessory extends SwitchAccessory {

  constructor (log, config = {}, serviceManagerType) {    
    super(log, config, serviceManagerType);

    const { data } = this

    if (!Array.isArray(data) && !(data && (Array.isArray(data.on) || Array.isArray(data.off)))) {log('The "switch-multi" type requires the config value for "data" to be an array of hex codes.');}
  }

  setDefaults () {
    super.setDefaults();

    const { config } = this;

    config.interval = config.interval || 1;
  }

  async sendSwitchCodes (hexData) {
    const { interval } = this.config;
    const codes = codesOf(hexData);
    const sends = [];

    // Itterate through each hex config in the array
    for (let index = 0; index < codes.length; index++) {
      sends.push(this.sendCode(codes[index].data));

      if (index < codes.length - 1) {
        this.intervalTimeoutPromise = delayForDuration(interval);
        await this.intervalTimeoutPromise;
      }
    }
    await Promise.all(sends);
  }

  setupServiceManager () {
    const { data, log, name, config, serviceManagerType } = this;

    setTimeout(() => {
      log(`\x1b[33m[Warning] \x1b[0m${name}: The "switch-multi" accessory is now deprecated and shall be removed in the future. Check out the updated "switch" documentation at http://github.com/lprhodes/homebridge-broadlink-rm`);
    }, 1600)
    
    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Switch, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.On,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: Array.isArray(data) ? data : data && data.on,
        offData: Array.isArray(data) ? undefined : data && data.off,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });
  }
}

module.exports = SwitchMultiAccessory;
