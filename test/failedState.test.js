const { expect } = require('chai');

const { getAccessories } = require('./helpers/setup');
const { make, failOnBackgroundErrors, wait, NO_RESPONSE } = require('./helpers/reviewKit');
const A = require('../accessories');

// Nothing may show a state the BroadLink didn't confirm.

describe('failed codes: lock', () => {
  failOnBackgroundErrors();

  const config = { lockDuration: 0.1, unlockDuration: 0.1, data: { lock: 'LOCK', unlock: 'UNLOCK' } };
  const unlocked = () => {
    const t = make(A.Lock, config);
    t.state.lockTargetState = 0; t.state.lockCurrentState = 0;
    return t;
  };

  it('tells HomeKit, and never shows "locked"', async () => {
    const t = unlocked();
    t.device.failSends = true;
    expect(await t.tap(Characteristic.LockTargetState, 1)).to.equal(NO_RESPONSE);
    await wait(0.25);
    expect(t.sent()).to.deep.equal(['LOCK']);
    expect(t.state.lockTargetState).to.equal(0);
    expect(t.state.lockCurrentState).to.equal(0);
    expect(t.shows(Characteristic.LockTargetState)).to.equal(0);
  });

  it('locks when the code is confirmed', async () => {
    const t = unlocked();
    expect(await t.tap(Characteristic.LockTargetState, 1)).to.equal('ok');
    await wait(0.25);
    expect(t.state.lockCurrentState).to.equal(1);
  });

  it('an automatic lock that fails stays "unlocked"', async () => {
    const t = make(A.Lock, { ...config, autoLockDelay: 0.1 });
    t.state.lockTargetState = 1; t.state.lockCurrentState = 1;
    t.device.failSends = ['LOCK'];
    await t.tap(Characteristic.LockTargetState, 0);
    await wait(0.6);
    expect(t.sent().slice(0, 3)).to.deep.equal(['UNLOCK', 'LOCK', 'LOCK']); // and it is tried again
    expect(t.state.lockCurrentState).to.equal(0);
    expect(t.state.lockTargetState).to.equal(0);
  });

  it('unlocking during an automatic lock is not overruled by it', async () => {
    const t = make(A.Lock, { ...config, lockDuration: 0.5, autoLockDelay: 0.1 });
    t.state.lockTargetState = 1;
    await t.tap(Characteristic.LockTargetState, 0);
    await wait(0.3); // locking again
    t.accessory.config.autoLockDelay = 0;
    await t.tap(Characteristic.LockTargetState, 0);
    await wait(0.6);
    expect(t.state.lockCurrentState).to.equal(0);
  });

  it('sending the state again after a restart shows that state', async () => {
    const t = unlocked();
    t.accessory.isReloadingState = true;
    t.accessory.config.resendDataAfterReload = true;
    await t.tap(Characteristic.LockTargetState, 0);
    await wait(0.25);
    expect(t.sent()).to.deep.equal(['UNLOCK']);
    expect(t.state.lockCurrentState).to.equal(0);
  });

  it('two quick taps that both fail go back to the state before the first', async () => {
    const t = unlocked();
    t.state.lockTargetState = 1; t.state.lockCurrentState = 1;
    t.device.failSends = true;
    await Promise.all([t.tap(Characteristic.LockTargetState, 0), t.tap(Characteristic.LockTargetState, 1)]);
    await wait(0.25);
    expect(t.state.lockTargetState).to.equal(1);
    expect(t.state.lockCurrentState).to.equal(1);
  });
});

