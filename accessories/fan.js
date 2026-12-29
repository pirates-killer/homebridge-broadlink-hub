const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const BroadlinkRMAccessory = require('./accessory');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const delayForDuration = require('../helpers/delayForDuration');
const ping = require('../helpers/ping');
const arp = require('../helpers/arp')

class FanAccessory extends BroadlinkRMAccessory {
  constructor(log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    if (!config.isUnitTest) {this.checkPing(ping);}
  }

  setDefaults() {
    const { config, state } = this;
    config.pingFrequency = config.pingFrequency || 1;
    config.pingGrace = config.pingGrace || 10;

    config.offDuration = config.offDuration || 60;
    config.onDuration = config.onDuration || 60;

    // Defaults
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

    if (config.alwaysResetToDefaults) {
      state.fanSpeed = (config.defaultFanSpeed !== undefined) ? config.defaultFanSpeed : 100;

      if (config.defaultSpeedStep && config.stepSize) {
        state.fanSpeed = config.defaultSpeedStep * config.stepSize;
      }
    }
  }

  reset() {
    super.reset();

    this.stateChangeInProgress = true;

    // Clear Timeouts
    if (this.delayTimeoutPromise) {
      this.delayTimeoutPromise.cancel();
      this.delayTimeoutPromise = null;
    }

    if (this.autoOffTimeoutPromise) {
      this.autoOffTimeoutPromise.cancel();
      this.autoOffTimeoutPromise = null;
    }

    if (this.autoOnTimeoutPromise) {
      this.autoOnTimeoutPromise.cancel();
      this.autoOnTimeoutPromise = null;
    }

    if (this.pingGraceTimeout) {
      this.pingGraceTimeout.cancel();
      this.pingGraceTimeout = null;
    }

    if (this.serviceManager.getCharacteristic(Characteristic.Active) === undefined) {
      this.serviceManager.setCharacteristic(Characteristic.Active, false);
    }
  }

  checkAutoOnOff() {
    this.reset();
    this.checkPingGrace();
    this.checkAutoOn();
    this.checkAutoOff();
  }

  checkPing(ping) {
    const { config } = this;
    const { pingIPAddress, pingFrequency, pingUseArp } = config;

    if (!pingIPAddress) {return;}

    // Setup Ping/Arp-based State
    if(!pingUseArp) {ping(pingIPAddress, pingFrequency, this.pingCallback.bind(this))}
    else {arp(pingIPAddress, pingFrequency, this.pingCallback.bind(this))}
  }

  pingCallback(active) {
    const { config, state, serviceManager } = this;

    if (this.stateChangeInProgress){
      return;
    }

    if (config.pingIPAddressStateOnly) {
      state.switchState = active ? true : false;
      serviceManager.updateCharacteristic(Characteristic.Active,state.switchState);

      return;
    }

    const value = active ? true : false;
    serviceManager.setCharacteristic(Characteristic.Active, value);
  }

  async checkPingGrace () {
    await catchDelayCancelError(async () => {
      const { config, log, name, state, serviceManager } = this;

      const { pingGrace } = config;

      if (pingGrace) {

        this.pingGraceTimeoutPromise = delayForDuration(pingGrace);
        await this.pingGraceTimeoutPromise;

        this.stateChangeInProgress = false;
      }
    });
  }

  async checkAutoOff() {
    await catchDelayCancelError(async () => {
      const { config, log, logLevel, name, state, serviceManager } = this;
      const { disableAutomaticOff, enableAutoOff, onDuration } = config;

      if (state.switchState && enableAutoOff) {
        if (logLevel <= 2) {log(`${name} setSwitchState: (automatically turn off in ${onDuration} seconds)`);}

        this.autoOffTimeoutPromise = delayForDuration(onDuration);
        await this.autoOffTimeoutPromise;

        serviceManager.setCharacteristic(Characteristic.Active, false);
      }
    });
  }

