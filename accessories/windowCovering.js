const { assert } = require('../helpers/compat');

const delayForDuration = require('../helpers/delayForDuration');
const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const catchDelayCancelError = require('../helpers/catchDelayCancelError');
const { settle } = require('../helpers/guard');
const BroadlinkRMAccessory = require('./accessory');

class WindowCoveringAccessory extends BroadlinkRMAccessory {

  correctReloadedState (state) {
    // Stopped while it was moving: nothing stopped the motor, so it ran on to the end
    if (state.positionState === Characteristic.PositionState.INCREASING) {state.currentPosition = 100;}
    if (state.positionState === Characteristic.PositionState.DECREASING) {state.currentPosition = 0;}
    state.positionState = Characteristic.PositionState.STOPPED;
    if (state.currentPosition !== undefined) {state.targetPosition = state.currentPosition;}
  }

  // A blind that is where it should be needs no code (and none is sent after a restart: it would
  // move by itself, and "stop" is a favourite position on some)
  resendsByDefault () {
    return false;
  }

  setDefaults () {
    super.setDefaults();

    const { config, state } = this;
    const { currentPosition, positionState } = state;
    const { initialDelay, totalDurationOpen, totalDurationClose } = config;

    // Check required propertoes
    assert.isNumber(totalDurationOpen, '`totalDurationOpen` is required and should be numeric.')
    assert.isNumber(totalDurationClose, '`totalDurationClose` is required and should be numeric.')

    // Set config default values
    if (!initialDelay) {config.initialDelay = 0.1;}

    // Set state default values
    if (currentPosition === undefined) {this.state.currentPosition = 0;}
    if (positionState === undefined) {this.state.positionState = Characteristic.PositionState.STOPPED;}
  }

  async reset () {
    super.reset();

    // Clear existing timeouts
    if (this.initialDelayPromise) {
      this.initialDelayPromise.cancel();
      this.initialDelayPromise = null;
    }
    
    if (this.updateCurrentPositionPromise) {
      this.updateCurrentPositionPromise.cancel();
      this.updateCurrentPositionPromise = null;
    }
    
    if (this.autoStopPromise) {
      this.autoStopPromise.cancel();
      this.autoStopPromise = null;
    }
  }

  // User requested a specific position or asked the window-covering to be open or closed
  async setTargetPosition (hexData, previousValue) {
    await catchDelayCancelError(async () => {
      const { config, host, logLevel, data, log, name, state, serviceManager } = this;
      const { initialDelay } = config;
      const { open, close, stop } = data;

      // Still moving to an earlier position? If the new code fails, it carries on to there.
      if (this.autoStopPromise && state.positionState !== Characteristic.PositionState.STOPPED) {this.interruptedMove = state.positionState;}
      const isLatest = this.startAction('position');

      this.reset();

      // `initialDelay` allows multiple `window-covering` accessories to be updated at the same time
      // without RF interference by adding an offset to each `window-covering` accessory
      this.initialDelayPromise = delayForDuration(initialDelay);
      await this.initialDelayPromise;

      const closeCompletely = await this.checkOpenOrCloseCompletely(isLatest);
      if (closeCompletely) {return;}

      if (logLevel <= 1) {log(`${name} setTargetPosition: (set new position)`)}

      // Determine if we're opening or closing
      const difference = state.targetPosition - state.currentPosition;

      let direction;

      if (difference > 0) {
        direction = Characteristic.PositionState.INCREASING
        hexData = open
      } else if (difference < 0) {
        direction = Characteristic.PositionState.DECREASING
        hexData = close
      } else {
        // Asked again ("allowResend") for where it should be: somebody may have moved it. In between
        // there is no code for that.
        direction = Characteristic.PositionState.STOPPED
        hexData = state.targetPosition === 100 ? open : state.targetPosition === 0 ? close : undefined
      }

      // Not confirmed: it didn't move. The position stays and the target goes back (afterRevert).
      if (!(await this.performSend(hexData))) {return;}

      // A newer target is on its way: if that one fails, this movement is the one to follow
      if (!isLatest()) {
        this.interruptedMove = direction;
        return;
      }

      // Follow the movement in the background
      this.interruptedMove = undefined;
      state.positionState = direction;
      if (direction === Characteristic.PositionState.STOPPED) {
        serviceManager.updateCharacteristic(Characteristic.PositionState, direction);
        return;
      }
      settle(log, `${name} setTargetPosition`, this.followMovement());
    });
  }

