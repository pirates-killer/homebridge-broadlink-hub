const delayForDuration = require('../helpers/delayForDuration');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const ping = require('../helpers/ping');
const arp = require('../helpers/arp');
const { settle } = require('../helpers/guard');
const { sameCode } = require('../helpers/codes');
const { untracked } = require('../helpers/sendTracking');
const BroadlinkRMAccessory = require('./accessory');

/**
 * Everything with an on/off state ("switchState"): switches, outlets, lights, fans, TVs, purifiers
 * and humidifiers. Automatic on and off, following a ping, and what happens after a restart.
 */
const nextTick = () => new Promise((resolve) => {setImmediate(resolve);});

class PoweredAccessory extends BroadlinkRMAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    // For keepInSync(): what the device last confirmed, and what still has to be sent
    this.actual = { on: Boolean(this.state.switchState) };
    this.want = {};

    this.resumeAutoOnOff();
    if (!config.isUnitTest) {this.checkPing();}
  }

  powerCharacteristic () {
    return Characteristic.On;
  }

  setDefaults () {
    super.setDefaults();

    const { config } = this;
    config.pingFrequency = config.pingFrequency || 1;
    config.pingGrace = config.pingGrace ?? 10;

    config.offDuration = config.offDuration || 60;
    config.onDuration = config.onDuration || 60;

    // Old names, the other way round
    if (config.disableAutomaticOn !== undefined) {config.enableAutoOn = !config.disableAutomaticOn;}
    if (config.disableAutomaticOff !== undefined) {config.enableAutoOff = !config.disableAutomaticOff;}
    config.enableAutoOn = config.enableAutoOn || false;
    config.enableAutoOff = config.enableAutoOff || false;
  }

  // "On" for something that is on is often part of another change (a brightness, a speed)
  resendsByDefault () {
    return false;
  }

  /** One button for on and off: without knowing its state for sure, it must not be sent. */
  hasOneButton () {
    const { onData, offData } = this.serviceManager.props.switchState;
    return sameCode(onData, offData);
  }

  propertiesToResend () {
    if (this.hasOneButton()) {
      if (this.logLevel <= 3) {this.log(`${this.name}: its state is not sent again after a restart, as one code turns it both on and off.`);}
      return [];
    }

    return this.state.switchState ? ['switchState', ...this.settingsToResend()] : ['switchState'];
  }

  /** What goes out after "on". Not while off: a speed or brightness code can turn a device on. */
  settingsToResend () {
    return [];
  }

  /**
   * For devices with more than on and off (lights, fans). HomeKit sends "on", a brightness and a
   * colour as separate writes, in any order, and the next tap may come while a code is going out.
   * So a tap only says what is wanted; this sends the difference with what the device confirmed,
   * one code at a time, until there is none. nextStep() picks the next code, by what is wanted then.
   */
  keepInSync () {
    if (!this.syncing) {
      this.syncing = untracked(async () => {
        try {
          await nextTick(); // the other writes of the same request
          for (let step = this.nextStep(); step; step = this.nextStep()) {await step();}
        } finally {
          this.syncing = undefined;
        }
        this.checkAutoOnOff();
      });
    }

    return this.syncing;
  }

  /** Does "on" or "off" still have to go out? One button for both only if that changes something. */
  needsPower (on) {
    const { actual, want } = this;
    if (on === actual.on && this.hasOneButton() && !this.resendSetting) {want.power = false;}

    return want.power || on !== actual.on;
  }

  /** A code wasn't confirmed: show what the device is still doing, unless something else is wanted by now. */
  goBack (propertyName, value, actualValue) {
    if (this.state[propertyName] !== value) {return;}
    this.afterSend({ propertyName }, value, actualValue, { sent: 1, failed: 1 });
  }

  /** Stop what is being sent, and the timers. */
  reset () {
    super.reset();
    this.resetTimers();
  }

  resetTimers () {
    this.stateChangeInProgress = true;

    for (const timer of ['autoOffTimeoutPromise', 'autoOnTimeoutPromise', 'pingGraceTimeoutPromise']) {
      if (this[timer]) {this[timer].cancel();}
      this[timer] = null;
    }
  }

  checkAutoOnOff () {
    this.resetTimers();
    this.checkPingGrace();
    this.checkAutoOn();
    this.checkAutoOff();
  }

  /** After a restart: a device that is on still has to go off by itself, and the other way round. */
  resumeAutoOnOff () {
    const { config, state } = this;
    if (state.switchState === undefined || !(state.switchState ? config.enableAutoOff : config.enableAutoOn)) {return;}

    if (this.hasOneButton()) {
      if (this.logLevel <= 3) {this.log(`\x1b[33m[WARNING]\x1b[0m ${this.name}: not turned ${state.switchState ? 'off' : 'on'} automatically after the restart, as one code turns it both on and off.`);}
      return;
    }

    settle(this.log, `${this.name} automatic on/off`, Promise.all([this.checkAutoOn(), this.checkAutoOff()]));
  }

  // The on or off code failed and the tile shows what it was: (re)start the timers for that state,
  // so an automatic "off" that didn't get through is tried again. Not with one button for on and
  // off: if only the reply was lost, that would turn it on again.
  afterRevert (propertyName) {
    if (propertyName === 'switchState' && !this.hasOneButton()) {this.checkAutoOnOff();}
  }

  async checkAutoOff () {
    const { config, log, logLevel, name, state, serviceManager } = this;
    const { enableAutoOff, onDuration } = config;
    if (!state.switchState || !enableAutoOff) {return;}

    if (logLevel <= 2) {log(`${name} setSwitchState: (automatically turn off in ${onDuration} seconds)`);}
    await this.automatic('autoOffTimeoutPromise', onDuration, () => serviceManager.setCharacteristic(this.powerCharacteristic(), false));
  }

  async checkAutoOn () {
    const { config, log, logLevel, name, state, serviceManager } = this;
    const { enableAutoOn, offDuration } = config;
    if (state.switchState || !enableAutoOn) {return;}

    if (logLevel <= 2) {log(`${name} setSwitchState: (automatically turn on in ${offDuration} seconds)`);}
    await this.automatic('autoOnTimeoutPromise', offDuration, () => serviceManager.setCharacteristic(this.powerCharacteristic(), true));
  }

  // State from ping (pingIPAddress)

  checkPing (check = this.config.pingUseArp ? arp : ping) {
    const { pingIPAddress, pingFrequency } = this.config;
    if (!pingIPAddress) {return;}

    return check(pingIPAddress, pingFrequency, this.pingCallback.bind(this));
  }

  /** After a tap the device needs time to start or stop: ignore the ping until then. */
  async checkPingGrace () {
    await catchDelayCancelError(async () => {
      const { pingGrace } = this.config;

      if (pingGrace) {
        this.pingGraceTimeoutPromise = delayForDuration(pingGrace);
        await this.pingGraceTimeoutPromise;
      }

      this.stateChangeInProgress = false;
    });
  }

  pingCallback (active) {
    const { config, log, logLevel, name, state, serviceManager } = this;

    if (this.stateChangeInProgress) {return;}

    active = Boolean(active);
    if (state.switchState === undefined && !active) {state.switchState = false;} // never used, and off
    if (Boolean(state.switchState) === active) {return;} // codes only go out for a change
    if (logLevel <= 2) {log(`\x1b[35m[INFO]\x1b[0m ${name} ping detected state change, now ${active}`);}

    if (config.pingIPAddressStateOnly) {
      state.switchState = active;
      this.actual.on = active;
      serviceManager.updateCharacteristic(this.powerCharacteristic(), active);
      return;
    }

    serviceManager.setCharacteristic(this.powerCharacteristic(), active);
  }
}

module.exports = PoweredAccessory;