  async checkAutoOn() {
    await catchDelayCancelError(async () => {
      const { config, log, logLevel, name, state, serviceManager } = this;
      const { disableAutomaticOn, enableAutoOn, offDuration } = config;

      if (!state.switchState && enableAutoOn) {
        if (logLevel <= 2) {log(`${name} setSwitchState: (automatically turn on in ${offDuration} seconds)`);}

        this.autoOnTimeoutPromise = delayForDuration(offDuration);
        await this.autoOnTimeoutPromise;

        serviceManager.setCharacteristic(Characteristic.Active, true);
      }
    });
  }

  async setSwitchState(hexData, previousValue) {
    const { config, state, serviceManager } = this;

    // Turned off while a speed was waiting for the slider to settle: don't send it afterwards
    if (!state.switchState) {this.cancelPendingSpeed();}
    if (!state.switchState) {
      this.lastFanSpeed = undefined;
      this.turnedOnAt = undefined;
    }

    if (config.defaultSpeedStep && config.stepSize) {
      this.lastFanSpeed = config.defaultSpeedStep * config.stepSize;
    }

    // Reset the fan speed back to the default speed when turned off
    if (!state.switchState && config.alwaysResetToDefaults) {
      this.setDefaults();
      serviceManager.setCharacteristic(Characteristic.RotationSpeed, state.fanSpeed);
    }

    this.reset();

    // Turning the fan on in the Home app sends a speed too, so "on" and the speed would be two
    // codes for one tap. Send only the speed if that is enough to start the fan (onWithSpeed).
    if (state.switchState && this.speedTurnsOn(hexData)) {
      // The speed may come right after "on" in the same request
      if (!this.speedSettleTimer) {await new Promise((resolve) => {setImmediate(resolve);});}
      if (!state.switchState) {return;} // turned off again meanwhile

      if (this.speedSettleTimer) {
        this.lastFanSpeed = undefined; // the waiting speed must go out, it now also turns the fan on
        this.turnsOnWithSpeed = { previousValue };
        return;
      }
      this.turnedOnAt = Date.now();
    }

    if (hexData && !(await this.performSend(hexData))) {
      this.turnedOnAt = undefined; // not on: a speed with the same code must still go out
      return false;
    }

    return true;
  }

  // See switch.js
  afterRevert(propertyName) {
    if (propertyName === 'switchState') {this.checkAutoOnOff();}
  }

  /**
   * Can a speed code replace this "on" code? "auto": yes if "on" is itself one of the fanSpeedNN
   * codes, as that button then starts the fan. "speed" / "both": the user decided.
   */
  speedTurnsOn(hexData) {
    const { config, data } = this;
    if (!hexData || config.speedCycle || config.onWithSpeed === 'both') {return false;}

    const speedCodes = Object.keys(data || {}).filter((key) => /^fanSpeed\d+$/.test(key)).map((key) => data[key]);

    return config.onWithSpeed === 'speed' ? speedCodes.length > 0 : speedCodes.includes(hexData);
  }

  /** Was this very code just sent to turn the fan on, with this speed as part of the same tap? */
  justSentAsOn(hexData) {
    const { config, data, turnedOnAt } = this;
    this.turnedOnAt = undefined;

    return turnedOnAt !== undefined && hexData === data.on && Date.now() - turnedOnAt < (config.speedSettle + 1) * 1000;
  }

  cancelPendingSpeed() {
    this.turnsOnWithSpeed = undefined;
    if (this.speedSettleTimer) {
      clearTimeout(this.speedSettleTimer);
      this.speedSettleTimer = null;
    }
  }

  async setFanSpeed(hexData, previousValue) {
    const { config, state } = this;

    // While the slider moves: the speed before it started moving, and whether the fan was off
    const speedBefore = this.speedSettleTimer ? this.speedBefore : previousValue;
    const turnsOn = this.turnsOnWithSpeed;

    this.cancelPendingSpeed();

    if (!config.speedSettle) {
      await this.sendFanSpeed();
      return;
    }

    this.speedBefore = speedBefore;
    this.turnsOnWithSpeed = turnsOn;
    this.speedSettleTimer = setTimeout(() => {
      this.speedSettleTimer = null;
      this.sendSettledSpeed(state.fanSpeed, speedBefore)
        .catch((err) => this.log(`${this.name} setFanSpeed error: ${err.message}`));
    }, config.speedSettle * 1000);
  }

