const { randomUUID } = require('crypto');

const { HomebridgeAccessory } = require('../base');

const sendData = require('../helpers/sendData');
const delayForDuration = require('../helpers/delayForDuration');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { codesOf, hasCode } = require('../helpers/codes');
const { noteMissing } = require('../helpers/sendTracking');

class BroadlinkRMAccessory extends HomebridgeAccessory {

  constructor (log, config = {}, serviceManagerType) {
    if (!config.name) {config.name = "Unknown Accessory"}

    // Both names work; the old one used to overwrite the new one unconditionally.
    config.resendDataAfterReload = config.resendDataAfterReload ?? config.resendHexAfterReload;
    if (config.host) {
      //Clean up MAC address formatting
      config.host = config.host.toLowerCase();
      if (!config.host.includes(".") && !config.host.includes(":") && config.host.length === 12){
        config.host = config.host.match(/[\s\S]{1,2}/g).join(':');
      }
    }

    super(log, config, serviceManagerType);
    if (config.debug) {this.debug = true}

    this.manufacturer = 'Broadlink';
    this.model = 'RM Mini or Pro';
    this.serialNumber = randomUUID();

    //Set LogLevel
    switch(this.config.logLevel){
      case 'none':
        this.logLevel = 6;
        break;
      case 'critical':
        this.logLevel = 5;
        break;
      case 'error':
        this.logLevel = 4;
        break;
      case 'warning':
        this.logLevel = 3;
        break;
      case 'info':
        this.logLevel = 2;
        break;
      case 'debug':
        this.logLevel = 1;
        break;
      case 'trace':
        this.logLevel = 0;
        break;
      default:
        //default to 'info':
        if(this.config.logLevel !== undefined) {log(`\x1b[31m[CONFIG ERROR] \x1b[33mlogLevel\x1b[0m should be one of: trace, debug, info, warning, error, critical, or none.`);}
        this.logLevel = 2;
        break;
    }
    if(this.config.debug) {this.logLevel = Math.min(1, this.logLevel);}
    if(this.config.disableLogs) {this.logLevel = 6;}  
  }

  performSetValueAction ({ data }) {
    return this.performSend(data);
  }

  /** Send one code. Resolves true if the BroadLink confirmed it; never rejects. */
  async sendCode (hexData) {
    const { host, log, name, logLevel } = this;

    try {
      return await sendData({ host, hexData, log, name, logLevel });
    } catch (err) {
      log(`\x1b[31m[ERROR]\x1b[0m ${name}: sending failed: ${err.message}`);
      return false;
    }
  }

  /**
   * Mark the start of an action that a newer one can replace while it is still sending.
   * Returns a function that tells whether this one is still the latest of its kind.
   */
  startAction (kind) {
    this.latestAction = this.latestAction || {};
    const action = this.latestAction[kind] = {};
    return () => this.latestAction[kind] === action;
  }
  
  reset () {
    // Clear Multi-hex timeouts
    if (this.intervalTimeoutPromise) {
      this.intervalTimeoutPromise.cancel();
      this.intervalTimeoutPromise = null;
    }

    if (this.pauseTimeoutPromise) {
      this.pauseTimeoutPromise.cancel();
      this.pauseTimeoutPromise = null;
    }
  }

  /**
   * Send the code(s) of a config value, in any form (see helpers/codes.js). Resolves false if the
   * BroadLink didn't confirm one of them, so callers don't show a state the device never got.
   */
  async performSend (data) {
    //Error catch
    if (data === undefined || data === null) {return true}

    // Awaited so the action knows whether the BroadLink confirmed it (the device already
    // queues codes, so this doesn't slow anything down).
    if (typeof data === 'string') {return this.sendCode(data);}

    let ok = true;

    await catchDelayCancelError(async () => {
      // Itterate through each hex config in the array
      for (const step of codesOf(data)) {
        if (!(await this.performRepeatSend(step))) {ok = false;}

        if (step.pause) {
          this.pauseTimeoutPromise = delayForDuration(step.pause);
          await this.pauseTimeoutPromise;
        }
      }
    });

    return ok;
  }

  /** For a control that does nothing without a code: then it goes back to what it showed. */
  async sendRequired (data) {
    if (!hasCode(data)) {
      noteMissing();
      return false;
    }

    return this.performSend(data);
  }

  async performRepeatSend (step) {
    const { data } = step;
    let { interval, sendCount } = step;
    let ok = true;

    sendCount = sendCount || 1
    if (sendCount > 1) {interval = interval || 0.1;}

    // Itterate through each hex config in the array
    for (let index = 0; data && index < sendCount; index++) {
      if (!(await this.sendCode(data))) {ok = false;}

      if (interval && index < sendCount - 1) {
        this.intervalTimeoutPromise = delayForDuration(interval);
        await this.intervalTimeoutPromise;
      }
    }

    return ok;
  }
}

module.exports = BroadlinkRMAccessory;
