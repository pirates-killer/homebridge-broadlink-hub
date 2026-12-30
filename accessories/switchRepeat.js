const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const delayForDuration = require('../helpers/delayForDuration');
const SwitchAccessory = require('./switch');

class SwitchRepeatAccessory extends SwitchAccessory {

  setDefaults () {
    super.setDefaults();

    const { config } = this;

    config.interval = config.interval || 1;
    config.sendCount = config.sendCount || 1;
  }

  async sendSwitchCodes (hexData, turnsOn) {
    const { interval, onSendCount, offSendCount } = this.config;
    const sendCount = (turnsOn ? onSendCount : offSendCount) || this.config.sendCount;
    const sends = [];

    for (let index = 0; index < sendCount; index++) {
      sends.push(this.performSend(hexData));

      if (index < sendCount - 1) {
        this.intervalTimeoutPromise = delayForDuration(interval);
        await this.intervalTimeoutPromise;
      }
    }
    await Promise.all(sends);
  }

  setupServiceManager () {
    const { data, log, name, config, serviceManagerType } = this;

    setTimeout(() => {
      log(`\x1b[33m[Warning] \x1b[0m${name}: The "switch-repeat" accessory is now deprecated and shall be removed in the future. Check out the updated "switch" documentation at http://github.com/lprhodes/homebridge-broadlink-rm`);
    }, 1600)

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Switch, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.On,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: (data && typeof data === 'object') ? data.on : data,
        offData: (data && typeof data === 'object') ? data.off : undefined,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });
  }
}

module.exports = SwitchRepeatAccessory;