  /** The new code failed and the target is what it was before. */
  afterRevert (propertyName) {
    if (propertyName !== 'targetPosition') {return;}
    const { log, name, serviceManager, state } = this;
    const interruptedMove = this.interruptedMove;
    this.interruptedMove = undefined;

    if (interruptedMove !== undefined && state.targetPosition !== state.currentPosition) {
      state.positionState = interruptedMove;
      settle(log, `${name} setTargetPosition`, this.followMovement());
      return;
    }

    state.positionState = Characteristic.PositionState.STOPPED;
    serviceManager.updateCharacteristic(Characteristic.PositionState, state.positionState);
  }

  getUpToDatePosition (state) {  
    let currentValue = state.currentPosition || 0;
  
    if (state.positionState == Characteristic.PositionState.INCREASING) {currentValue++;}
    if (state.positionState == Characteristic.PositionState.DECREASING) {currentValue--;}
  
    if (currentValue < 0) {
      currentValue = 0
    } else if (currentValue > 100) {
      currentValue = 100
    }
  
    return currentValue;
  }

  /** Show the position while the motor runs, and stop it at the target. */
  async followMovement () {
    await catchDelayCancelError(async () => {
      const { config, name, log, state, logLevel, serviceManager } = this;
      const { totalDurationOpen, totalDurationClose } = config;

      this.show('positionState', state.positionState);

      let difference = state.targetPosition - state.currentPosition
      let positionStateDescription = null;
      let fullOpenCloseTime = null

      if (state.positionState == Characteristic.PositionState.INCREASING) {
        positionStateDescription = 'opening';
        fullOpenCloseTime = totalDurationOpen;
      } else if (state.positionState == Characteristic.PositionState.DECREASING) {
        positionStateDescription = 'closing';
        fullOpenCloseTime = totalDurationClose;
        difference = -1 * difference;
      } else {
        positionStateDescription = 'stopped';
        fullOpenCloseTime = 0;
      }
      
      const totalTime = Math.abs(difference / 100 * fullOpenCloseTime);

      if (logLevel <= 1) {log(`${name} setTargetPosition: position change ${state.currentPosition}% -> ${state.targetPosition}% (${positionStateDescription})`)}
      if (logLevel <= 1) {log(`${name} setTargetPosition: ${+totalTime.toFixed(2)}s ((${Math.abs(difference)} / 100) * ${fullOpenCloseTime}) until auto-stop`)}

      if (state.positionState != Characteristic.PositionState.STOPPED) {
        // immediately update position to reflect that there's already some change in the position (even though its fractional,
        // we have to add 1 whole %), we then skip incrementing the position within startUpdatingCurrentPositionAtIntervals
        // if this is a first iteration, this way at time 0 the position delta is already 1, and so is the position at time 1
        // and we do not overshoot the actual position.
                
        // NOTE: ideally send+position update should be an "atomic" operation and the position should change by some
        //       fractional value (e.g. 0.00001) but that requires significant changes to the code base.

        const currentValue = this.getUpToDatePosition(state)
        this.show('currentPosition', currentValue);
        
        this.startUpdatingCurrentPositionAtIntervals(true, name, log);
      } else {
        this.startUpdatingCurrentPositionAtIntervals(false, name, log);
      }

      this.autoStopPromise = delayForDuration(totalTime);
      await this.autoStopPromise;

      await this.stopWindowCovering();

      this.show('currentPosition', state.targetPosition);
    });
  }

