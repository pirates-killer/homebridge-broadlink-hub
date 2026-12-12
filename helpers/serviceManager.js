const assert = require('assert')
const { getHap } = require('./hap')

class ServiceManager {

  constructor (name, serviceType, log) {
    assert(name, 'ServiceManager requireds a "name" to be provided.')
    assert(serviceType, 'ServiceManager requires the "type" to be provided.')
    assert(log, 'ServiceManager requires "log" to be provided.')
    
    this.log = log
    
    this.service = new serviceType(name);
    this.characteristics = {}

    this.addNameCharacteristic()
  }

  setCharacteristic (characteristic, value) {    
    this.service.setCharacteristic(characteristic, value);
  }

  updateCharacteristic (characteristic, value) {
    this.service.getCharacteristic(characteristic).updateValue(value);
  }

  getCharacteristic (characteristic) {
    return this.service.getCharacteristic(characteristic)
  }

  refreshCharacteristicUI (characteristic) {
    //Historically, we refreshed the UI using getValue(). This is being depricated and replaced by the parameter value, which unfortunately does not refresh the UI, instaed use updateCharacteristic(characteristic, value)
    this.updateCharacteristic(characteristic, this.service.getCharacteristic(characteristic).value);
  }

  // Convenience

  addCharacteristic ({ name, type, getSet, method, bind, props }) {
    this.characteristics[name] = type


    let handler;
    if (props) {
      props.propertyName = name

      assert('A value for `bind` is required if you are setting `props`')
      handler = method.bind(bind, props);
    } else {
      handler = bind ? method.bind(bind) : method
    }

    this.getCharacteristic(type).on(getSet, this.guardAvailability(bind, handler));
  }

  addGetCharacteristic ({ name, type, method, bind, props }) {
    this.addCharacteristic({ name, type, getSet: 'get', method, bind, props })
  }

  addSetCharacteristic ({ name, type, method, bind, props }) {
    this.addCharacteristic({ name, type, getSet: 'set', method, bind, props })
  }

  addToggleCharacteristic ({ name, type, getMethod, setMethod, bind, props }) {
    this.addGetCharacteristic({ name, type, method: getMethod, bind, props }) 
    this.addSetCharacteristic({ name, type, method: setMethod, bind, props }) 
  }

  /**
   * While the accessory's BroadLink is locked or not responding, reads and writes answer
   * "No Response" instead of showing a state that may be wrong or accepting a tap that can't
   * be sent.
   */
  guardAvailability (accessory, handler) {
    if (!accessory || typeof accessory.unavailableReason !== 'function') {return handler;}

    return (...args) => {
      const why = accessory.unavailableReason();
      if (!why) {return handler(...args);}

      const callback = args.find((a) => typeof a === 'function');
      const { HapStatusError, HAPStatus } = getHap();
      if (callback) {callback(new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE));}
    };
  }

  getCharacteristicTypeForName (name) {
    return this.characteristics[name]
  }

  // Name Characteristic

  addNameCharacteristic () {
    this.addCharacteristic({ name: 'name', type: Characteristic.Name, method: this.getName });
  }

  getName (callback) {
    const { name } = this

    this.log(`${name} getName: ${name}`);

    callback(null, name);
  }
}

module.exports = ServiceManager
