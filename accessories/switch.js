const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const PoweredAccessory = require('./powered');

class SwitchAccessory extends PoweredAccessory {

  /** Send the codes for this tap (the older multi and repeat switches have their own way). */
  sendSwitchCodes (hexData) {
    return this.performSend(hexData);
  }

  async setSwitchState (hexData) {
    const { config, state, serviceManager } = this;
    const turnsOn = Boolean(state.switchState);
    const isLatest = this.startAction('power');

    this.reset(); // a newer tap replaces what is still being sent

    // Off again at once, so the next tap counts, however soon it comes
    if (config.stateless === true) {state.switchState = false;}

    if (hexData) {await catchDelayCancelError(() => this.sendSwitchCodes(hexData, turnsOn));}
    if (!isLatest()) {return;}

    if (config.stateless === true) {
      serviceManager.updateCharacteristic(Characteristic.On, false);
    } else {
      this.checkAutoOnOff();
    }
  }

  setupServiceManager () {
    const { data, name, config, serviceManagerType } = this;
    const { on, off } = data || { };
    
    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Switch, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.On,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: on || data,
        offData: off || undefined,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });
  }
}

module.exports = SwitchAccessory;
