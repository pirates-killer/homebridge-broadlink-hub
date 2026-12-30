const delayForDuration = require('../helpers/delayForDuration');
const BroadlinkRMAccessory = require('./accessory');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError')
const { settle } = require('../helpers/guard');
const { hasCode, sameCode } = require('../helpers/codes');
const { noteMissing } = require('../helpers/sendTracking');

class LockAccessory extends BroadlinkRMAccessory {

  constructor (log, config = {}, serviceManagerType) {
    super(log, config, serviceManagerType);

    // After a restart: an unlocked lock still has to lock by itself. Not with one button for both,
    // as that would unlock it if somebody locked it meanwhile.
    const { lock, unlock } = this.data || {};
    if (this.state.lockCurrentState === Characteristic.LockCurrentState.UNSECURED && !sameCode(lock, unlock)) {this.waitToLock();}
  }

  correctReloadedState (state) {
    // Stopped while it was locking or unlocking: the code was confirmed, so by now it is done
    if (state.lockMovingTo !== undefined) {state.lockCurrentState = state.lockMovingTo;}
    state.lockMovingTo = undefined;
    state.lockTargetState = state.lockCurrentState;
  }

  setDefaults () {
    super.setDefaults();

    const { config } = this;

    config.lockDuration = config.lockDuration || config.lockUnlockDuration || 1;
    config.unlockDuration = config.unlockDuration || config.lockUnlockDuration || 1;
  }

  // Nothing is unlocked by itself after a restart
  propertiesToResend () {
    return this.state.lockTargetState === Characteristic.LockTargetState.SECURED ? ['lockTargetState'] : [];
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

    // Nothing to send, so nothing happens
    if (!hasCode(hexData)) {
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

    this.move(target);
  }

  /** Show it locking or unlocking, then locked or unlocked. */
  move (target) {
    const { log, name, state } = this;

    this.stopMoving();
    state.lockMovingTo = target;

    settle(log, `${name} setLockTargetState`, catchDelayCancelError(() => (
      target === Characteristic.LockTargetState.SECURED ? this.lock() : this.unlock()
    )));
  }

  // An automatic lock that didn't get through is tried again. Not with one button for both: if
  // only the reply was lost, that would unlock it.
  afterRevert (propertyName) {
    const { data, state } = this;
    if (propertyName !== 'lockTargetState' || state.lockCurrentState !== Characteristic.LockCurrentState.UNSECURED) {return;}
    if (state.lockMovingTo !== undefined || this.autoLockTimeoutPromise || sameCode(data.lock, data.unlock)) {return;}
    this.waitToLock();
  }

  waitToLock () {
    const { config, data, log, name, serviceManager, state } = this;
    const { autoLockDelay } = config;
    const { SECURED } = Characteristic.LockTargetState;
    if (!autoLockDelay) {return;}

    log(`${name} automatically locking in ${autoLockDelay}s`);
    settle(log, `${name} automatic lock`, this.automatic('autoLockTimeoutPromise', autoLockDelay, () => {
      // Sends the lock code; the tile only shows "locked" if that worked
      if (hasCode(data && data.lock)) {
        serviceManager.setCharacteristic(Characteristic.LockTargetState, SECURED);
        return;
      }

      // Without one it is a lock that locks by itself
      state.lockTargetState = SECURED;
      serviceManager.updateCharacteristic(Characteristic.LockTargetState, SECURED);
      this.move(SECURED);
    }));
  }

  async lock () {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { lockDuration } = config;

    log(`${name} setLockCurrentState: locking for ${lockDuration}s`);

    this.lockingTimeoutPromise = delayForDuration(lockDuration);
    await this.lockingTimeoutPromise

    log(`${name} setLockCurrentState: locked`);
    state.lockMovingTo = undefined;
    this.show('lockCurrentState', Characteristic.LockCurrentState.SECURED);
  }

  async unlock (hexData) {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { unlockDuration } = config;

    log(`${name} setLockCurrentState: unlocking for ${unlockDuration}s`);
    this.unlockingTimeoutPromise = delayForDuration(unlockDuration);
    await this.unlockingTimeoutPromise;

    log(`${name} setLockCurrentState: unlocked`);
    state.lockMovingTo = undefined;
    this.show('lockCurrentState', Characteristic.LockCurrentState.UNSECURED);

    this.waitToLock();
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
