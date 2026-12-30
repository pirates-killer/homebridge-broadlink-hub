const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const delayForDuration = require('../helpers/delayForDuration');
const catchDelayCancelError = require('../helpers/catchDelayCancelError')

const SwitchAccessory = require('./switch');

const nextTick = () => new Promise((resolve) => {setImmediate(resolve);});

class LightAccessory extends SwitchAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    const { brightness, hue, saturation } = this.state;
    Object.assign(this.actual, { lastBrightness: brightness, hue, saturation });
  }

  setDefaults () {
    super.setDefaults();
  
    const { config } = this;

    config.onDelay = config.onDelay || 0.1;
    config.defaultBrightness = config.defaultBrightness || 100;
  }

  settingsToResend () {
    return ['brightness', 'hue'];
  }

  reset () {
    super.reset();

    // Clear existing timeouts
    if (this.onDelayTimeoutPromise) {
      this.onDelayTimeoutPromise.cancel();
      this.onDelayTimeoutPromise = undefined
    }
  }

  async updateAccessories (accessories) {
    const { config, name, log, logLevel } = this;
    const { exclusives } = config;
    //console.log('updateAccessories: %s', this.name);

    if (exclusives) {
      exclusives.forEach(exname => {
        const exAccessory = accessories.find(x => x.name === exname);
        //console.log(exAccessory.name);
        if (exAccessory && exAccessory.config.type === 'light') {
	  if (!this.exclusives) {this.exclusives = [];}
	  if (!this.exclusives.find(x => x === exAccessory)) {
	    this.exclusives.push(exAccessory);
	  }
	  if (!exAccessory.exclusives) {exAccessory.exclusives = [];}
	  if (!exAccessory.exclusives.find(x => x === this)) {
	    exAccessory.exclusives.push(this);
	  }
        } else {
	  log(`${name}: No light accessory could be found with the name "${exname}". Please update the "exclusives" value or add matching light accessories.`);
        }
      });
    }
  }

  /** This light is on now: the lights it replaces show off. */
  turnOffExclusives () {
    const { log, name } = this;

    (this.exclusives || []).forEach(x => {
      if (!x.state.switchState) {return;}

      log(`${name} setSwitchState: (${x.name} is configured to be turned off)`);
      x.reset();
      x.actual = { ...x.actual, on: false, brightness: undefined, colour: undefined };
      x.want.power = false;
      x.state.switchState = false;
      x.serviceManager.updateCharacteristic(Characteristic.On, x.state.switchState);
    });
  }

  // The taps

  async setSwitchState (hexData, previousValue) {
    const { config, log, name, state, serviceManager, want } = this;

    want.power = true;
    if (!state.switchState) {this.reset();} // off: stop an "on" sequence, or the wait after it
    const syncing = this.keepInSync();

    if (state.switchState && !previousValue) {
      // Turning it on sets a brightness: the one that comes in the same request, or the default
      const count = this.brightnessCount;
      const cameFirst = this.brightnessTick;
      await nextTick();
      if (state.switchState && !cameFirst && this.brightnessCount === count) {
        state.brightness = (config.useLastKnownBrightness && state.brightness > 0) ? state.brightness : config.defaultBrightness;
        log(`${name} setSwitchState: (brightness: ${state.brightness})`);
        serviceManager.updateCharacteristic(Characteristic.Brightness, state.brightness);
        want.brightness = want.brightness || 'with on';
        await this.keepInSync();
      }
    }

    await syncing;
  }

  /** A brightness or colour turns the light on. */
  turnOn () {
    const { serviceManager, state } = this;
    if (state.switchState) {return;}

    state.switchState = true;
    serviceManager.updateCharacteristic(Characteristic.On, true);

    // Dimmed to 0 before, and now on by its colour
    if (state.brightness === 0) {
      state.brightness = this.config.defaultBrightness;
      serviceManager.updateCharacteristic(Characteristic.Brightness, state.brightness);
      this.want.brightness = 'with on';
    }
  }

  async setBrightness (hexData, previousValue, { before, isResend } = {}) {
    const { actual, serviceManager, state, want } = this;

    this.brightnessCount = (this.brightnessCount || 0) + 1;
    this.brightnessTick = true;
    setImmediate(() => {this.brightnessTick = false;});

    if (state.brightness > 0) {
      want.brightness = state.switchState && actual.on && !want.power && !isResend ? 'change' : 'with on';
      this.turnOn();
      await this.keepInSync();
      return;
    }

    // The slider at 0 is "off", for which HomeKit may or may not send "off" too. The last real
    // brightness stays, for when it goes on again.
    if (state.switchState) {
      state.switchState = false;
      serviceManager.updateCharacteristic(Characteristic.On, false);
      want.power = true;
      this.reset();
    }
    await nextTick(); // HomeKit is still setting the 0
    if (state.brightness === 0 && before > 0) {
      state.brightness = before;
      serviceManager.updateCharacteristic(Characteristic.Brightness, before);
    }
    await this.keepInSync();
  }

  // HomeKit sends a colour as two writes of one request, in either order

  async setHue () {
    this.want.colour = 'hue';
    this.turnOn();
    await this.keepInSync();
  }

  async setSaturation () {
    this.want.colour = this.want.colour || 'saturation';
    this.turnOn();
    await this.keepInSync();
  }

  // What goes out (see keepInSync)

  nextStep () {
    const { state, want } = this;
    const on = Boolean(state.switchState);

    if (this.needsPower(on)) {return () => this.sendPower(on);}
    if (!on) {return;} // a brightness or colour goes out with "on"
    if (want.brightness) {return () => this.sendBrightness();}
    if (want.colour) {return () => this.sendColour();}
  }

  async sendPower (on) {
    const { actual, config, data, log, name, state, want } = this;
    const hexData = data && (on ? data.on : data.off);
    const wasOn = actual.on;

    want.power = false;
    if (hexData && !(await this.performSend(hexData))) {
      this.goBack('switchState', state.switchState, wasOn);
      return;
    }

    if (!wasOn || !on) {
      actual.brightness = undefined;
      actual.colour = undefined;
    }
    actual.on = on;
    // Without an "on" code the brightness or colour has to turn it on
    actual.isUnsure = on && !wasOn && !hexData;
    if (!on || !state.switchState) {return;}
    this.turnOffExclusives();

    if (hexData && (want.brightness || want.colour)) {
      log(`${name} turned on, wait ${config.onDelay}s`);
      await catchDelayCancelError(async () => {
        this.onDelayTimeoutPromise = delayForDuration(config.onDelay);
        await this.onDelayTimeoutPromise;
      });
    }
  }

  /** A brightness or colour wasn't confirmed: go back, and show off if it had to turn the light on. */
  settingFailed (propertyName, value, actualValue) {
    this.goBack(propertyName, value, actualValue);
    if (!this.actual.isUnsure) {return;}

    this.actual.on = false;
    this.goBack('switchState', true, false);
  }

  async sendBrightness () {
    const { actual, data, log, name, serviceManager, state, want } = this;
    const { brightness } = state;
    const isChange = want.brightness === 'change';
    const foundValues = this.dataKeys('brightness');

    want.brightness = undefined;
    if (foundValues.length === 0) {
      // A light with only on and off codes: it can be switched, but not dimmed
      if (isChange) {
        log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} has no "brightnessNN" codes, so its brightness can't be changed.`);
        state.brightness = actual.lastBrightness ?? 100;
        serviceManager.updateCharacteristic(Characteristic.Brightness, state.brightness);
      }
      actual.lastBrightness = state.brightness;
      return;
    }
    if (actual.brightness === brightness) {return;}

    // Find brightness closest to the one requested
    const closest = foundValues.reduce((prev, curr) => Math.abs(curr - brightness) < Math.abs(prev - brightness) ? curr : prev);

    log(`${name} setBrightness: (closest: ${closest})`);
    if (!(await this.performSend(data[`brightness${closest}`]))) {
      actual.brightness = undefined;
      this.settingFailed('brightness', brightness, actual.lastBrightness);
      return;
    }

    actual.isUnsure = false;
    actual.brightness = brightness;
    actual.lastBrightness = brightness;
  }

  async sendColour () {
    const { actual, data, log, name, state, want } = this;
    const { hue = 0, saturation } = state;
    const isHue = want.colour === 'hue';

    want.colour = undefined;

    // Find hue closest to the one requested. If saturation is less than 10, choose white
    const closest = this.dataKeys('hue').reduce((prev, curr) => Math.abs(curr - hue) < Math.abs(prev - hue) ? curr : prev);
    const colour = (saturation < 10 && data.white) ? 'white' : `hue${closest}`;
    if (!isHue && colour === actual.colour) { // only a little paler
      actual.saturation = saturation;
      return;
    }

    log(`${name} setHue: (closest: ${colour})`);
    if (!(await this.performSend(data[colour]))) {
      actual.colour = undefined;
      this.settingFailed('hue', state.hue, actual.hue);
      this.goBack('saturation', saturation, actual.saturation);
      return;
    }

    actual.isUnsure = false;
    Object.assign(actual, { colour, hue, saturation });
  }

  dataKeys (filter) {
    const { data } = this;
    const allHexKeys = Object.keys(data || {});

    if (!filter) {return allHexKeys;}

    // Create an array of value specified in the data config
    const foundValues = [];

    allHexKeys.forEach((key) => {
      const parts = key.split(filter);

      if (parts.length !== 2) {return;}

      foundValues.push(parts[1]);
    })

    return foundValues
  }

  setupServiceManager () {
    const { data, name, config, serviceManagerType } = this;
    const { on, off } = data || { };
    
    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Lightbulb, this.log);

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
      name: 'brightness',
      type: Characteristic.Brightness,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        setValuePromise: this.setBrightness.bind(this),
        ignorePreviousValue: true // TODO: Check what this does and test it
      }
    });

    if (this.dataKeys('hue').length > 0) {
      this.serviceManager.addToggleCharacteristic({
        name: 'hue',
        type: Characteristic.Hue,
        getMethod: this.getCharacteristicValue,
        setMethod: this.setCharacteristicValue,
        bind: this,
        props: {
          setValuePromise: this.setHue.bind(this),
          ignorePreviousValue: true // TODO: Check what this does and test it
        }
      });

      this.serviceManager.addToggleCharacteristic({
        name: 'saturation',
        type: Characteristic.Saturation,
        getMethod: this.getCharacteristicValue,
        setMethod: this.setCharacteristicValue,
        bind: this,
        props: {
          setValuePromise: this.setSaturation.bind(this),
          ignorePreviousValue: true // TODO: Check what this does and test it
        }
      });
    }
  }
}

module.exports = LightAccessory;
