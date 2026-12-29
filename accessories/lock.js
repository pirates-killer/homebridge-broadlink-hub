const delayForDuration = require('../helpers/delayForDuration');
const BroadlinkRMAccessory = require('./accessory');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError')
const { settle } = require('../helpers/guard');
const { hasCode } = require('../helpers/codes');
const { noteMissing } = require('../helpers/sendTracking');

class LockAccessory extends BroadlinkRMAccessory {

  correctReloadedState (state) {
    state.lockTargetState = state.lockCurrentState;
  }

  setDefaults () {
    const { config } = this;

    config.lockDuration = config.lockDuration || config.lockUnlockDuration || 1;
    config.unlockDuration = config.unlockDuration || config.lockUnlockDuration || 1;
  }

  reset () {
    super.reset();
    this.stopMoving();
  }

  stopMoving () {
    // Clear existing timeouts
    if (this.lockingTimeoutPromise) {
      this.lockingTimeoutPromise.cancel();
      this.lockingTimeoutPromise = null;
    }

    if (this.unlockingTimeoutPromise) {
      this.unlockingTimeoutPromise.cancel();
      this.unlockingTimeoutPromise = null;
    }

    if (this.autoLockTimeoutPromise) {
      this.autoLockTimeoutPromise.cancel();
      this.autoLockTimeoutPromise = null
    }
  }

  async setLockTargetState (hexData) {
    const { log, name, state } = this;
    const target = state.lockTargetState;

    // Nothing to send, so nothing happens. Only a lock that locks by itself ("autoLockDelay" without
    // a lock code) changes without a code.
    if (!hasCode(hexData) && !this.locksItself) {
      log(`\x1b[31m[CONFIG ERROR]\x1b[0m ${name} has no "${target === Characteristic.LockTargetState.SECURED ? 'lock' : 'unlock'}" code.`);
      noteMissing();
      return;
    }

    // Stop a code sequence that is still going out. What the lock was already doing (locking,
    // waiting to lock again) carries on until the new code is confirmed.
    super.reset();

    // Send pre-determined hex data
    // Not confirmed: the lock didn't move, so its current state stays as it is.
    if (!(await this.performSend(hexData))) {return;}

    this.stopMoving();

    settle(log, `${name} setLockTargetState`, catchDelayCancelError(() => (
      target === Characteristic.LockTargetState.SECURED ? this.lock() : this.unlock()
    )));
  }

  async lock () {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { lockDuration } = config;

    log(`${name} setLockCurrentState: locking for ${lockDuration}s`);

    this.lockingTimeoutPromise = delayForDuration(lockDuration);
    await this.lockingTimeoutPromise

    log(`${name} setLockCurrentState: locked`);
    serviceManager.setCharacteristic(Characteristic.LockCurrentState, Characteristic.LockCurrentState.SECURED);
  }

  async unlock (hexData) {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { autoLockDelay, unlockDuration } = config;

    log(`${name} setLockCurrentState: unlocking for ${unlockDuration}s`);
    this.unlockingTimeoutPromise = delayForDuration(unlockDuration);
    await this.unlockingTimeoutPromise;

    log(`${name} setLockCurrentState: unlocked`);
    serviceManager.setCharacteristic(Characteristic.LockCurrentState, Characteristic.LockCurrentState.UNSECURED);

    if (autoLockDelay) {
      log(`${name} automatically locking in ${autoLockDelay}s`);
      this.autoLockTimeoutPromise = delayForDuration(autoLockDelay);
      await this.autoLockTimeoutPromise;

      // Sends the lock code; the tile only shows "locked" if that worked
      this.locksItself = true;
      serviceManager.setCharacteristic(Characteristic.LockTargetState, Characteristic.LockTargetState.SECURED);
      this.locksItself = false;
    }
  }
  
  // Service Manager Setup

  setupServiceManager () {
    const { data, name, serviceManagerType } = this;
    const { lock, unlock } = data || {};

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.LockMechanism, this.log);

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

module.exports = LockAccessory;
