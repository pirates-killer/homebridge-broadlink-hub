const { assert } = require('../helpers/compat');
const { randomUUID } = require('crypto');
const fs = require('fs');
const { findKey } = require('../helpers/compat');

const delayForDuration = require('../helpers/delayForDuration');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { getDevice } = require('../helpers/getDevice');
const BroadlinkRMAccessory = require('./accessory');
const { guard, settle } = require('../helpers/guard');
const { hasCode, sameCode } = require('../helpers/codes');
const { noteMissing, noteSend } = require('../helpers/sendTracking');
const { parseReadingFile, parseW1 } = require('../helpers/readings');

const nextTick = () => new Promise((resolve) => {setImmediate(resolve);});

class AirConAccessory extends BroadlinkRMAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    // Characteristic isn't defined until runtime so we set these the instance scope
    const HeatingCoolingStates = {
      off: Characteristic.TargetHeatingCoolingState.OFF,
      cool: Characteristic.TargetHeatingCoolingState.COOL,
      heat: Characteristic.TargetHeatingCoolingState.HEAT,
      auto: Characteristic.TargetHeatingCoolingState.AUTO
    };
    this.HeatingCoolingStates = HeatingCoolingStates;
    config.heatOnly = config.heatOnly || false;
    config.coolOnly = config.coolOnly || false;

    const HeatingCoolingConfigKeys = {};
    HeatingCoolingConfigKeys[Characteristic.TargetHeatingCoolingState.OFF] = 'off';
    HeatingCoolingConfigKeys[Characteristic.TargetHeatingCoolingState.COOL] = 'cool';
    HeatingCoolingConfigKeys[Characteristic.TargetHeatingCoolingState.HEAT] = 'heat';
    HeatingCoolingConfigKeys[Characteristic.TargetHeatingCoolingState.AUTO] = 'auto';
    this.HeatingCoolingConfigKeys = HeatingCoolingConfigKeys;
    
    // Fakegato setup
    if(config.noHistory !== true) {
      this.displayName = config.name;
      this.lastUpdatedAt = undefined;
      this.historyService = new HistoryService("room", this, { storage: 'fs', filename: 'RMPro_' + config.name.replace(' ','-') + '_persist.json'});
      this.historyService.log = this.log;  
    }

    this.temperatureCallbackQueue = {};
    this.monitorTemperature();

    // After a restart: an AC that is on still has to go off by itself
    if (this.state.targetHeatingCoolingState && config.enableAutoOff) {settle(this.log, `${this.name} automatic off`, this.checkAutoOff());}
  }

  /** One button for on and off: without knowing its state for sure, it must not be sent. */
  hasOneButton () {
    const { on, off } = this.data || {};
    return sameCode(on, off);
  }

  propertiesToResend () {
    return this.hasOneButton() ? [] : ['targetHeatingCoolingState'];
  }

  /** After a restart: off, or the mode with the temperature it had. */
  async sendAgain () {
    const { HeatingCoolingConfigKeys, data, log, logLevel, name, state } = this;
    if (!state.targetHeatingCoolingState) {return super.sendAgain();}

    const isLatest = this.startAction('mode');
    const modeCode = data[HeatingCoolingConfigKeys[state.targetHeatingCoolingState]];
    let ok = true;
    if (hasCode(modeCode)) {
      ok = await this.performSend(modeCode);
      await delayForDuration(0.25); // the AC needs time between two IR frames
      if (!isLatest()) {return;}
    }
    if (ok) {({ ok } = await this.sendTemperature(state.targetTemperature, { modeSent: hasCode(modeCode) }));}
    if (!ok && logLevel <= 4) {log(`\x1b[33m[WARNING]\x1b[0m ${name}: its state could not be sent again after the restart.`);}
  }

  correctReloadedState (state) {
    if (state.currentHeatingCoolingState === Characteristic.CurrentHeatingCoolingState.OFF)  {
      state.targetTemperature = state.currentTemperature;
    }

    state.targetHeatingCoolingState = state.currentHeatingCoolingState;
    // HomeKit has no "auto" as a current state (see showCurrentMode)
    if (state.currentHeatingCoolingState && state.confirmedMode === Characteristic.TargetHeatingCoolingState.AUTO) {
      state.targetHeatingCoolingState = state.confirmedMode;
    }

    if (state.userSpecifiedTargetTemperature) {state.targetTemperature = state.userSpecifiedTargetTemperature}
  }

  setDefaults () {
    const { config, state } = this;

    // Set config default values
    if (config.turnOnWhenOff === undefined) {config.turnOnWhenOff = config.sendOnWhenOff || false;} // Backwards compatible with `sendOnWhenOff`
    if (config.minimumAutoOnOffDuration === undefined) {config.minimumAutoOnOffDuration = config.autoMinimumDuration || 120;} // Backwards compatible with `autoMinimumDuration`
    config.minTemperature = config.minTemperature ?? -15;
    config.maxTemperature = config.maxTemperature || 50;
    config.tempStepSize = config.tempStepSize || 1;
    if(config.mqttURL) {
      //MQTT updates when published so frequent refreshes aren't required ( 10 minute default as a fallback )
      config.temperatureUpdateFrequency = config.temperatureUpdateFrequency || 600;
    } else {
      config.temperatureUpdateFrequency = config.temperatureUpdateFrequency || 10;
    }
    config.units = config.units ? config.units.toLowerCase() : 'c';
    config.temperatureAdjustment = config.temperatureAdjustment || 0;
    config.humidityAdjustment = config.humidityAdjustment || 0;
    config.autoSwitchName = config.autoSwitch || config.autoSwitchName;

    if (config.preventResendHex === undefined && config.allowResend === undefined) {
      config.preventResendHex = false;
    } else if (config.allowResend !== undefined) {
      config.preventResendHex = !config.allowResend;
    }

    if (config.replaceAutoMode && !['cool', 'heat'].includes(config.replaceAutoMode)) {
      this.log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${this.name}: \x1b[33mreplaceAutoMode\x1b[0m should be "cool" or "heat", not "${config.replaceAutoMode}". It is ignored.`);
      config.replaceAutoMode = undefined;
    }

    // When a temperature hex doesn't exist we try to use the hex set for these
    // default temperatures
    config.defaultCoolTemperature = config.defaultCoolTemperature || 16;
    config.defaultHeatTemperature = config.defaultHeatTemperature || 30;
    // ignore Humidity if set to not use it, or using Temperature source that doesn't support it
    if(config.noHumidity || config.w1DeviceID || config.w1Device || config.pseudoDeviceTemperature !== undefined){
      state.currentHumidity = null;
      config.noHumidity = true;
    } else {
      config.noHumidity = false;
    }

    // Used to determine when we should use the defaultHeatTemperature or the
    // defaultHeatTemperature
    config.heatTemperature = config.heatTemperature || 22;

    // Set state default values
    // state.targetTemperature = state.targetTemperature || config.minTemperature;
    state.currentHeatingCoolingState = state.currentHeatingCoolingState || Characteristic.CurrentHeatingCoolingState.OFF;
    state.targetHeatingCoolingState = state.targetHeatingCoolingState || Characteristic.TargetHeatingCoolingState.OFF;

    // Check required properties
    if (config.pseudoDeviceTemperature) {
      assert.isBelow(config.pseudoDeviceTemperature, config.maxTemperature + 1, `\x1b[31m[CONFIG ERROR] \x1b[33mpseudoDeviceTemperature\x1b[0m (${config.pseudoDeviceTemperature}) must be less than the maxTemperature (${config.maxTemperature})`)
      assert.isAbove(config.pseudoDeviceTemperature, config.minTemperature - 1, `\x1b[31m[CONFIG ERROR] \x1b[33mpseudoDeviceTemperature\x1b[0m (${config.pseudoDeviceTemperature}) must be more than the minTemperature (${config.minTemperature})`)
    }

    // minTemperature can't be more than 10 or HomeKit throws a fit - This limitation has been removed
    //assert.isBelow(config.minTemperature, 11, `\x1b[31m[CONFIG ERROR] \x1b[33mminTemperature\x1b[0m (${config.minTemperature}) must be <= 10`)

    // maxTemperature > minTemperature
    assert.isBelow(config.minTemperature, config.maxTemperature, `\x1b[31m[CONFIG ERROR] \x1b[33mmaxTemperature\x1b[0m (${config.minTemperature}) must be more than minTemperature (${config.minTemperature})`)
  }

  /** `keepAutoPause`: automatic heating/cooling stays paused for "minimumAutoOnOffDuration". */
  reset ({ keepAutoPause = false } = {}) {
    super.reset();

    this.state.isRunningAutomatically = false;

    if (!keepAutoPause && this.shouldIgnoreAutoOnOffPromise) {
      this.shouldIgnoreAutoOnOffPromise.cancel();
      this.shouldIgnoreAutoOnOffPromise = undefined;

      this.shouldIgnoreAutoOnOff = false;
    }

    if (this.turnOnWhenOffDelayPromise) {
      this.turnOnWhenOffDelayPromise.cancel();
      this.turnOnWhenOffDelayPromise = undefined;
    }

    if (this.autoOffTimeoutPromise) {
      this.autoOffTimeoutPromise.cancel();
      this.autoOffTimeoutPromise = null;
    }
  }

  updateServiceTargetHeatingCoolingState (value, wanted) {
    const { serviceManager } = this;

    delayForDuration(0.2).then(() => {
      this.wanted = wanted;
      serviceManager.setCharacteristic(Characteristic.TargetHeatingCoolingState, value);
    }).catch((err) => this.log(`\x1b[31m[ERROR]\x1b[0m ${this.name}: ${err.message}`));
  }

  /** What the AC is doing now, shown once its code is confirmed. */
  showCurrentMode (mode) {
    const { serviceManager, state } = this;
    const { AUTO, COOL } = Characteristic.TargetHeatingCoolingState;

    // HomeKit knows only off, heating and cooling here
    state.currentHeatingCoolingState = mode === AUTO ? COOL : mode;
    serviceManager.updateCharacteristic(Characteristic.CurrentHeatingCoolingState, state.currentHeatingCoolingState);
  }

  /** Was this mode the last one the AC confirmed, and is it still showing that? */
  isInMode (mode) {
    const { state } = this;

    if (state.confirmedMode === undefined) {return state.currentHeatingCoolingState === mode;}
    return state.confirmedMode === mode
      && (mode === Characteristic.TargetHeatingCoolingState.AUTO || state.currentHeatingCoolingState === mode);
  }

  // Allows this accessory to know about switch accessories that can determine whether
  // auto-on/off should be permitted.
  updateAccessories (accessories) {
    const { config, name, log, logLevel } = this;
    const { autoSwitchName } = config;

    if (!autoSwitchName) {return;}

    if (logLevel <=2) {log(`${name} Linking autoSwitch "${autoSwitchName}"`)}

    const autoSwitchAccessories = accessories.filter(accessory => accessory.name === autoSwitchName);

    if (autoSwitchAccessories.length === 0) {return log(`${name} No accessory could be found with the name "${autoSwitchName}". Please update the "autoSwitchName" value or add a matching switch accessory.`);}

    this.autoSwitchAccessory = autoSwitchAccessories[0];
  }

  isAutoSwitchOn () {
    return (!this.autoSwitchAccessory || (this.autoSwitchAccessory && this.autoSwitchAccessory.state && this.autoSwitchAccessory.state.switchState));
  }

  async setTargetTemperature (hexData, previousValue) {
    const { config, log, serviceManager, state } = this;
    const { minTemperature, maxTemperature } = config;
    const { targetTemperature } = state;

    if (targetTemperature < minTemperature) {return log(`The target temperature (${targetTemperature}) must be more than the minTemperature (${minTemperature})`);}
    if (targetTemperature > maxTemperature) {return log(`The target temperature (${targetTemperature}) must be less than the maxTemperature (${maxTemperature})`);}

    // A scene sends a mode and a temperature in one request, in either order: then the mode goes
    // out with this temperature instead of its default
    const wanted = this.wanted = { temperature: targetTemperature };
    await nextTick();
    if (this.changingTo || wanted.sentWithMode) {
      let confirmed;
      do {confirmed = await this.modeChange;} while (this.changingTo); // or the one that replaced it
      if (!confirmed) {
        noteSend(false);
        return;
      }
      if (wanted.sentWithMode) {state.userSpecifiedTargetTemperature = targetTemperature;}
      // Chosen after the mode went out: it still has to be sent, unless there is a newer one
      if (wanted.sentWithMode || state.targetTemperature !== targetTemperature) {return;}
    }
    if (this.wanted === wanted) {this.wanted = undefined;}

    // Already at this temperature
    if (config.preventResendHex && previousValue === targetTemperature && this.isInMode(state.targetHeatingCoolingState)) {return;}

    // Do the actual sending of the temperature
    const { ok } = await this.sendTemperature(targetTemperature);
    if (!ok) {return;}

    // Used within correctReloadedState() so that when re-launching the accessory it uses
    // this temperature rather than one automatically set.
    state.userSpecifiedTargetTemperature = targetTemperature;
    serviceManager.updateCharacteristic(Characteristic.TargetTemperature, state.targetTemperature);
  }

  async setTargetHeatingCoolingState (hexData) {
    const { config, state } = this;
    const target = state.targetHeatingCoolingState;

    // Some calls are made to this without a value for some unknown reason
    if (target === undefined) {return;}

    // Already changing to this mode
    if (this.changingTo === target) {return;}

    // Check to see if it's changed
    const alreadyInMode = this.changingTo === undefined && this.isInMode(target);
    if (alreadyInMode && config.preventResendHex) {return;}
    // Off again with one button for on and off would turn it on
    if (alreadyInMode && !target && this.hasOneButton() && this.resendSetting === undefined) {return;}

    const isLatest = this.startAction('mode');
    this.changingTo = target;

    const change = this.modeChange = catchDelayCancelError(() => (target === Characteristic.TargetHeatingCoolingState.OFF
      ? this.turnOff(isLatest)
      : this.changeMode({ hexData, target, alreadyInMode, isLatest })));

    try {
      return Boolean(await change);
    } finally {
      if (isLatest()) {
        this.changingTo = undefined;
        this.wanted = undefined;
      }
    }
  }

  // A code that isn't confirmed (or not in the config) leaves the current mode as it is; the
  // target mode then goes back by itself (see afterSend). Both resolve true if the AC got it.

  async turnOff (isLatest) {
    const { HeatingCoolingConfigKeys, HeatingCoolingStates, data, log, logLevel, name, state } = this;
    const currentMode = HeatingCoolingConfigKeys[state.currentHeatingCoolingState];
    const keepAutoPause = Boolean(this.isAutomatedOff);

    // Dry off mode when previously cooling
    const dryMode = currentMode === 'cool' && data.offDryMode !== undefined;
    if (dryMode && logLevel <=2) {log(`${name} Previous state ${currentMode}, setting off with dry mode`);}

    const hexData = dryMode ? data.offDryMode : data.off;
    if (!hasCode(hexData)) {
      log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} has no "off" code, so it can't be turned off.`);
      noteMissing();
      return;
    }

    if (!(await this.performSend(hexData))) {return;}

    state.confirmedMode = HeatingCoolingStates.off;
    this.showCurrentMode(HeatingCoolingStates.off);
    if (isLatest()) {this.reset({ keepAutoPause });}
    return true;
  }

  async changeMode ({ hexData, target, alreadyInMode, isLatest }) {
    const { HeatingCoolingConfigKeys, HeatingCoolingStates, config, data, log, logLevel, name, serviceManager, state } = this;
    const { defaultCoolTemperature, defaultHeatTemperature, replaceAutoMode } = config;
    const mode = HeatingCoolingConfigKeys[target];

    // The temperature may come right after the mode in the same request
    await nextTick();
    if (!isLatest()) {return;}

    // Perform the auto -> cool/heat conversion if `replaceAutoMode` is specified
    if (replaceAutoMode && mode === 'auto') {
      if (logLevel <=2) {log(`${name} setTargetHeatingCoolingState (converting from auto to ${replaceAutoMode})`);}
      this.updateServiceTargetHeatingCoolingState(HeatingCoolingStates[replaceAutoMode], this.wanted);
      if (this.wanted) {this.wanted.sentWithMode = true;}

      return true;
    }

    // If the air-conditioner is turned off then turn it on first
    const { sent, ok: turnedOn } = await this.checkTurnOnWhenOff();
    if (!turnedOn || !isLatest()) {return;}
    if (sent) {
      this.turnOnWhenOffDelayPromise = delayForDuration(.3);
      await this.turnOnWhenOffDelayPromise
      if (!isLatest()) {return;}
    }

    if (!alreadyInMode) {
      // Selecting a heating/cooling state allows a default temperature to be used for the given state.
      // A fresh accessory has no target temperature yet: use the configured default for auto as well.
      let temperature = state.targetTemperature ?? defaultCoolTemperature;
      if (mode === 'heat') {temperature = defaultHeatTemperature;}
      if (mode === 'cool') {temperature = defaultCoolTemperature;}

      // Send the mode hex, if the remote has one
      const modeCode = data[mode] || hexData;
      if (modeCode) {
        if (!(await this.performSend(modeCode))) {return;}
        if (logLevel <=1) {log(`${name} sentMode (${mode})`);}

        // The AC needs time between two IR frames
        if (isLatest()) {await delayForDuration(0.25);}

        // Another mode was chosen meanwhile: that one sends its own temperature
        if (!isLatest()) {
          if (this.changingTo !== undefined) {
            state.confirmedMode = target;
            this.showCurrentMode(target);
          }
          return;
        }
      }

      // In most remotes the temperature code is what sets the mode, so it always goes out
      const { ok, pseudoMode } = await this.sendWantedTemperature(temperature, { modeSent: hasCode(modeCode) });
      if (!ok) {return;}

      state.confirmedMode = target;
      if (!pseudoMode) {this.showCurrentMode(target);}
      if (!isLatest()) {return true;}
      serviceManager.updateCharacteristic(Characteristic.TargetTemperature, state.targetTemperature);
    } else if (this.wanted) {
      const { ok } = await this.sendWantedTemperature();
      if (!ok || !isLatest()) {return ok;}
    }

    serviceManager.updateCharacteristic(Characteristic.CurrentHeatingCoolingState,state.currentHeatingCoolingState);
    serviceManager.updateCharacteristic(Characteristic.TargetHeatingCoolingState,state.targetHeatingCoolingState);

    settle(log, `${name} automatic off`, this.checkAutoOff());
    return true;
  }

  /** Send the temperature that came with the mode, or this one. */
  sendWantedTemperature (temperature, options) {
    const { wanted } = this;
    if (!wanted) {return this.sendTemperature(temperature, options);}

    wanted.sentWithMode = true;
    return this.sendTemperature(wanted.temperature, options);
  }

  // An automatic "off" that didn't get through is tried again
  afterRevert (propertyName) {
    const { log, name, state } = this;
    if (propertyName === 'targetHeatingCoolingState' && state.targetHeatingCoolingState) {
      settle(log, `${name} automatic off`, this.checkAutoOff());
    }
  }

  async checkAutoOff () {
    await catchDelayCancelError(async () => {
      const {config, name, log, serviceManager} = this;
      const {enableAutoOff, enableAutoOn, offDuration} = config; // offDuration: accepted, has no effect
      const onDuration = config.onDuration || 60;

      if (enableAutoOn) {
        log(`${name} enableAutoOn is not supported.`);
      }
      if (enableAutoOff && parseInt(onDuration) > 0) {
        log(`${name} setTargetHeatingCoolingState: (automatically turn off in ${onDuration} seconds)`);
        // Same as "off" in the Home app: sends the code and shows the result
        await this.automatic('autoOffTimeoutPromise', onDuration, () => (
          serviceManager.setCharacteristic(Characteristic.TargetHeatingCoolingState, this.HeatingCoolingStates.off)
        ));
      }
    });
  }

  // Thermostat

  /**
   * Send the code for a temperature in the current target mode.
   * Resolves { ok, pseudoMode }; ok is false if there is no code or it wasn't confirmed.
   * `modeSent`: a separate mode code already did the main part, so a temperature code is optional.
   */
  async sendTemperature (temperature, { modeSent = false } = {}) {
    const { HeatingCoolingConfigKeys, HeatingCoolingStates, config, log, name, state, logLevel } = this;
    const { ignoreTemperatureWhenOff, sendTemperatureOnlyWhenOff } = config; // the second: accepted, has no effect
    const target = state.targetHeatingCoolingState;
    const temperatureBefore = state.targetTemperature;

    // Unless the user already chose another one while this was being sent
    const setTargetTemperature = (value) => {
      if (state.targetTemperature === temperatureBefore) {state.targetTemperature = value;}
    };

    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} Potential sendTemperature (${temperature})`);}

    // Ignore Temperature if off, staying off - and set to ignore. OR temperature not provided
    if ((!target && ignoreTemperatureWhenOff) || !temperature) {
      if (logLevel <=2) {log(`${name} Ignoring sendTemperature due to "ignoreTemperatureWhenOff": true or no temperature set.`);}
      return { ok: true };
    }

    // Temperature codes belong to a mode, so there is nothing to send while off
    if (!target) {
      if (logLevel <=2) {log(`${name} is off, no temperature code sent (${temperature})`);}
      setTargetTemperature(temperature);
      return { ok: true };
    }

    const { hexData, finalTemperature } = this.getTemperatureHexData(HeatingCoolingConfigKeys[target], temperature);
    if (!hasCode(hexData)) {
      if (modeSent) {setTargetTemperature(temperature);} else {noteMissing();}
      return { ok: modeSent };
    }

    //Set the temperature
    if (!(await this.performSend(hexData))) {return { ok: false };}
    if (logLevel <=2) {this.log(`${name} sentTemperature (${finalTemperature})`);}
    setTargetTemperature(finalTemperature);

    // Update the heating/cooling mode based on the pseudo-mode - if pressent.
    let pseudoMode = hexData['pseudo-mode'];
    if (pseudoMode && ![ 'heat', 'cool', 'auto' ].includes(pseudoMode)) {
      log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name}: \x1b[33mpseudo-mode\x1b[0m should be one of "heat", "cool" or "auto", not "${pseudoMode}"`);
      pseudoMode = undefined;
    }
    if (pseudoMode && state.targetHeatingCoolingState === target) {this.showCurrentMode(HeatingCoolingStates[pseudoMode]);}

    return { ok: true, pseudoMode };
  }

  /** The code for a mode and temperature. `hexData` is undefined if there is none, not even a default. */
  getTemperatureHexData (mode, temperature) {
    const { config, data, name, logLevel } = this;
    const { defaultHeatTemperature, defaultCoolTemperature, heatTemperature } = config;

    let hexData = data[`${mode}${temperature}`];

    if (hasCode(hexData)) {
      if (hexData['pseudo-mode'] && logLevel <=2) {this.log(`\x1b[36m[INFO] \x1b[0m${name} Configuration found for ${mode}${temperature} with pseudo-mode. Pseudo-mode will replace the configured mode.`);}
      return { finalTemperature: temperature, hexData };
    }

    // Mode based code not found, try mode-less
    if (logLevel <=3) {this.log(`${name} No ${mode} HEX code found for ${temperature}`);}
    hexData = data[`temperature${temperature}`];
    if (hasCode(hexData)) {return { finalTemperature: temperature, hexData };}

    // You may not want to set the hex data for every single mode...
    const defaultTemperature = (temperature >= heatTemperature) ? defaultHeatTemperature : defaultCoolTemperature;
    hexData = data[`temperature${defaultTemperature}`];
    if (hasCode(hexData)) {
      if (logLevel <=2) {this.log(`${name} Update to default temperature (${defaultTemperature})`);}
      return { finalTemperature: defaultTemperature, hexData };
    }

    this.log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} has no code for ${temperature} degrees in ${mode} mode. Add "${mode}${temperature}" or "temperature${temperature}", or the default "temperature${defaultTemperature}".`);
    return { finalTemperature: temperature };
  }

  /** Send "on" first if the AC is off and needs that. Resolves { sent, ok }. */
  async checkTurnOnWhenOff () {
    const { config, data, log, logLevel, name, state } = this;
    const { on } = data;

    if (state.currentHeatingCoolingState !== Characteristic.TargetHeatingCoolingState.OFF || !config.turnOnWhenOff) {
      return { sent: false, ok: true };
    }

    if (logLevel <=2) {log(`${name} sending "on" hex before sending temperature`);}

    if (!on) {
      if (logLevel <=4) {log(`\x1b[31m[CONFIG ERROR] \x1b[0m ${name} No On Hex configured, but turnOnWhenOff enabled`);}
      return { sent: true, ok: true };
    }

    return { sent: true, ok: await this.performSend(on) };
  }

  // Device Temperature Methods

  async monitorTemperature () {
    const { config, host, log, logLevel, name, state } = this;
    const { temperatureFilePath, pseudoDeviceTemperature, w1DeviceID, mqttURL } = config;

    if (pseudoDeviceTemperature !== undefined) {return;}

    //Force w1 and file devices to a minimum 1 minute refresh
    if (w1DeviceID || temperatureFilePath) {config.temperatureUpdateFrequency = Math.max(config.temperatureUpdateFrequency,60);}

    if (logLevel <=1) {log(`${name} monitorTemperature`);}

    if (!w1DeviceID && !temperatureFilePath && !mqttURL){
    //Update Device if applicable
      const device = getDevice({ host, log });

      // Try again in a second if we don't have a device yet
      if (!device) {
        await delayForDuration(1);

        this.monitorTemperature();

        return;
      }

      device.on('temperature', this.onTemperature.bind(this));
      device.checkTemperature();
    }

    this.updateTemperatureUI();
    if (!config.isUnitTest) {setInterval(guard(this.log, `${this.name} temperature update`, ()=>{this.getCurrentTemperature(this.updateTemperatureUI.bind(this))}), config.temperatureUpdateFrequency * 1000)}
  }

  onTemperature (temperature,humidity) {
    const { config, host, logLevel, log, name, state } = this;
    const { minTemperature, maxTemperature, temperatureAdjustment, humidityAdjustment, noHumidity, tempSourceUnits } = config;

    // onTemperature is getting called twice. No known cause currently.
    // This helps prevent the same temperature from being processed twice
    if (Object.keys(this.temperatureCallbackQueue).length === 0) {return;}

    // No reading (sensor, broker or file unavailable): keep the last one, and don't act on it
    if (!Number.isFinite(temperature)) {
      this.answerWithLastTemperature();
      return;
    }

    temperature += temperatureAdjustment;
    if (String(tempSourceUnits).toUpperCase() === 'F') {temperature = (temperature - 32) * 5/9;}
    state.currentTemperature = temperature;
    if(logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} onTemperature (${temperature})`);}

    if(humidity) {
      if(noHumidity){
        state.currentHumidity = null;
      }else{
        humidity += humidityAdjustment;
        state.currentHumidity = humidity;
        if(logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} onHumidity (` + humidity + `)`);}
      }
    }
    
    //Process Fakegato history
    //Ignore readings of exactly zero - the default no value value.
    if(config.noHistory !== true && this.state.currentTemperature != 0.00) {
      this.lastUpdatedAt = Date.now();
      if(logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} Logging data to history: temp: ${this.state.currentTemperature}, humidity: ${this.state.currentHumidity}`);}
      if(noHumidity){
        this.historyService.addEntry({ time: Math.round(new Date().valueOf() / 1000), temp: this.state.currentTemperature });
      }else{
        this.historyService.addEntry({ time: Math.round(new Date().valueOf() / 1000), temp: this.state.currentTemperature, humidity: this.state.currentHumidity });
      }
    }
    
    this.processQueuedTemperatureCallbacks(temperature);
    // Automatic heating and cooling only ever acts on a real reading
    settle(log, `${name} automatic heating/cooling`, this.checkTemperatureForAutoOnOff(temperature));
  }

  /** What HomeKit gets when there has never been a reading. */
  noTemperatureYet () {
    return { value: 0 };
  }

  answerWithLastTemperature () {
    const { state } = this;
    const { value, error = null } = Number.isFinite(state.currentTemperature) ? { value: state.currentTemperature } : this.noTemperatureYet();
    this.processQueuedTemperatureCallbacks(value, error);
  }

  addTemperatureCallbackToQueue (callback) {
    const { config, host, logLevel, log, name, state } = this;
    const { mqttURL, temperatureFilePath, w1DeviceID, noHumidity } = config;

    // Clear the previous callback
    if (Object.keys(this.temperatureCallbackQueue).length > 1) {
      if (state.currentTemperature) {
        if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} addTemperatureCallbackToQueue (clearing previous callback, using existing temperature)`);}
        this.processQueuedTemperatureCallbacks(state.currentTemperature);
      }
    }

    // Add a new callback
    const callbackIdentifier = randomUUID();
    this.temperatureCallbackQueue[callbackIdentifier] = callback;

    // Read temperature from file
    if (temperatureFilePath) {
      this.updateTemperatureFromFile();

      return;
    }

    // Read temperature from W1 Device
    if (w1DeviceID) {
      this.updateTemperatureFromW1();

      return;
    }

    // Read temperature from mqtt
    if (mqttURL) {
      const temperature = this.mqttValueForIdentifier('temperature');
      this.onTemperature(temperature, noHumidity ? null : this.mqttHumidity());

      return;
    }

    // Read temperature from Broadlink RM device
    // If the device is no longer available, use previous tempeature
    const device = getDevice({ host, log });

    if (!device || device.state === 'inactive') {
      if (device && device.state === 'inactive') {
        if (logLevel <=3) {log(`${name} addTemperatureCallbackToQueue (device no longer active, using existing temperature)`);}
      }

      this.answerWithLastTemperature();

      return;
    }

    // RMs that return no sensor reading (no sensor, timeout): release the queued HomeKit
    // callbacks with the last known value instead of leaving them hanging.
    settle(log, `${name} temperature read`, Promise.resolve(device.checkTemperature()).then((r) => {if (r === null) {this.answerWithLastTemperature();}}));
    if (logLevel <1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} addTemperatureCallbackToQueue (requested temperature from device, waiting)`);}
  }

  updateTemperatureFromFile () {
    const { config, logLevel, host, log, name, state } = this;
    const { temperatureFilePath, noHumidity, batteryAlerts } = config;

    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} updateTemperatureFromFile reading file: ${temperatureFilePath}`);}

    fs.readFile(temperatureFilePath, 'utf8', (err, data) => {
      if (err) {
        if (logLevel <=4) {log(`\x1b[31m[ERROR] \x1b[0m${name} updateTemperatureFromFile\n\n${err.message}`);}
      }

      const reading = parseReadingFile(data);
      const temperature = reading.plain ?? reading.temperature;
      const humidity = noHumidity ? null : reading.humidity;

      //Default battery level if none returned
      if (batteryAlerts && reading.battery !== undefined) {
        state.batteryLevel = reading.battery;
      } else if (!err || state.batteryLevel === undefined) {
        state.batteryLevel = 100;
      }

      if (temperature === undefined && logLevel <=3) {log(`\x1b[33m[WARNING]\x1b[0m ${name} updateTemperatureFromFile found no temperature in ${temperatureFilePath}, using the previous one`);}

      if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} updateTemperatureFromFile (parsed temperature: ${temperature} humidity: ${humidity} battery: ${state.batteryLevel} ${batteryAlerts})`);}

      this.onTemperature(temperature, humidity);
    });
  }

  updateTemperatureFromW1 () {
    const { config, logLevel, host, log, name, state } = this;
    const { w1DeviceID } = config;

    var W1PATH = "/sys/bus/w1/devices";
    var fName = W1PATH + "/" + w1DeviceID + "/w1_slave";

    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} updateTemperatureFromW1 reading file: ${fName}`);}

    fs.readFile(fName, 'utf8', (err, data) => {
      if (err) {
        log(`\x1b[31m[ERROR] \x1b[0m${name} updateTemperatureFromW1\n\n${err.message}`);
      }

      const temperature = parseW1(data);
      if (temperature === undefined && logLevel <=3) {log(`\x1b[33m[WARNING]\x1b[0m ${name} updateTemperatureFromW1 found no temperature in ${fName}, using the previous one`);}

      //Default battery level 
      state.batteryLevel = 100;

      if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} updateTemperatureFromW1 (parsed temperature: ${temperature})`);}
      this.onTemperature(temperature);
    });
  }

  processQueuedTemperatureCallbacks (temperature, error = null) {
    if (Object.keys(this.temperatureCallbackQueue).length === 0) {return;}

    Object.keys(this.temperatureCallbackQueue).forEach((callbackIdentifier) => {
      const callback = this.temperatureCallbackQueue[callbackIdentifier];

      callback(error, temperature);
      delete this.temperatureCallbackQueue[callbackIdentifier];
    })

    this.temperatureCallbackQueue = {};
  }

  updateTemperatureUI () {
    const { config, serviceManager } = this;
    const { noHumidity } = config;

    if (Number.isFinite(this.state.currentTemperature)) {serviceManager.updateCharacteristic(Characteristic.CurrentTemperature, this.state.currentTemperature);} // HAP needs a finite number
    if(!noHumidity){serviceManager.updateCharacteristic(Characteristic.CurrentRelativeHumidity, this.state.currentHumidity ?? 0);}
  }

  getCurrentTemperature (callback) {
    const { config, host, logLevel, log, name, state } = this;
    const { pseudoDeviceTemperature } = config;

    // Some devices don't include a thermometer and so we can use `pseudoDeviceTemperature` instead
    if (pseudoDeviceTemperature !== undefined) {
      if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} getCurrentTemperature (using pseudoDeviceTemperature ${pseudoDeviceTemperature} from config)`);}
      return callback(null, pseudoDeviceTemperature);
    }

    this.addTemperatureCallbackToQueue(callback);
  }

  getCurrentHumidity (callback) {
    const { config, host, logLevel, log, name, state } = this;
    const { pseudoDeviceTemperature } = config;

    return callback(null, state.currentHumidity ?? 0); // HAP needs a finite number
  }

  async checkTemperatureForAutoOnOff (temperature) {
    const { config, host, log, logLevel, name, serviceManager, state } = this;
    const { autoHeatTemperature, autoCoolTemperature, minimumAutoOnOffDuration } = config;

    if (this.shouldIgnoreAutoOnOff) {
      if (logLevel <=2) {log(`${name} checkTemperatureForAutoOn (ignore within ${minimumAutoOnOffDuration}s of previous auto-on/off due to "minimumAutoOnOffDuration")`);}

      return;
    }

    if (!autoHeatTemperature && !autoCoolTemperature) {return;}

    if (!this.isAutoSwitchOn()) {
      if (logLevel <=2) {log(`${name} checkTemperatureForAutoOnOff (autoSwitch is off)`);}
      return;
    }

    if (logLevel <=1) {log(`${name} checkTemperatureForAutoOnOff`);}

    if (autoHeatTemperature && temperature < autoHeatTemperature) {
      this.state.isRunningAutomatically = true;

      if (logLevel <=2) {log(`${name} checkTemperatureForAutoOnOff (${temperature} < ${autoHeatTemperature}: auto heat)`);}
      serviceManager.setCharacteristic(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.HEAT);
    } else if (autoCoolTemperature && temperature > autoCoolTemperature) {
      this.state.isRunningAutomatically = true;

      if (logLevel <=2) {log(`${name} checkTemperatureForAutoOnOff (${temperature} > ${autoCoolTemperature}: auto cool)`);}
      serviceManager.setCharacteristic(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.COOL);
    } else {
      if (logLevel <=1) {log(`${name} checkTemperatureForAutoOnOff (temperature is ok)`);}

      if (this.state.isRunningAutomatically) {
        this.isAutomatedOff = true;
        if (logLevel <=2) {log(`${name} checkTemperatureForAutoOnOff (auto off)`);}
        serviceManager.setCharacteristic(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.OFF);
        this.isAutomatedOff = false;
      } else {
        return;
      }
    }

    this.shouldIgnoreAutoOnOff = true;
    this.shouldIgnoreAutoOnOffPromise = delayForDuration(minimumAutoOnOffDuration);
    await catchDelayCancelError(async () => {
      await this.shouldIgnoreAutoOnOffPromise; // cancelled when the user turns the AC off (reset)

      this.shouldIgnoreAutoOnOff = false;
    });
  }

  getTemperatureDisplayUnits (callback) {
    const { config } = this;
    const temperatureDisplayUnits = (config.units.toLowerCase() === 'f') ? Characteristic.TemperatureDisplayUnits.FAHRENHEIT : Characteristic.TemperatureDisplayUnits.CELSIUS;

    callback(null, temperatureDisplayUnits);
  }

  // MQTT
  onMQTTMessage (identifier, message) {
    const { state, logLevel, log, name } = this;

    if (identifier !== 'unknown' && identifier !== 'temperature' && identifier !== 'humidity' && identifier !== 'battery' && identifier !== 'combined') {
      log(`\x1b[31m[ERROR] \x1b[0m${name} onMQTTMessage (mqtt message received with unexpected identifier: ${identifier}, ${message.toString()})`);

      return;
    }

    super.onMQTTMessage(identifier, message);

    let temperatureValue, humidityValue, batteryValue;
    let objectFound = false;
    let value = this.mqttValuesTemp[identifier];
    if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} onMQTTMessage (raw value: ${value})`);}
    try {
      //Attempt to parse JSON - if result is JSON
      const temperatureJSON = JSON.parse(value);

      if (typeof temperatureJSON === 'object') {
        objectFound = true;
        let values = [];
        if (identifier !== 'temperature' && identifier !== 'battery'){
          //Try to locate other Humidity fields
          if (values.length === 0) {values = findKey(temperatureJSON, 'Hum');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'hum');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'Humidity');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'humidity');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'RelativeHumidity');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'relativehumidity');}
          if(values.length > 0) {
            humidityValue = values;
            values = [];
          }
        }
        if (identifier !== 'temperature' && identifier !== 'humidity'){
          //Try to locate other Battery fields
          if (values.length === 0) {values = findKey(temperatureJSON, 'Batt');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'batt');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'Battery');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'battery');}
          if(values.length > 0) {
            batteryValue = values;
            values = [];
          }
        }
        if(identifier !== 'battery' && identifier !== 'humidity'){
          //Try to locate other Temperature fields
          if (values.length === 0) {values = findKey(temperatureJSON, 'temp');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'Temp');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'temperature');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'Temperature');}
          if (values.length === 0) {values = findKey(temperatureJSON, 'local_temperature');}
          if(values.length > 0) {
            temperatureValue = values;
          }
        }
             
        if (values.length > 0) {
          value = values[0];
        } else {
          value = undefined;
        }
      }
    } catch (err) {} //Result couldn't be parsed as JSON

    if(objectFound) {
      if(temperatureValue !== undefined && temperatureValue.length > 0) {
        this.mqttValues.temperature = parseFloat(temperatureValue[0]);
      }
      if(batteryValue !== undefined && batteryValue.length > 0) {
        state.batteryLevel = parseFloat(batteryValue[0]);
        this.mqttValues.battery = parseFloat(batteryValue[0]);
      }
      if(humidityValue !== undefined && humidityValue.length > 0) {
        this.mqttValues.humidity = parseFloat(humidityValue[0]);
      }
    }else{
      if (value === undefined || (typeof value === 'string' && value.trim().length === 0)) {
        log(`\x1b[31m[ERROR] \x1b[0m${name} onMQTTMessage (mqtt value not found)`);
        return;
      }

      if (logLevel <=1) {log(`\x1b[34m[DEBUG]\x1b[0m ${name} onMQTTMessage (parsed value: ${value})`);}
      value = parseFloat(value);

      if (identifier == 'battery'){
        state.batteryLevel = value;
        return;
      } 
      this.mqttValues[identifier] = value;
    }

    // Show it and act on it now, as if HomeKit had just asked
    this.temperatureCallbackQueue[randomUUID()] = () => {};
    this.onTemperature(this.mqttValues.temperature ?? this.mqttValues.unknown, this.config.noHumidity ? null : this.mqttHumidity());
    this.updateTemperatureUI();
  }

  /** Not with mqttValueForIdentifier: a topic without a name is the temperature. */
  mqttHumidity () {
    return this.mqttValues ? this.mqttValues.humidity : undefined;
  }

  // Service Manager Setup

  setupServiceManager () {
    const { config, name, serviceManagerType } = this;

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.Thermostat, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'currentHeatingCoolingState',
      type: Characteristic.CurrentHeatingCoolingState,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {

      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'targetTemperature',
      type: Characteristic.TargetTemperature,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        setValuePromise: this.setTargetTemperature.bind(this),
        ignorePreviousValue: true
      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'targetHeatingCoolingState',
      type: Characteristic.TargetHeatingCoolingState,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        setValuePromise: this.setTargetHeatingCoolingState.bind(this),
        ignorePreviousValue: true
      }
    });

    if (config.heatOnly) {
      this.serviceManager
        .getCharacteristic(Characteristic.TargetHeatingCoolingState)
        .setProps({
          minValue: 0,
          maxValue: 1,
          validValues: [0,1]
        });
    }
    if (config.coolOnly) {
      this.serviceManager
        .getCharacteristic(Characteristic.TargetHeatingCoolingState)
        .setProps({
          minValue: 0,
          maxValue: 2,
          validValues: [0,2]
        });
    }

    this.serviceManager.addGetCharacteristic({
      name: 'currentTemperature',
      type: Characteristic.CurrentTemperature,
      method: this.getCurrentTemperature,
      bind: this
    });

    if (!config.noHumidity){
      this.serviceManager.addGetCharacteristic({
        name: 'currentHumidity',
        type: Characteristic.CurrentRelativeHumidity,
        method: this.getCurrentHumidity,
        bind: this
      })
    }

    this.serviceManager.addGetCharacteristic({
      name: 'temperatureDisplayUnits',
      type: Characteristic.TemperatureDisplayUnits,
      method: this.getTemperatureDisplayUnits,
      bind: this
    })

    this.serviceManager
      .getCharacteristic(Characteristic.TargetTemperature)
      .setProps({
        minValue: config.minTemperature,
        maxValue: config.maxTemperature,
        minStep: config.tempStepSize
      });

    this.serviceManager
      .getCharacteristic(Characteristic.CurrentTemperature)
      .setProps({
        minStep: 0.1
      });
  }
}

module.exports = AirConAccessory
