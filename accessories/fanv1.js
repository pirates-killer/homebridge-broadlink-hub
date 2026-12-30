const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const FanAccessory = require('./fan');

class Fanv1Accessory extends FanAccessory {
  powerCharacteristic () {
    return Characteristic.On;
  }

  setupServiceManager () {
    const { config, data, name, serviceManagerType } = this;
    const { on, off, counterClockwise, clockwise } = data || {};

    this.setDefaults();

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Fan, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.On,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: on,
        offData: off,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });
    
    this.serviceManager.addToggleCharacteristic({
      name: 'fanSpeed',
      type: Characteristic.RotationSpeed,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        setValuePromise: this.setFanSpeed.bind(this)
      }
    });
    this.setSpeedSteps();

    if (config.showRotationDirection) {
      this.serviceManager.addToggleCharacteristic({
        name: 'rotationDirection',
        type: Characteristic.RotationDirection,
        getMethod: this.getCharacteristicValue,
        setMethod: this.setCharacteristicValue,
        bind: this,
        props: {
          onData: counterClockwise,
          offData: clockwise,
          setValuePromise: this.sendSetting.bind(this)
        }
      });
    }
  }
}

module.exports = Fanv1Accessory;
