const delayForDuration = require('../helpers/delayForDuration');
const BroadlinkRMAccessory = require('./accessory');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { settle } = require('../helpers/guard');
const { hasCode } = require('../helpers/codes');
const { noteMissing } = require('../helpers/sendTracking');

class GarageDoorOpenerAccessory extends BroadlinkRMAccessory {

  correctReloadedState (state) {
    state.doorTargetState = state.doorCurrentState;
    state.lockTargetState = state.lockCurrentState;
  }

  reset () {
    super.reset();
    this.stopMoving();
  }

  stopMoving () {
    // Clear existing timeouts
    if (this.closingTimeoutPromise) {
      this.closingTimeoutPromise.cancel();
      this.closingTimeoutPromise = null;
    }

    if (this.openingTimeoutPromise) {
      this.openingTimeoutPromise.cancel();
      this.openingTimeoutPromise = null;
    }

    if (this.autoCloseTimeoutPromise) {
      this.autoCloseTimeoutPromise.cancel();
      this.autoCloseTimeoutPromise = null
    }
  }

  /** Nothing to send, so nothing happens: say so instead of showing it. */
  noCode (key) {
    this.log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${this.name} has no "${key}" code.`);
    noteMissing();
  }

  async setDoorTargetState (hexData, previousValue) {
    const { log, name, state, serviceManager } = this;
    const target = state.doorTargetState;

    // Only a door that closes by itself ("autoCloseDelay" without a close code) moves without a code
    if (!hasCode(hexData) && !this.closesItself) {
      this.noCode(target === Characteristic.TargetDoorState.OPEN ? 'open' : 'close');
      return;
    }

    // Stop a code sequence that is still going out. What the door was already doing (moving,
    // waiting to close) carries on until the new code is confirmed.
    super.reset();

    // Send pre-determined hex data
    // Not confirmed: the door didn't react, so its current state stays as it is.
    if (!(await this.performSend(hexData))) {return;}

    this.stopMoving();

    // If you open the garage door and then close it before it's fully open the accessory shall now
    // update to "Closing" instead of immediately showing as "Closed".
    
    // TODO: We could determine how much time has passed while opening and show closing for that amount of time. 
    if (previousValue !== target && state.doorCurrentState === target) {
      serviceManager.setCharacteristic(Characteristic.CurrentDoorState, target === Characteristic.TargetDoorState.OPEN
        ? Characteristic.CurrentDoorState.CLOSED : Characteristic.CurrentDoorState.OPEN);
    }

    settle(log, `${name} setDoorTargetState`, catchDelayCancelError(() => (
      target === Characteristic.TargetDoorState.OPEN ? this.open() : this.close()
    )));
  }

  async open (hexData) {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { autoCloseDelay, openCloseDuration } = config;
    let { openDuration } = config;

    // Defaults
    if (!openDuration) {openDuration = openCloseDuration || 8;}

    log(`${name} setDoorCurrentState: opening`);
    this.openingTimeoutPromise = delayForDuration(openDuration);
    await this.openingTimeoutPromise;

    log(`${name} setDoorCurrentState: opened`);
    serviceManager.setCharacteristic(Characteristic.CurrentDoorState, Characteristic.CurrentDoorState.OPEN);

    if (!autoCloseDelay) {return;}

    log(`${name} automatically closing in ${autoCloseDelay}s`);
    this.autoCloseTimeoutPromise = delayForDuration(autoCloseDelay);
    await this.autoCloseTimeoutPromise;

    // Sends the close code; the tile only shows "closed" if that worked
    this.closesItself = true;
    serviceManager.setCharacteristic(Characteristic.TargetDoorState, Characteristic.TargetDoorState.CLOSED);
    this.closesItself = false;
  }

  async close () {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { openCloseDuration } = config;
    let { closeDuration } = config;

    // Defaults
    if (!closeDuration) {closeDuration = openCloseDuration || 8;}

    log(`${name} setDoorCurrentState: closing`);

    this.closingTimeoutPromise = delayForDuration(closeDuration);
    await this.closingTimeoutPromise

    log(`${name} setDoorCurrentState: closed`);
    serviceManager.setCharacteristic(Characteristic.CurrentDoorState, Characteristic.CurrentDoorState.CLOSED);
  }

  async setLockTargetState (hexData) {
    const { log, name, state, serviceManager } = this;
    const target = state.lockTargetState;

    if (!hasCode(hexData)) {
      this.noCode(target ? 'lock' : 'unlock');
      return;
    }

    // Not confirmed: the lock's current state stays as it is
    if (!(await this.performSend(hexData))) {return;}

    if (!target) {
      log(`${name} setCurrentLockState: unlocked`)
      serviceManager.setCharacteristic(Characteristic.LockCurrentState, Characteristic.LockCurrentState.UNSECURED);
    } else {
      log(`${name} setCurrentLockState: locked`)
      serviceManager.setCharacteristic(Characteristic.LockCurrentState, Characteristic.LockCurrentState.SECURED);
    }
  }
  
  // Service Manager Setup

  setupServiceManager () {
    const { data, name, serviceManagerType } = this;
    const { close, open, lock, unlock } = data || {};

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.GarageDoorOpener, this.log);

    this.serviceManager.addToggleCharacteristic({
      name: 'doorCurrentState',
      type: Characteristic.CurrentDoorState,
      bind: this,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      props: {

      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'doorTargetState',
      type: Characteristic.TargetDoorState,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: close,
        offData: open,
        setValuePromise: this.setDoorTargetState.bind(this),
        confirm: true
      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'lockCurrentState',
      type: Characteristic.LockCurrentState,
      bind: this,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      props: {

      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'lockTargetState',
      type: Characteristic.LockTargetState,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: lock,
        offData: unlock,
        setValuePromise: this.setLockTargetState.bind(this),
        confirm: true
      }
    });
  }
}

module.exports = GarageDoorOpenerAccessory;