describe('failed codes: two quick taps, only the second fails', () => {
  failOnBackgroundErrors();

  it('lock: ends up unlocked', async () => {
    const t = make(A.Lock, { lockDuration: 0.05, unlockDuration: 0.05, data: { lock: 'LOCK', unlock: 'UNLOCK' } });
    t.state.lockTargetState = 1; t.state.lockCurrentState = 1;
    t.device.failSends = ['LOCK'];
    const results = await Promise.all([t.tap(Characteristic.LockTargetState, 0), t.tap(Characteristic.LockTargetState, 1)]);
    await wait(0.15);
    expect(results).to.deep.equal(['ok', NO_RESPONSE]);
    expect([t.state.lockTargetState, t.state.lockCurrentState]).to.deep.equal([0, 0]);
  });

  it('garage door: ends up open', async () => {
    const t = make(A.GarageDoorOpener, { openCloseDuration: 0.05, data: { open: 'OPEN', close: 'CLOSE' } });
    t.state.doorTargetState = 1; t.state.doorCurrentState = 1;
    t.device.failSends = ['CLOSE'];
    await Promise.all([t.tap(Characteristic.TargetDoorState, 0), t.tap(Characteristic.TargetDoorState, 1)]);
    await wait(0.15);
    expect([t.state.doorTargetState, t.state.doorCurrentState]).to.deep.equal([0, 0]);
  });

  it('air conditioner: ends up cooling', async () => {
    const t = make(A.AirCon, { pseudoDeviceTemperature: 27, data: { off: 'OFF', cool16: 'C16', heat30: 'H30' } });
    t.device.failSends = ['H30'];
    await Promise.all([t.tap(Characteristic.TargetHeatingCoolingState, 2), t.tap(Characteristic.TargetHeatingCoolingState, 1)]);
    await wait(0.05);
    if (t.sent().includes('C16')) {
      expect([t.shows(Characteristic.TargetHeatingCoolingState), t.shows(Characteristic.CurrentHeatingCoolingState)]).to.deep.equal([2, 2]);
    } else { // replaced before anything was sent
      expect([t.shows(Characteristic.TargetHeatingCoolingState), t.shows(Characteristic.CurrentHeatingCoolingState)]).to.deep.equal([0, 0]);
    }
  });
});

describe('failed codes: garage door', () => {
  failOnBackgroundErrors();

  const config = { openCloseDuration: 0.2, data: { open: 'OPEN', close: 'CLOSE', lock: 'LOCK', unlock: 'UNLOCK' } };
  const at = (position, more) => {
    const t = make(A.GarageDoorOpener, { ...config, ...more });
    t.state.doorTargetState = position; t.state.doorCurrentState = position;
    return t;
  };

  it('tells HomeKit, and never shows "closed"', async () => {
    const t = at(0);
    t.device.failSends = true;
    expect(await t.tap(Characteristic.TargetDoorState, 1)).to.equal(NO_RESPONSE);
    await wait(0.4);
    expect(t.state.doorTargetState).to.equal(0);
    expect(t.state.doorCurrentState).to.equal(0);
  });

  it('opens and closes when confirmed', async () => {
    const t = at(1);
    expect(await t.tap(Characteristic.TargetDoorState, 0)).to.equal('ok');
    await wait(0.35);
    expect(t.state.doorCurrentState).to.equal(0);
    await t.tap(Characteristic.TargetDoorState, 1);
    await wait(0.35);
    expect(t.state.doorCurrentState).to.equal(1);
  });

  it('a failed "close" while opening: the door still ends up open', async () => {
    const t = at(1);
    await t.tap(Characteristic.TargetDoorState, 0);
    t.device.failSends = true;
    await t.tap(Characteristic.TargetDoorState, 1);
    await wait(0.4);
    expect(t.state.doorTargetState).to.equal(0);
    expect(t.state.doorCurrentState).to.equal(0);
  });

  it('an automatic close that fails stays "open"', async () => {
    const t = at(1, { autoCloseDelay: 0.1 });
    t.device.failSends = ['CLOSE'];
    await t.tap(Characteristic.TargetDoorState, 0);
    await wait(0.8);
    expect(t.sent().slice(0, 3)).to.deep.equal(['OPEN', 'CLOSE', 'CLOSE']); // and it is tried again
    expect(t.state.doorCurrentState).to.equal(0);
  });

  it("the door's own lock too", async () => {
    const t = at(1);
    t.state.lockTargetState = 0; t.state.lockCurrentState = 0;
    t.device.failSends = true;
    expect(await t.tap(Characteristic.LockTargetState, 1)).to.equal(NO_RESPONSE);
    expect(t.state.lockCurrentState).to.equal(0);
    t.device.failSends = false;
    expect(await t.tap(Characteristic.LockTargetState, 1)).to.equal('ok');
    expect(t.state.lockCurrentState).to.equal(1);
  });
});

