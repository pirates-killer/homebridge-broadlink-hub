const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const { codesOf, hasCode, sameCode } = require('../helpers/codes');
const PoweredAccessory = require('./powered');

const SPEED_KEY = /^fanSpeed(\d+)$/;

const nextTick = () => new Promise((resolve) => {setImmediate(resolve);});

class FanAccessory extends PoweredAccessory {

  constructor(log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);
    this.actual.lastSpeed = this.state.fanSpeed;
  }

  powerCharacteristic() {
    return Characteristic.Active;
  }

  setDefaults() {
    super.setDefaults();
    const { config, state } = this;

    config.showSwingMode = config.hideSwingMode === true || config.showSwingMode === false ? false : true;
    config.showRotationDirection = config.hideRotationDirection === true || config.showRotationDirection === false ? false : true;
    config.stepSize = isNaN(config.stepSize) || config.stepSize > 100 || config.stepSize < 1 ? 1 : config.stepSize;

    if (config.speedSteps) {
      config.stepSize = Math.floor(100 / config.speedSteps);
    }

    // The Home app sends a speed while the slider is still moving and then the final one, within
    // a second. Two codes sent back to back make many fans take only the first, so the fan ends
    // one step behind what HomeKit shows. Wait for the slider to settle and send the final speed.
    config.speedSettle = (config.speedSettle === undefined || isNaN(config.speedSettle) || config.speedSettle < 0) ? 0.8 : Number(config.speedSettle);

    // Which codes go out when the Home app turns the fan on and sets a speed in one tap
    if (!['auto', 'both', 'speed'].includes(config.onWithSpeed)) {config.onWithSpeed = 'auto';}

    // Only for a fan that is off: one that is running keeps its speed when Homebridge restarts
    if (config.alwaysResetToDefaults && !state.switchState) {state.fanSpeed = this.defaultSpeed();}
  }

  /** The speed to go back to when the fan turns off ("alwaysResetToDefaults"). */
  defaultSpeed() {
    const { config } = this;

    if (config.defaultSpeedStep && config.stepSize) {return config.defaultSpeedStep * config.stepSize;}
    return config.defaultFanSpeed !== undefined ? config.defaultFanSpeed : 100;
  }

  // Swing has one toggle code, so it is never sent again
  settingsToResend() {
    return ['rotationDirection', 'fanSpeed'];
  }

  /** Show a speed without sending anything. */
  showSpeed(speed) {
    this.state.fanSpeed = speed;
    // Not while HomeKit is still setting it, or its value would win
    setImmediate(() => this.serviceManager.updateCharacteristic(Characteristic.RotationSpeed, this.state.fanSpeed));
  }

  /** Speed 0 only means "off": keep the last real speed for when the fan goes on again. */
  keepSpeed() {
    if (this.state.fanSpeed !== 0 || !this.lastRealSpeed) {return;}
    this.showSpeed(this.lastRealSpeed);
    this.want.speed = this.lastRealSpeed !== this.actual.lastSpeed;
  }

  // The taps

  async setSwitchState() {
    const { state } = this;

    this.want.power = true;

    // Off: stop an "on" sequence. A speed that was still waiting goes out with the next "on".
    if (!state.switchState) {
      this.reset();
      if (this.speedSettleTimer && state.fanSpeed !== 0) {this.want.speed = true;}
      this.stopSettling();
    } else if (state.fanSpeed === 0) {
      this.stopSettling(); // at 0 a moment ago, and now on
    }
    this.keepSpeed();

    await this.keepInSync();
  }

  async setFanSpeed(hexData, previousValue, { before = previousValue } = {}) {
    const { config } = this;

    if (before > 0) {this.lastRealSpeed = before;}

    this.stopSettling(false);
    if (!config.speedSettle) {return this.speedSettled();}

    this.speedSettleTimer = setTimeout(() => {
      this.stopSettling();
      this.speedSettled().catch((err) => this.log(`${this.name} setFanSpeed error: ${err.message}`));
    }, config.speedSettle * 1000);
  }

  /** The slider is still: this is the speed that is wanted. */
  async speedSettled() {
    const { data, state } = this;

    // At 0 is "off", for which HomeKit may or may not send "off" too
    if (state.fanSpeed === 0 && !hasCode(data && data.fanSpeed0)) {
      if (state.switchState) {
        state.switchState = 0;
        this.want.power = true;
        this.reset();
        setImmediate(() => this.serviceManager.updateCharacteristic(this.powerCharacteristic(), state.switchState));
      }
      this.keepSpeed();
    } else {
      this.want.speed = true;
    }

    await this.keepInSync();
  }

  /** Stop waiting for the slider. `done`: let an "on" that waited for the speed go on. */
  stopSettling(done = true) {
    clearTimeout(this.speedSettleTimer);
    this.speedSettleTimer = null;
    if (done && this.whenSettled) {
      this.whenSettled();
      this.whenSettled = undefined;
    }
  }

  /** Swing, direction, child lock ...: after an "on" of the same scene, as a fan that is off ignores them. */
  async sendSetting(data) {
    await nextTick();
    if (this.syncing) {await this.syncing;}

    return this.sendRequired(data);
  }

  // What goes out (see keepInSync)

  nextStep() {
    const { data, state, want } = this;
    const on = Boolean(state.switchState);

    if (this.needsPower(on)) {
      // Turning the fan on in the Home app sends a speed too, so "on" and the speed would be two
      // codes for one tap. Send only the speed if that is enough to start the fan (onWithSpeed).
      if (on && this.speedTurnsOn(data && data.on)) {
        if (this.speedSettleTimer) {return () => new Promise((resolve) => {this.whenSettled = resolve;});}
        if (want.speed) {return () => this.sendSpeed();}
      }
      return () => this.sendPower(on);
    }

    // While the fan is off a speed code could turn it on: it goes out with "on"
    return on && want.speed ? () => this.sendSpeed() : undefined;
  }

  /** The code for on or off (the humidifier has an exception). */
  powerCode(on) {
    const { data } = this;
    return data && (on ? data.on : data.off);
  }

  async sendPower(on) {
    const { actual, config, state, want } = this;
    const hexData = this.powerCode(on);
    const wanted = state.switchState;

    want.power = false;
    if (hexData && !(await this.performSend(hexData))) {
      this.goBack('switchState', wanted, Number(actual.on));
      return;
    }

    actual.on = on;
    actual.speed = undefined;
    if (on) {
      // The speed it starts with, if that is known
      if (config.defaultSpeedStep && config.stepSize) {actual.speed = config.defaultSpeedStep * config.stepSize;}
      const speedKey = Object.keys(this.data || {}).find((key) => SPEED_KEY.test(key) && sameCode(this.data[key], hexData));
      if (speedKey) {actual.speed = Number(speedKey.match(SPEED_KEY)[1]);}
    } else if (config.alwaysResetToDefaults && !state.switchState) {
      this.showSpeed(this.defaultSpeed());
      want.speed = false;
    }
  }

  /**
   * Can a speed code replace this "on" code? "auto": yes if "on" is itself one of the fanSpeedNN
   * codes, as that button then starts the fan. "speed" / "both": the user decided.
   */
  speedTurnsOn(hexData) {
    const { config, data } = this;
    if (!hexData || config.speedCycle || config.onWithSpeed === 'both') {return false;}

    const speedCodes = Object.keys(data || {}).filter((key) => SPEED_KEY.test(key)).map((key) => data[key]);

    return config.onWithSpeed === 'speed' ? speedCodes.length > 0 : speedCodes.some((code) => sameCode(code, hexData));
  }

  /** Send the closest speed there is. It turns the fan on if that is what is wanted. */
  async sendSpeed() {
    const { actual, config, data, log, state, name, logLevel, want } = this;
    const speed = state.fanSpeed;
    const turnsOn = want.power || !actual.on;

    want.speed = false;

    // Create an array of speeds specified in the data config
    const foundSpeeds = Object.keys(data || {}).filter((key) => SPEED_KEY.test(key)).map((key) => Number(key.match(SPEED_KEY)[1]));

    if (config.speedCycle && config.speedSteps) {
      for (let i = 1; i <= config.speedSteps; i++) {
        foundSpeeds.push(config.stepSize * i);
      }
    }

    if (foundSpeeds.length === 0) {
      log(`${name} setFanSpeed: No fan speed hex codes provided.`);
      return;
    }

    // Find speed closest to the one requested
    const closestTo = (value) => foundSpeeds.reduce((prev, curr) => Math.abs(curr - value) < Math.abs(prev - value) ? curr : prev);
    const closest = closestTo(speed);
    if (logLevel <= 2) {log(`${name} setFanSpeed: (closest: ${closest})`);}

    if (!turnsOn && actual.speed === closest) {
      actual.lastSpeed = speed;
      return;
    }

    let hexData = data[`fanSpeed${closest}`];

    if (config.speedCycle) {
      // One button that steps through the speeds: count from the last one sent. If that isn't
      // known (just turned on, or Homebridge restarted), from the one Home was showing.
      let fanSpeed = actual.speed ?? closestTo(actual.lastSpeed || 0);
      hexData = [];

      if (fanSpeed > closest) {
        while (fanSpeed < config.speedSteps * config.stepSize) {
          hexData.push(...codesOf(data.fanSpeed));
          fanSpeed += config.stepSize;
        }

        fanSpeed = 0;
      }

      while (fanSpeed < closest) {
        hexData.push(...codesOf(data.fanSpeed));
        fanSpeed += config.stepSize;
      }
    }

    const wanted = state.switchState;
    if (turnsOn) {want.power = false;}

    if (!(await this.performSend(hexData))) {
      this.goBack('fanSpeed', speed, actual.lastSpeed);
      // This speed was also what had to start the fan
      if (turnsOn) {this.goBack('switchState', wanted, Number(actual.on));}
      return;
    }

    actual.speed = closest;
    actual.lastSpeed = speed;
    if (turnsOn) {actual.on = true;}
  }

  /** HomeKit's slider gets the steps of the config. */
  setSpeedSteps() {
    this.serviceManager.getCharacteristic(Characteristic.RotationSpeed).setProps({
      minStep: this.config.stepSize,
      minValue: 0,
      maxValue: 100
    });
  }

  setupServiceManager() {
    const { config, data, name, serviceManagerType } = this;
    const { on, off, clockwise, counterClockwise, swingToggle } = data || {};

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Fanv2, this.log);

    this.setDefaults();

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.Active,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: on,
        offData: off,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });

    if (config.showSwingMode) {
      this.serviceManager.addToggleCharacteristic({
        name: 'swingMode',
        type: Characteristic.SwingMode,
        getMethod: this.getCharacteristicValue,
        setMethod: this.setCharacteristicValue,
        bind: this,
        props: {
          onData: swingToggle,
          offData: swingToggle,
          setValuePromise: this.sendSetting.bind(this)
        }
      });
    }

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

module.exports = FanAccessory;
