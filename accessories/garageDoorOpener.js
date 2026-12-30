const delayForDuration = require('../helpers/delayForDuration');
const BroadlinkRMAccessory = require('./accessory');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { settle } = require('../helpers/guard');
const { hasCode, sameCode } = require('../helpers/codes');
const { noteMissing } = require('../helpers/sendTracking');

class GarageDoorOpenerAccessory extends BroadlinkRMAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    // After a restart: an open door still has to close by itself. Not with one button for both,
    // as that would open it if somebody closed it meanwhile.
    const { open, close } = this.data || {};
    if (this.state.doorCurrentState === Characteristic.CurrentDoorState.OPEN && !sameCode(open, close)) {this.waitToClose();}
  }

  correctReloadedState (state) {
    // Stopped while it was moving: the code was confirmed, so by now it is there
    if (state.doorMovingTo !== undefined) {state.doorCurrentState = state.doorMovingTo;}
    state.doorMovingTo = undefined;
    state.doorTargetState = state.doorCurrentState;
    state.lockTargetState = state.lockCurrentState;
  }

  // Nothing is opened or unlocked by itself after a restart
  propertiesToResend () {
    const { state } = this;
    return [
      ...(state.doorTargetState === Characteristic.TargetDoorState.CLOSED ? ['doorTargetState'] : []),
      ...(state.lockTargetState === Characteristic.LockTargetState.SECURED ? ['lockTargetState'] : [])
    ];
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
    const { state } = this;
    const target = state.doorTargetState;

    if (!hasCode(hexData)) {
      this.noCode(target === Characteristic.TargetDoorState.OPEN ? 'open' : 'close');
      return;
    }

    // Stop a code sequence that is still going out. What the door was already doing (moving,
    // waiting to close) carries on until the new code is confirmed.
    super.reset();

    // Send pre-determined hex data
    // Not confirmed: the door didn't react, so its current state stays as it is.
    if (!(await this.performSend(hexData))) {return;}

    this.move(target, previousValue);
  }

  /** Show it opening or closing, then open or closed. */
  move (target, previousValue) {
    const { log, name, state, serviceManager } = this;

    this.stopMoving();
    state.doorMovingTo = target;

    // If you open the garage door and then close it before it's fully open the accessory shall now
    // update to "Closing" instead of immediately showing as "Closed".
    
    // TODO: We could determine how much time has passed while opening and show closing for that amount of time. 
    if (previousValue !== target && state.doorCurrentState === target) {
      this.show('doorCurrentState', target === Characteristic.TargetDoorState.OPEN
        ? Characteristic.CurrentDoorState.CLOSED : Characteristic.CurrentDoorState.OPEN);
    }

    settle(log, `${name} setDoorTargetState`, catchDelayCancelError(() => (
      target === Characteristic.TargetDoorState.OPEN ? this.open() : this.close()
    )));
  }

  async open (hexData) {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { openCloseDuration } = config;
    let { openDuration } = config;

    // Defaults
    if (!openDuration) {openDuration = openCloseDuration || 8;}

    log(`${name} setDoorCurrentState: opening`);
    this.openingTimeoutPromise = delayForDuration(openDuration);
    await this.openingTimeoutPromise;

    log(`${name} setDoorCurrentState: opened`);
    state.doorMovingTo = undefined;
    this.show('doorCurrentState', Characteristic.CurrentDoorState.OPEN);

    this.waitToClose();
  }

  // An automatic close that didn't get through is tried again. Not with one button for both: if
  // only the reply was lost, that would open it.
  afterRevert (propertyName) {
    const { data, state } = this;
    if (propertyName !== 'doorTargetState' || state.doorCurrentState !== Characteristic.CurrentDoorState.OPEN) {return;}
    if (state.doorMovingTo !== undefined || this.autoCloseTimeoutPromise || sameCode(data.open, data.close)) {return;}
    this.waitToClose();
  }

  waitToClose () {
    const { config, data, log, name, serviceManager, state } = this;
    const { autoCloseDelay } = config;
    const { CLOSED, OPEN } = Characteristic.TargetDoorState;
    if (!autoCloseDelay) {return;}

    log(`${name} automatically closing in ${autoCloseDelay}s`);
    settle(log, `${name} automatic close`, this.automatic('autoCloseTimeoutPromise', autoCloseDelay, () => {
      // Sends the close code; the tile only shows "closed" if that worked
      if (hasCode(data && data.close)) {
        serviceManager.setCharacteristic(Characteristic.TargetDoorState, CLOSED);
        return;
      }

      // Without one it is a door that closes by itself
      state.doorTargetState = CLOSED;
      serviceManager.updateCharacteristic(Characteristic.TargetDoorState, CLOSED);
      this.move(CLOSED, OPEN);
    }));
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
    state.doorMovingTo = undefined;
    this.show('doorCurrentState', Characteristic.CurrentDoorState.CLOSED);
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
      this.show('lockCurrentState', Characteristic.LockCurrentState.UNSECURED);
    } else {
      log(`${name} setCurrentLockState: locked`)
      this.show('lockCurrentState', Characteristic.LockCurrentState.SECURED);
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