  async stopWindowCovering () {
    const { config, data, host, log, name, state, logLevel, serviceManager } = this;
    const { sendStopAt0, sendStopAt100 } = config;
    const { stop } = data;
  
    if (logLevel <= 2) {log(`${name} setTargetPosition: (stop window covering)`)}

    // Reset the state and timers
    this.reset();

    const sendStop = state.targetPosition === 100 ? sendStopAt100 : state.targetPosition === 0 ? sendStopAt0 : true;
    if (sendStop && !(await this.performSend(stop)) && logLevel <= 4) {
      log(`\x1b[33m[WARNING]\x1b[0m ${name}: the stop code was not confirmed by the BroadLink, so it may have moved further than the Home app shows.`);
    }

    this.show('positionState', Characteristic.PositionState.STOPPED);
  }

  async checkOpenOrCloseCompletely (isLatest) {
    const { data, log, name, serviceManager, state } = this;
    const { openCompletely, closeCompletely } = data;

    const hexData = state.targetPosition === 0 ? closeCompletely : state.targetPosition === 100 ? openCompletely : undefined;
    if (!hexData) {return false;}

    // Only show the new position if the code got through
    const { targetPosition } = state;
    if (await this.performSend(hexData)) {
      this.interruptedMove = undefined;
      this.show('currentPosition', targetPosition);
      if (isLatest()) {settle(log, `${name} setTargetPosition`, this.stopWindowCovering());}
    }

    return true;
  }
  
  // Determine how long it should take to increase/decrease a single %
  determineOpenCloseDurationPerPercent ({ positionState, totalDurationOpen, totalDurationClose  }) {
    assert.isNumber(totalDurationOpen);
    assert.isNumber(totalDurationClose);
    assert.isAbove(totalDurationOpen, 0);
    assert.isAbove(totalDurationClose, 0);

    let fullOpenCloseTime = null
    if (positionState == Characteristic.PositionState.INCREASING) {
      fullOpenCloseTime = totalDurationOpen;
    } else if (positionState == Characteristic.PositionState.DECREASING) {
      fullOpenCloseTime = totalDurationClose;
    } else {
      fullOpenCloseTime = 0;
    }

    const durationPerPercentage = fullOpenCloseTime / 100;

    return durationPerPercentage;
  }

  async startUpdatingCurrentPositionAtIntervals (isFirst, name, log) {
    settle(log, `${name} position update`, catchDelayCancelError(async () => {
      const { log, logLevel, config, serviceManager, state } = this;
      const { totalDurationOpen, totalDurationClose } = config;
      
      const durationPerPercentage = this.determineOpenCloseDurationPerPercent({ positionState: state.positionState, totalDurationOpen, totalDurationClose });

      // Wait for a single % to increase/decrease
      this.updateCurrentPositionPromise = delayForDuration(durationPerPercentage)
      await this.updateCurrentPositionPromise

      // Set the new currentPosition
      let positionStateDescription = null;
      
      if (state.positionState == Characteristic.PositionState.INCREASING) {
        positionStateDescription = 'opening';
      } else if (state.positionState == Characteristic.PositionState.DECREASING) {
        positionStateDescription = 'closing';
      } else {
        positionStateDescription = 'stopped';
      }

      if (!isFirst) {               
        const currentValue = this.getUpToDatePosition(state)
        this.show('currentPosition', currentValue);

        if (logLevel <= 2) {log(`${name} setTargetPosition: updated position to ${currentValue} (${positionStateDescription})`)}
      }

      // Let's go again
      if (state.positionState != Characteristic.PositionState.STOPPED) {
        this.startUpdatingCurrentPositionAtIntervals(false, name, log);
      }
    }));
  }

  setupServiceManager () {
    const { data, log, name, serviceManagerType } = this;

    this.serviceManager = new ServiceManagerTypes[serviceManagerType](name, Service.WindowCovering, log);

    this.serviceManager.addToggleCharacteristic({
      name: 'currentPosition',
      type: Characteristic.CurrentPosition,
      bind: this,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      props: {

      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'positionState',
      type: Characteristic.PositionState,
      bind: this,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      props: {

      }
    });

    this.serviceManager.addToggleCharacteristic({
      name: 'targetPosition',
      type: Characteristic.TargetPosition,
      bind: this,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      props: {
        setValuePromise: this.setTargetPosition.bind(this)
      }
    });
  }
}

module.exports = WindowCoveringAccessory;
