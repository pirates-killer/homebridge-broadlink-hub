'use strict';

// What if Homebridge restarts: with every accessory type, in every state, with and without
// "resendDataAfterReload". A device that was off must not go on, and nothing may open by itself.

const { expect } = require('chai');
const { make, restart, resend, failOnBackgroundErrors, wait } = require('./helpers/reviewKit');
const type = (name) => require(`../accessories/${name}`);

const [Lock, Garage, Light, Fan, Fanv1, Purifier, Humidifier, AirCon, Heater, Blind, Window, Switch, Outlet, TV, SwitchMulti, SwitchRepeat] =
  ['lock', 'garageDoorOpener', 'light', 'fan', 'fanv1', 'air-purifier', 'humidifier-dehumidifier', 'aircon', 'heater-cooler', 'windowCovering', 'window', 'switch', 'outlet', 'tv', 'switchMulti', 'switchRepeat'].map(type);

const power = { on: 'ON', off: 'OFF' };
const oneButton = { on: 'POWER', off: 'POWER' };
const fan = { speedSettle: .01, data: { ...power, fanSpeed50: 'F50', fanSpeed100: 'F100', swingToggle: 'SWING', clockwise: 'CW', counterClockwise: 'CCW' } };
const purifier = { ...fan, data: { ...fan.data, targetStateAuto: 'AUTO', targetStateManual: 'MANUAL', lockControls: 'CHILDLOCK', unlockControls: 'NOCHILDLOCK' } };
const humidifier = { speedSettle: .01, noHumidity: true, data: { ...power, targetStateHumidifier: 'HUMIDIFY', targetStateDehumidifier: 'DEHUMIDIFY', fanSpeed50: 'F50' } };
const light = { onDelay: .02, data: { ...power, brightness50: 'B50', brightness100: 'B100' } };
const colour = { onDelay: .02, data: { ...power, hue0: 'RED', hue120: 'GREEN', white: 'WHITE' } };
const ac = { pseudoDeviceTemperature: 21, defaultCoolTemperature: 20, data: { off: 'OFF', cool20: 'C20', cool24: 'C24', heat24: 'H24' } };
const heater = {
  defaultNowTemperature: 21, noHumidity: true, coolingThresholdTemperature: 24, heatingThresholdTemperature: 20, minTemperature: 16, maxTemperature: 30,
  data: {
    heat: { on: 'HON', off: 'HOFF', temperatureCodes: { 20: 'H20', 22: 'H22' } },
    cool: { on: 'CON', off: 'COFF', temperatureCodes: { 24: 'C24' } }
  }
};
const lock = { lockDuration: .02, unlockDuration: .02, data: { lock: 'LOCK', unlock: 'UNLOCK' } };
const garage = { openDuration: .02, closeDuration: .02, data: { open: 'OPEN', close: 'CLOSE', lock: 'LOCK', unlock: 'UNLOCK' } };
const blind = { totalDurationOpen: .1, totalDurationClose: .1, initialDelay: .01, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP' } };

const HEATER_OFF = { active: 0, currentHeaterCoolerState: 0, targetHeaterCoolerState: 1, heatingThresholdTemperature: 20, coolingThresholdTemperature: 24 };

describe('what if Homebridge restarts with "resendDataAfterReload"', () => {
  failOnBackgroundErrors();

  // [what, type, config, remembered state, the codes that may go out]
  const cases = [
    ['a heater that is off', Heater, heater, HEATER_OFF, ['HOFF']],
    ['a cooler that is off', Heater, heater, { ...HEATER_OFF, targetHeaterCoolerState: 2 }, ['COFF']],
    ['a heater that is on', Heater, heater, { ...HEATER_OFF, active: 1, currentHeaterCoolerState: 2 }, ['H20']],
    ['a light that is off', Light, light, { switchState: false, brightness: 50 }, ['OFF']],
    ['a light that is on, dimmed', Light, light, { switchState: true, brightness: 50 }, ['ON', 'B50']],
    ['a colour light that is off', Light, colour, { switchState: false, brightness: 100, hue: 120, saturation: 90 }, ['OFF']],
    ['a colour light that is on', Light, colour, { switchState: true, brightness: 100, hue: 120, saturation: 90 }, ['ON', 'GREEN']],
    ['a colour light that is white', Light, colour, { switchState: true, brightness: 100, hue: 120, saturation: 0 }, ['ON', 'WHITE']],
    ['a light with only on and off, on', Light, { data: power, onDelay: .02 }, { switchState: true, brightness: 100 }, ['ON']],
    ['a fan that is off', Fan, fan, { switchState: 0, fanSpeed: 50, swingMode: 1, rotationDirection: 1 }, ['OFF']],
    ['a fan that is on', Fan, fan, { switchState: 1, fanSpeed: 50, swingMode: 1, rotationDirection: 1 }, ['ON', 'F50', 'CCW']],
    ['an old-style fan that is off', Fanv1, fan, { switchState: false, fanSpeed: 50 }, ['OFF']],
    ['a purifier that is off', Purifier, purifier, { switchState: 0, fanSpeed: 50, targetState: 1, swingMode: 1, lockPhysicalControls: 1 }, ['OFF']],
    ['a purifier that is on', Purifier, purifier, { switchState: 1, fanSpeed: 50, targetState: 1, swingMode: 1, lockPhysicalControls: 1 }, ['ON', 'AUTO', 'CHILDLOCK', 'F50']],
    ['a humidifier that is off', Humidifier, humidifier, { switchState: 0, fanSpeed: 50, targetState: 1 }, ['OFF']],
    ['a humidifier that is on', Humidifier, humidifier, { switchState: 1, fanSpeed: 50, targetState: 1 }, ['ON', 'HUMIDIFY', 'F50']],
    ['an AC that is off', AirCon, ac, { currentHeatingCoolingState: 0, targetHeatingCoolingState: 0, userSpecifiedTargetTemperature: 24 }, ['OFF']],
    ['an AC that cools', AirCon, ac, { currentHeatingCoolingState: 2, targetHeatingCoolingState: 2, userSpecifiedTargetTemperature: 24, confirmedMode: 2 }, ['C24']],
    ['an AC with a mode button', AirCon, { ...ac, data: { ...ac.data, cool: 'COOL' } }, { currentHeatingCoolingState: 2, targetHeatingCoolingState: 2, userSpecifiedTargetTemperature: 24, confirmedMode: 2 }, ['COOL', 'C24']],
    ['a switch that is off', Switch, { data: power }, { switchState: false }, ['OFF']],
    ['a switch that is on', Switch, { data: power }, { switchState: true }, ['ON']],
    ['a stateless switch', Switch, { data: 'CODE', stateless: true }, { switchState: false }, []],
    ['an outlet that is on', Outlet, { data: power }, { switchState: true }, ['ON']],
    ['a TV that is off', TV, { data: power }, { switchState: 0 }, ['OFF']],
    ['a TV that is on', TV, { data: power }, { switchState: 1 }, ['ON']],
    ['a multi switch that is on', SwitchMulti, { data: { on: ['A', 'B'] }, interval: .01 }, { switchState: true }, ['A', 'B']],
    ['a repeat switch that is on', SwitchRepeat, { data: power, sendCount: 2, interval: .01 }, { switchState: true }, ['ON', 'ON']],
    // One button for on and off: sending it would switch the device over
    ['a one-button switch that is on', Switch, { data: oneButton }, { switchState: true }, []],
    ['a one-button TV that is off', TV, { data: oneButton }, { switchState: 0 }, []],
    ['a one-button light that is off', Light, { data: oneButton, onDelay: .02 }, { switchState: false }, []],
    ['a one-button fan that is on', Fan, { speedSettle: .01, data: { ...oneButton, fanSpeed50: 'F50' } }, { switchState: 1, fanSpeed: 50 }, []],
    // Never unlock or open by itself
    ['a locked lock', Lock, lock, { lockCurrentState: 1, lockTargetState: 1 }, ['LOCK']],
    ['an unlocked lock', Lock, lock, { lockCurrentState: 0, lockTargetState: 0 }, []],
    ['a one-button lock that is locked', Lock, { ...lock, data: { lock: 'POWER', unlock: 'POWER' } }, { lockCurrentState: 1, lockTargetState: 1 }, []],
    ['a closed garage door', Garage, garage, { doorCurrentState: 1, doorTargetState: 1 }, ['CLOSE']],
    ['an open garage door', Garage, garage, { doorCurrentState: 0, doorTargetState: 0 }, []],
    ['a one-button garage door that is closed', Garage, { ...garage, data: { open: 'DOOR', close: 'DOOR' } }, { doorCurrentState: 1, doorTargetState: 1 }, []],
    ["a garage door's own lock, unlocked", Garage, garage, { doorCurrentState: 1, doorTargetState: 1, lockCurrentState: 0, lockTargetState: 0 }, ['CLOSE']],
    ['a blind that is closed', Blind, blind, { currentPosition: 0, targetPosition: 0, positionState: 2 }, []],
    ['a blind halfway', Blind, blind, { currentPosition: 40, targetPosition: 40, positionState: 2 }, []],
    ['an open window', Window, blind, { currentPosition: 100, targetPosition: 100, positionState: 2 }, []],
  ];

  // All at once, as after a real restart
  const restarted = new Map();
  before(async () => {
    for (const [what, Type, config, saved] of cases) {restarted.set(what, resend(Type, config, saved));}
    await wait(.8);
  });

  for (const [what, , , saved, codes] of cases) {
    it(`${what}: ${codes.join(', ') || 'nothing is sent'}`, () => {
      const { sent, state } = restarted.get(what);
      expect(sent().slice().sort()).to.eql(codes.slice().sort());
      if (codes.includes('ON')) {expect(sent()[0]).to.equal('ON');}
      for (const key of ['active', 'switchState', 'targetHeatingCoolingState', 'lockTargetState', 'doorTargetState', 'targetPosition', 'fanSpeed', 'brightness', 'hue', 'heatingThresholdTemperature']) {
        if (saved[key] !== undefined) {expect(Number(state[key]), key).to.equal(Number(saved[key]));}
      }
    });
  }

  it('and the accessory is new: nothing is sent', async () => {
    const all = [[Heater, heater], [AirCon, ac], [Switch, { data: power }], [Light, light], [Fan, fan], [Lock, lock], [Humidifier, humidifier]]
      .map(([Type, config]) => make(Type, { ...config, persistState: true, resendDataAfterReload: true, resendDataAfterReloadDelay: .05 }));
    await wait(.3);
    for (const { sent, accessory } of all) {expect(sent(), accessory.constructor.name).to.eql([]);}
  });

  it('and the BroadLink comes later: the codes go out when it is there', async () => {
    const { device } = make(Switch, { data: power });
    device.availability = () => 'does not respond';
    const { sent, state } = resend(Switch, { data: power }, { switchState: true }, device);
    await wait(.3);
    expect(sent()).to.eql([]);
    device.availability = () => null;
    await wait(1.3);
    expect(sent()).to.eql(['ON']);
    expect(state.switchState).to.equal(true);
  });

  it('and a code fails: the remembered state stays', async () => {
    for (const [Type, config, saved] of [
      [Switch, { data: power }, { switchState: true }],
      [Lock, lock, { lockCurrentState: 1, lockTargetState: 1 }],
      [Garage, garage, { doorCurrentState: 1, doorTargetState: 1 }],
      [AirCon, ac, { currentHeatingCoolingState: 2, targetHeatingCoolingState: 2, userSpecifiedTargetTemperature: 24, confirmedMode: 2 }],
      [Heater, heater, { ...HEATER_OFF, active: 1, currentHeaterCoolerState: 2 }],
      [Light, light, { switchState: true, brightness: 50 }],
      [Fan, fan, { switchState: 1, fanSpeed: 50 }],
    ]) {
      const { device } = make(Type, config);
      device.failSends = true;
      const { state, sent } = resend(Type, config, saved, device);
      await wait(.2);
      expect(sent().length, Type.name).to.be.above(0);
      for (const key of Object.keys(saved)) {expect(Number(state[key]), `${Type.name} ${key}`).to.equal(Number(saved[key]));}
    }
  });

  it('and "delay" is set: still sent', async () => {
    const { sent } = resend(Switch, { data: power, delay: .5 }, { switchState: true });
    await wait(.8);
    expect(sent()).to.eql(['ON']);
  });

  it('and it was tapped before that: only the tap counts', async () => {
    const { tap, sent, state } = resend(Switch, { data: power, resendDataAfterReloadDelay: .2 }, { switchState: true });
    expect(await tap(Characteristic.On, false)).to.equal('ok');
    await wait(.4);
    expect(sent()).to.eql(['OFF']);
    expect(state.switchState).to.equal(false);
  });
});

describe('what if Homebridge restarts in the middle of something', () => {
  failOnBackgroundErrors();

  it('a garage door that was opening is shown open, one that was closing closed', async () => {
    for (const target of [0, 1]) {
      const before = make(Garage, { ...garage, openDuration: 5, closeDuration: 5 }, { saved: { doorCurrentState: 1 - target, doorTargetState: 1 - target } });
      await before.tap(Characteristic.TargetDoorState, target);
      await wait(.02);
      const { state } = restart(Garage, garage, { ...before.state }, before.device);
      expect([state.doorCurrentState, state.doorTargetState]).to.eql([target, target]);
      before.accessory.reset();
    }
  });

  it('a lock that was unlocking is shown unlocked', async () => {
    const before = make(Lock, { ...lock, unlockDuration: 5 }, { saved: { lockCurrentState: 1, lockTargetState: 1 } });
    await before.tap(Characteristic.LockTargetState, 0);
    await wait(.02);
    const { state } = restart(Lock, lock, { ...before.state }, before.device);
    expect([state.lockCurrentState, state.lockTargetState]).to.eql([0, 0]);
    before.accessory.reset();
  });

  it('a door whose code was not confirmed yet stays what it was', () => {
    const { state } = restart(Garage, garage, { doorCurrentState: 1, doorTargetState: 0 });
    expect([state.doorCurrentState, state.doorTargetState]).to.eql([1, 1]);
  });

  it('a blind that was moving ran on to the end, as nothing stopped it', () => {
    const opening = restart(Blind, blind, { currentPosition: 30, targetPosition: 60, positionState: 1 }).state;
    expect([opening.currentPosition, opening.targetPosition, opening.positionState]).to.eql([100, 100, 2]);
    const closing = restart(Blind, blind, { currentPosition: 80, targetPosition: 60, positionState: 0 }).state;
    expect([closing.currentPosition, closing.targetPosition, closing.positionState]).to.eql([0, 0, 2]);
    const still = restart(Blind, blind, { currentPosition: 80, targetPosition: 60, positionState: 2 }).state;
    expect([still.currentPosition, still.targetPosition]).to.eql([80, 80]);
  });

  it('an automatic off still comes', async () => {
    for (const [Type, config, saved, codes] of [
      [Switch, { data: power }, { switchState: true }, ['OFF']],
      [Outlet, { data: power }, { switchState: true }, ['OFF']],
      [Light, light, { switchState: true, brightness: 50 }, ['OFF']],
      [TV, { data: power }, { switchState: 1 }, ['OFF']],
      [Fan, fan, { switchState: 1, fanSpeed: 50 }, ['OFF']],
      [Purifier, purifier, { switchState: 1, fanSpeed: 50 }, ['OFF']],
      [AirCon, ac, { currentHeatingCoolingState: 2, targetHeatingCoolingState: 2, userSpecifiedTargetTemperature: 24, confirmedMode: 2 }, ['OFF']],
    ]) {
      const { sent } = restart(Type, { ...config, enableAutoOff: true, onDuration: 1 }, saved);
      await wait(Type === AirCon ? 1.4 : 1.3);
      expect(sent(), Type.name).to.eql(codes);
    }
  }).timeout(15000);

  it('an automatic on too, but not for one that was never used', async () => {
    const off = restart(Switch, { data: power, enableAutoOn: true, offDuration: .2 }, { switchState: false });
    const fresh = make(Switch, { data: power, enableAutoOn: true, offDuration: .2 });
    await wait(.5);
    expect(off.sent()).to.eql(['ON']);
    expect(fresh.sent()).to.eql([]);
  });

  it('a one-button device is not switched by an old timer', async () => {
    const { sent } = restart(Switch, { data: oneButton, enableAutoOff: true, onDuration: .1 }, { switchState: true });
    const door = restart(Garage, { ...garage, autoCloseDelay: .1, data: { open: 'DOOR', close: 'DOOR' } }, { doorCurrentState: 0, doorTargetState: 0 });
    await wait(.4);
    expect(sent()).to.eql([]);
    expect(door.sent()).to.eql([]);
  });

  it('an automatic close or lock still comes', async () => {
    const door = restart(Garage, { ...garage, autoCloseDelay: .1 }, { doorCurrentState: 0, doorTargetState: 0 });
    const gate = restart(Lock, { ...lock, autoLockDelay: .1 }, { lockCurrentState: 0, lockTargetState: 0 });
    const closed = restart(Garage, { ...garage, autoCloseDelay: .1 }, { doorCurrentState: 1, doorTargetState: 1 });
    await wait(.4);
    expect(door.sent()).to.eql(['CLOSE']);
    expect(door.state.doorCurrentState).to.equal(1);
    expect(gate.sent()).to.eql(['LOCK']);
    expect(gate.state.lockCurrentState).to.equal(1);
    expect(closed.sent()).to.eql([]);
  });

  it('a fan that is on keeps showing its speed with "alwaysResetToDefaults"', () => {
    expect(restart(Fan, { ...fan, alwaysResetToDefaults: true }, { switchState: 1, fanSpeed: 50 }).state.fanSpeed).to.equal(50);
    expect(restart(Fan, { ...fan, alwaysResetToDefaults: true }, { switchState: 0, fanSpeed: 50 }).state.fanSpeed).to.equal(100);
  });

  it('HomeKit has the remembered state at once', async () => {
    const { shows } = restart(Switch, { data: power }, { switchState: true });
    const door = restart(Lock, lock, { lockCurrentState: 1, lockTargetState: 1 });
    await wait(.3);
    expect(shows(Characteristic.On)).to.equal(true);
    expect(door.shows(Characteristic.LockCurrentState)).to.equal(1);
  });

  it('a heater-cooler whose remembered mode is no longer in the config can be used', async () => {
    const { state, tap, sent } = restart(Heater, { ...heater, data: { cool: heater.data.cool } }, HEATER_OFF);
    expect(state.targetHeaterCoolerState).to.equal(2);
    await tap(Characteristic.Active, 1);
    await wait(1.2); // the pause after "on"
    expect(sent()).to.eql(['CON', 'C24']);
  });
});