describe('failed codes: blinds', () => {
  failOnBackgroundErrors();

  const config = { initialDelay: 0.01, totalDurationOpen: 0.5, totalDurationClose: 0.5, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP' } };

  it("doesn't show it moving", async () => {
    const t = make(A.WindowCovering, config);
    t.state.targetPosition = 0;
    t.device.failSends = true;
    await t.tap(Characteristic.TargetPosition, 100);
    await wait(0.3);
    expect(t.state.currentPosition).to.equal(0);
    expect(t.state.targetPosition).to.equal(0);
    expect(t.state.positionState).to.equal(Characteristic.PositionState.STOPPED);
  });

  it('nor jump with "openCompletely"', async () => {
    const t = make(A.WindowCovering, { ...config, data: { ...config.data, openCompletely: 'FULL' } });
    t.state.targetPosition = 0;
    t.device.failSends = true;
    await t.tap(Characteristic.TargetPosition, 100);
    await wait(0.1);
    expect(t.sent()).to.deep.equal(['FULL']);
    expect(t.state.currentPosition).to.equal(0);
  });

  it('a failed new target while moving: it carries on to the first one and stops there', async () => {
    const t = make(A.WindowCovering, config);
    t.state.targetPosition = 0;
    await t.tap(Characteristic.TargetPosition, 60);
    await wait(0.1);
    t.device.failSends = ['CLOSE'];
    await t.tap(Characteristic.TargetPosition, 0);
    await wait(0.8);
    expect(t.sent()).to.deep.equal(['OPEN', 'CLOSE', 'STOP']);
    expect(t.state.targetPosition).to.equal(60);
    expect(t.state.currentPosition).to.equal(60);
  });

  it('a duration of 0 no longer stops Homebridge', async () => {
    const t = make(A.WindowCovering, { ...config, totalDurationOpen: 0 });
    await t.tap(Characteristic.TargetPosition, 100);
    await wait(0.1);
    expect(t.state.currentPosition).to.equal(100);
  });
});

describe('failed codes: fan and air purifier', () => {
  failOnBackgroundErrors();

  const data = { on: 'ON', off: 'OFF', fanSpeed20: 'F20', fanSpeed80: 'F80' };

  it('the speed goes back, and the same speed is sent on the next try', async () => {
    const t = make(A.Fan, { speedSettle: 0.05, data });
    await t.tap(Characteristic.Active, 1);
    await t.tap(Characteristic.RotationSpeed, 20);
    await wait(0.1);
    t.device.failSends = true;
    await t.tap(Characteristic.RotationSpeed, 50); // the slider passes 50
    await t.tap(Characteristic.RotationSpeed, 80);
    await wait(0.1);
    expect(t.shows(Characteristic.RotationSpeed)).to.equal(20);
    t.device.failSends = false;
    await t.tap(Characteristic.RotationSpeed, 80);
    await wait(0.1);
    expect(t.sent()).to.deep.equal(['ON', 'F20', 'F80', 'F80']);
    expect(t.shows(Characteristic.RotationSpeed)).to.equal(80);
  });

  it('a fan started by its speed code shows off if that fails', async () => {
    const t = make(A.Fan, { speedSettle: 0.05, onWithSpeed: 'speed', data });
    t.state.switchState = 0;
    t.device.failSends = true;
    await Promise.all([t.tap(Characteristic.Active, 1), t.tap(Characteristic.RotationSpeed, 80)]);
    await wait(0.15);
    expect(t.sent()).to.deep.equal(['F80']);
    expect(t.shows(Characteristic.Active)).to.equal(0);
  });

  it('the purifier shows "purifying" only when it is on', async () => {
    const t = make(A.AirPurifier, { data });
    t.state.switchState = 0;
    t.device.failSends = true;
    await t.tap(Characteristic.Active, 1);
    await wait(0.05);
    expect(t.shows(Characteristic.CurrentAirPurifierState)).to.equal(0);
    t.device.failSends = false;
    await t.tap(Characteristic.Active, 1);
    await wait(0.05);
    expect(t.shows(Characteristic.CurrentAirPurifierState)).to.equal(2);
  });

  it('the purifier sends the auto code for auto', async () => {
    const t = make(A.AirPurifier, { data: { ...data, targetStateAuto: 'AUTO', targetStateManual: 'MANUAL' } });
    t.state.targetState = 0;
    await t.tap(Characteristic.TargetAirPurifierState, Characteristic.TargetAirPurifierState.AUTO);
    await wait(0.02);
    await t.tap(Characteristic.TargetAirPurifierState, Characteristic.TargetAirPurifierState.MANUAL);
    await wait(0.02);
    expect(t.sent()).to.deep.equal(['AUTO', 'MANUAL']);
  });
});

describe('failed codes: light, switch, TV', () => {
  failOnBackgroundErrors();

  const data = { on: 'ON', off: 'OFF', brightness50: 'B50', brightness100: 'B100' };

  it('a light that could not be turned on shows off, and tries everything again', async () => {
    const t = make(A.Light, { onDelay: 0.01, data });
    t.state.switchState = false;
    t.device.failSends = true;
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    expect(t.shows(Characteristic.On)).to.equal(false);
    t.device.failSends = false;
    t.device.resetSentHexCodes();
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    expect(t.sent()).to.deep.equal(['ON', 'B100']);
    expect(t.shows(Characteristic.On)).to.equal(true);
  });

  it('a failed brightness leaves the light on at the old brightness', async () => {
    const t = make(A.Light, { onDelay: 0.01, data });
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    t.device.failSends = true;
    await t.tap(Characteristic.Brightness, 50);
    await wait(0.05);
    expect(t.shows(Characteristic.On)).to.equal(true);
    expect(t.shows(Characteristic.Brightness)).to.equal(100);
  });

  it('lights it replaces only turn off when it is really on', async () => {
    const other = make(A.Light, { data });
    other.state.switchState = true;
    const t = make(A.Light, { onDelay: 0.01, data });
    t.accessory.exclusives = [other.accessory];
    t.device.failSends = true;
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    expect(other.state.switchState).to.equal(true);
    t.device.failSends = false;
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    expect(other.state.switchState).to.equal(false);
  });

  it('a light with only on and off codes works without errors', async () => {
    const t = make(A.Light, { onDelay: 0.01, data: { on: 'ON', off: 'OFF' } });
    await t.tap(Characteristic.On, true);
    await wait(0.1);
    await t.tap(Characteristic.On, false);
    await wait(0.02);
    expect(t.sent()).to.deep.equal(['ON', 'OFF']);
    expect(t.logged(/ERROR/)).to.equal(false);
  });

  it('an automatic "off" that fails is tried again', async () => {
    const t = make(A.Switch, { enableAutoOff: true, onDuration: 0.15, data: { on: 'ON', off: 'OFF' } });
    t.device.failSends = ['OFF'];
    await t.tap(Characteristic.On, true);
    await wait(0.2);
    expect(t.shows(Characteristic.On)).to.equal(true);
    t.device.failSends = false;
    await wait(0.2);
    expect(t.shows(Characteristic.On)).to.equal(false);
  });

  it('the older multi and repeat switches notice a failure too', async () => {
    for (const [Type, codes] of [[A.SwitchMulti, ['A', 'B']], [A.SwitchRepeat, { on: 'B' }], [A.SwitchMultiRepeat, [{ data: 'A' }, { data: 'B', sendCount: 2, interval: 0.02 }]]]) {
      const t = make(Type, { interval: 0.02, data: codes });
      t.state.switchState = false;
      t.device.failSends = ['B'];
      await t.tap(Characteristic.On, true);
      await wait(0.15);
      expect(t.sent()).to.include('B');
      expect(t.shows(Characteristic.On)).to.equal(false);
    }
  });

  it('a TV input that fails shows the previous input', async () => {
    const t = make(A.TV, { data: { on: 'ON', inputs: [{ name: 'a', data: 'A' }, { name: 'b', data: 'B' }] } });
    await t.tap(Characteristic.ActiveIdentifier, 1);
    t.device.failSends = true;
    await t.tap(Characteristic.ActiveIdentifier, 0);
    await wait(0.02);
    expect(t.state.input).to.equal(1);
    expect(t.shows(Characteristic.ActiveIdentifier)).to.equal(1);
  });

  it('a mistake in "exclusives" is logged instead of stopping Homebridge', async () => {
    const lights = await getAccessories({ accessories: [{ name: 'L', type: 'light', exclusives: 'Other', isUnitTest: true, persistState: false, data }], hideLearnButton: true, hideScanFrequencyButton: true });
    expect(lights).to.have.length(1);
  });
});