  /** HomeKit got its answer when the slider moved, so a failure is shown from here. */
  async sendSettledSpeed(fanSpeed, speedBefore) {
    const { state } = this;
    const turnsOn = this.turnsOnWithSpeed;
    this.turnsOnWithSpeed = undefined;

    if ((await this.sendFanSpeed()) !== false) {return;}

    const notConfirmed = { sent: 1, failed: 1 };
    this.afterSend({ propertyName: 'fanSpeed' }, fanSpeed, speedBefore, notConfirmed);
    // This speed was also what had to start the fan
    if (turnsOn && state.switchState) {this.afterSend({ propertyName: 'switchState' }, state.switchState, turnsOn.previousValue, notConfirmed);}
  }

  /** Resolves false if the BroadLink didn't confirm the speed code. */
  async sendFanSpeed() {
    let hexData;
    const { config, data, log, state, name, logLevel } = this;

    this.reset();

    // Create an array of speeds specified in the data config
    const foundSpeeds = Object.keys(data || {}).reduce((accu, key) => {
      const match = key.match(/fanSpeed(\d+)/);
      if (match && match[1]) {
        accu.push(match[1]);
      }
      return accu;
    }, []);

    if (config.speedCycle && config.speedSteps) {
      for (let i = 1; i <= config.speedSteps; i++) {
        foundSpeeds.push(config.stepSize * i);
      }
    }

    if (foundSpeeds.length === 0) {

      return log(`${name} setFanSpeed: No fan speed hex codes provided.`)
    }

    // Find speed closest to the one requested
    const closest = foundSpeeds.reduce((prev, curr) => Math.abs(curr - state.fanSpeed) < Math.abs(prev - state.fanSpeed) ? curr : prev);
    if (logLevel <= 2) {log(`${name} setFanSpeed: (closest: ${closest})`);}

    if (this.lastFanSpeed === closest) {
      return;
    }

    // Get the closest speed's hex data
    hexData = data[`fanSpeed${closest}`];

    if (config.speedCycle) {
      let fanSpeedHexData = data.fanSpeed;
      let fanSpeed = this.lastFanSpeed;
      hexData = [];

      if (typeof fanSpeedHexData === 'string') {
        fanSpeedHexData = {
          data: fanSpeedHexData
        }
      }

      if (fanSpeed > closest) {
        while (fanSpeed < config.speedSteps * config.stepSize) {
          hexData.push(fanSpeedHexData);
          fanSpeed += config.stepSize;
        }

        fanSpeed = 0;
      }

      if (fanSpeed < closest) {
        while (fanSpeed < closest) {
          hexData.push(fanSpeedHexData);
          fanSpeed += config.stepSize;
        }
      }
    }

    const previousSpeed = this.lastFanSpeed;
    this.lastFanSpeed = closest;

    if (!this.justSentAsOn(hexData) && !(await this.performSend(hexData))) {
      // The fan didn't change: the same speed must go out again on the next try
      if (this.lastFanSpeed === closest) {this.lastFanSpeed = previousSpeed;}
      return false;
    }

    this.checkAutoOnOff();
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
          setValuePromise: this.performSend.bind(this)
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
        setValuePromise: this.setFanSpeed.bind(this),
        minStep: config.stepSize,
        minValue: 0,
        maxValue: 100
      }
    });

    // Add HAP properties for improved accessory representation in Homekit
    this.serviceManager.getCharacteristic(Characteristic.RotationSpeed).setProps({
      minStep: config.stepSize,
      minValue: 0,
      maxValue: 100
    });
    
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
          setValuePromise: this.performSend.bind(this)
        }
      });
    }
  }
}

module.exports = FanAccessory;
