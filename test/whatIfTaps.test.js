'use strict';

// What if a tap comes at an odd moment: for a state Home already shows, while the device is off,
// in the middle of another one, or for something that has no code.

const { expect } = require('chai');
const { make, restart, failOnBackgroundErrors, wait, NO_RESPONSE } = require('./helpers/reviewKit');
const type = (name) => require(`../accessories/${name}`);
const [Lock, Garage, Light, Fan, Fanv1, Purifier, Humidifier, AirCon, Heater, Blind, Switch, Outlet, TV, SwitchMulti, SwitchMultiRepeat, SwitchRepeat] =
  ['lock', 'garageDoorOpener', 'light', 'fan', 'fanv1', 'air-purifier', 'humidifier-dehumidifier', 'aircon', 'heater-cooler', 'windowCovering', 'switch', 'outlet', 'tv', 'switchMulti', 'switchMultiRepeat', 'switchRepeat'].map(type);

const power = { on: 'ON', off: 'OFF' };
const fan = { speedSettle: .05, data: { ...power, fanSpeed50: 'F50', fanSpeed100: 'F100', swingToggle: 'SWING' } };
const light = { onDelay: .1, data: { ...power, brightness50: 'B50', brightness100: 'B100' } };
const colour = { onDelay: .05, data: { ...power, hue0: 'RED', hue120: 'GREEN', white: 'WHITE' } };
const ac = { pseudoDeviceTemperature: 21, data: { off: 'OFF', cool16: 'C16', heat30: 'H30' } };
const heater = {
  defaultNowTemperature: 21, noHumidity: true, coolingThresholdTemperature: 24, heatingThresholdTemperature: 20, minTemperature: 16, maxTemperature: 30,
  data: {
    heat: { on: 'HON', off: 'HOFF', temperatureCodes: { 20: 'H20', 22: 'H22' } },
    cool: { on: 'CON', off: 'COFF', temperatureCodes: { 24: { rotationSpeed50: { swingOn: 'C24-50-S', swingOff: 'C24-50' }, rotationSpeed100: { swingOn: 'C24-100-S', swingOff: 'C24-100' } } } }
  }
};
const lock = { lockDuration: .02, unlockDuration: .02, data: { lock: 'LOCK', unlock: 'UNLOCK' } };
const garage = { openDuration: .02, closeDuration: .02, data: { open: 'OPEN', close: 'CLOSE', lock: 'LOCK', unlock: 'UNLOCK' } };
const blind = { totalDurationOpen: .2, totalDurationClose: .2, initialDelay: .01, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP' } };

describe('what if Home already shows the state that is asked for', () => {
  failOnBackgroundErrors();
  const [LockTargetState, TargetDoorState, On, Active, TargetPosition, TargetHeatingCoolingState] =
    ['LockTargetState', 'TargetDoorState', 'On', 'Active', 'TargetPosition', 'TargetHeatingCoolingState'];
  const LOCKED = { lockCurrentState: 1, lockTargetState: 1 };
  const CLOSED = { doorCurrentState: 1, doorTargetState: 1 };

  // Somebody used a key, the wall button or the original remote, and Home doesn't know.
  // [what, type, config, state, characteristic, value, codes]
  for (const [what, Type, config, saved, char, value, codes] of [
    ['a lock is locked again', Lock, lock, LOCKED, LockTargetState, 1, ['LOCK']],
    ['a lock is unlocked again', Lock, lock, { lockCurrentState: 0, lockTargetState: 0 }, LockTargetState, 0, ['UNLOCK']],
    ['a lock with "allowResend": false is not', Lock, { ...lock, allowResend: false }, LOCKED, LockTargetState, 1, []],
    ['a one-button lock is not: that would unlock it', Lock, { ...lock, data: { lock: 'POWER', unlock: 'POWER' } }, LOCKED, LockTargetState, 1, []],
    ['a one-button lock with a list of codes neither', Lock, { ...lock, data: { lock: [{ data: 'POWER' }], unlock: 'POWER' } }, LOCKED, LockTargetState, 1, []],
    ['a garage door is closed again', Garage, garage, CLOSED, TargetDoorState, 1, ['CLOSE']],
    ['a one-button garage door is not: that would open it', Garage, { ...garage, data: { open: 'DOOR', close: 'DOOR' } }, CLOSED, TargetDoorState, 1, []],
    ["a garage door's own lock is locked again", Garage, garage, { ...CLOSED, ...LOCKED }, LockTargetState, 1, ['LOCK']],
    ['a one-button lock of a garage door is not', Garage, { ...garage, data: { ...garage.data, lock: 'POWER', unlock: 'POWER' } }, { ...CLOSED, ...LOCKED }, LockTargetState, 1, []],
    // These skip it unless asked, as they always have
    ['a switch skips it', Switch, { data: power }, { switchState: false }, On, false, []],
    ['a switch with "allowResend" sends it', Switch, { data: power, allowResend: true }, { switchState: false }, On, false, ['OFF']],
    ['a switch with "preventResendHex": false sends it', Switch, { data: power, preventResendHex: false }, { switchState: false }, On, false, ['OFF']],
    ['a switch with "preventResendHex": true skips it', Switch, { data: power, preventResendHex: true }, { switchState: false }, On, false, []],
    ['an outlet with "allowResend" sends it', Outlet, { data: power, allowResend: true }, { switchState: true }, On, true, ['ON']],
    ['a TV with "allowResend" sends it', TV, { data: power, allowResend: true }, { switchState: 0 }, Active, 0, ['OFF']],
    ['a light with "allowResend" sends off', Light, { ...light, allowResend: true }, { switchState: false, brightness: 50 }, On, false, ['OFF']],
    ['a fan with "allowResend" sends off', Fan, { ...fan, allowResend: true }, { switchState: 0, fanSpeed: 50 }, Active, 0, ['OFF']],
    ['a fan with "allowResend" and "alwaysResetToDefaults" sends only off', Fan, { ...fan, allowResend: true, alwaysResetToDefaults: true }, { switchState: 0, fanSpeed: 50 }, Active, 0, ['OFF']],
    ['an AC sends off again', AirCon, ac, { currentHeatingCoolingState: 0, targetHeatingCoolingState: 0 }, TargetHeatingCoolingState, 0, ['OFF']],
    ['an AC with "preventResendHex" skips it', AirCon, { ...ac, preventResendHex: true }, { currentHeatingCoolingState: 0, targetHeatingCoolingState: 0 }, TargetHeatingCoolingState, 0, []],
    ['a heater-cooler sends off again', Heater, heater, { active: 0, targetHeaterCoolerState: 1, heatingThresholdTemperature: 20 }, Active, 0, ['HOFF']],
    ['a blind skips it', Blind, blind, { currentPosition: 0, targetPosition: 0, positionState: 2 }, TargetPosition, 0, []],
    ['a closed blind with "allowResend" closes', Blind, { ...blind, allowResend: true }, { currentPosition: 0, targetPosition: 0, positionState: 2 }, TargetPosition, 0, ['CLOSE']],
    ['an open blind with "allowResend" opens', Blind, { ...blind, allowResend: true }, { currentPosition: 100, targetPosition: 100, positionState: 2 }, TargetPosition, 100, ['OPEN']],
    ['a blind halfway does nothing', Blind, { ...blind, allowResend: true }, { currentPosition: 50, targetPosition: 50, positionState: 2 }, TargetPosition, 50, []],
  ]) {
    it(what, async () => {
      const { tap, sent, state } = restart(Type, config, saved);
      expect(await tap(Characteristic[char], value)).to.equal('ok');
      await wait(.15);
      expect(sent()).to.eql(codes);
      for (const key of Object.keys(saved)) {
        if (key !== 'fanSpeed') {expect(Number(state[key]), key).to.equal(Number(saved[key]));}
      }
    });
  }
});

describe('what if something is changed while the device is off', () => {
  failOnBackgroundErrors();

  it('a heater-cooler stays off, and uses it when it goes on', async () => {
    const { tap, sent, state } = make(Heater, heater);
    expect(await tap(Characteristic.HeatingThresholdTemperature, 22)).to.equal('ok');
    expect(await tap(Characteristic.SwingMode, 1)).to.equal('ok');
    expect(await tap(Characteristic.RotationSpeed, 50)).to.equal('ok');
    expect(await tap(Characteristic.TargetHeaterCoolerState, 2)).to.equal('ok');
    expect(await tap(Characteristic.TargetHeaterCoolerState, 1)).to.equal('ok');
    await wait(.4);
    expect(sent()).to.eql([]);
    expect([state.active, state.currentHeaterCoolerState, state.heatingThresholdTemperature, state.swingMode, state.rotationSpeed]).to.eql([0, 0, 22, 1, 50]);

    await tap(Characteristic.Active, 1);
    await wait(1.2);
    expect(sent()).to.eql(['HON', 'H22']);
  });

  it('a heater-cooler that is on gets every change', async () => {
    const { tap, sent } = make(Heater, heater);
    await tap(Characteristic.TargetHeaterCoolerState, 2);
    await tap(Characteristic.Active, 1);
    await wait(1.2);
    await tap(Characteristic.RotationSpeed, 50);
    await tap(Characteristic.SwingMode, 1);
    await wait(.05);
    expect(sent()).to.eql(['CON', 'C24-100', 'C24-50', 'C24-50-S']);
  });

  it('a heater-cooler without a code for a swing shows the old one', async () => {
    const { tap, state } = make(Heater, { ...heater, data: { cool: { on: 'CON', off: 'COFF', temperatureCodes: { 24: { swingOff: 'C24' } } } } });
    await tap(Characteristic.Active, 1);
    await wait(1.2);
    await tap(Characteristic.SwingMode, 1);
    await wait(.05);
    expect(state.swingMode).to.equal(0);
  });

  it('a fan at speed 0 is off, and gets no speed code', async () => {
    for (const taps of [[['Active', 0], ['RotationSpeed', 0]], [['RotationSpeed', 0], ['Active', 0]], [['RotationSpeed', 0]]]) {
      for (const Type of [Fan, Purifier]) {
        const { tap, sent, state } = restart(Type, fan, { switchState: 1, fanSpeed: 100 });
        await Promise.all(taps.map(([c, v]) => tap(Characteristic[c], v)));
        await wait(.25);
        expect(sent(), `${Type.name} ${taps}`).to.eql(['OFF']);
        expect(Number(state.switchState)).to.equal(0);
      }
    }
  });

  it('a fan at speed 0 while off: nothing is sent', async () => {
    const { tap, sent } = restart(Fan, fan, { switchState: 0, fanSpeed: 100 });
    await tap(Characteristic.RotationSpeed, 0);
    await wait(.15);
    expect(sent()).to.eql([]);
  });

  it('a speed for a fan that is off waits for "on"', async () => {
    for (const settle of [0, .05]) {
      // "auto" with an "on" code of its own, and one whose "on" is a speed button
      for (const [on, codes] of [['ON', ['ON', 'F50']], ['F100', ['F50']]]) {
        const { tap, sent, state } = restart(Fan, { ...fan, speedSettle: settle, data: { ...fan.data, on } }, { switchState: 1, fanSpeed: 100 });
        await Promise.all([tap(Characteristic.Active, 0), tap(Characteristic.RotationSpeed, 50)]); // a scene
        await wait(.15);
        expect(sent(), `${settle} ${on}`).to.eql(['OFF']);
        await tap(Characteristic.Active, 1);
        await wait(.15);
        if (settle || on === 'ON') {expect(sent().slice(1), `${settle} ${on}`).to.eql(codes);} else {expect(sent().at(-1)).to.equal('F50');}
        expect([Number(state.switchState), state.fanSpeed]).to.eql([1, 50]);
      }
    }
  });

  it('a scene turns a purifier on before its other settings', async () => {
    for (const order of [['Active', 'TargetAirPurifierState', 'SwingMode'], ['TargetAirPurifierState', 'SwingMode', 'Active']]) {
      const { tap, sent, state } = make(Purifier, { ...fan, data: { ...fan.data, targetStateAuto: 'AUTO' } });
      await Promise.all(order.map((c) => tap(Characteristic[c], 1)));
      await wait(.1);
      expect(sent()).to.eql(['ON', 'AUTO', 'SWING']);
      expect([state.targetState, state.swingMode, Number(state.switchState)]).to.eql([1, 1, 1]);
    }
  });

  it('a light dimmed to 0 is off, once, and can go on again', async () => {
    for (const taps of [[['On', false], ['Brightness', 0]], [['Brightness', 0], ['On', false]], [['Brightness', 0]]]) {
      const { tap, sent, state, shows } = restart(Light, light, { switchState: true, brightness: 50 });
      await Promise.all(taps.map(([c, v]) => tap(Characteristic[c], v)));
      await wait(.1);
      expect(sent(), `${taps}`).to.eql(['OFF']);
      expect(state.switchState).to.equal(false);
      expect(shows(Characteristic.On)).to.equal(false);

      await tap(Characteristic.On, true);
      await wait(.3);
      expect(sent(), `${taps}`).to.eql(['OFF', 'ON', 'B100']);
    }
  });

  it('a light whose "off" fails when dimmed to 0 stays on', async () => {
    const { tap, device, state } = restart(Light, light, { switchState: true, brightness: 50 });
    device.failSends = ['OFF'];
    await tap(Characteristic.Brightness, 0);
    await wait(.1);
    expect([state.switchState, state.brightness]).to.eql([true, 50]);
  });
});

describe('what if one tap comes right after another', () => {
  failOnBackgroundErrors();
  const data = { on: [{ data: 'ON1', pause: .15 }, { data: 'ON2' }], off: [{ data: 'OFF1', pause: .1 }, { data: 'OFF2' }] };

  for (const [name, config, char] of [
    ['switch', { data }, 'On'], ['outlet', { data }, 'On'], ['light', { data, onDelay: .02 }, 'On'], ['tv', { data }, 'Active'], ['fan', { data }, 'Active'], ['air-purifier', { data }, 'Active'],
    ['switchMultiRepeat', { data }, 'On'],
    ['switchMulti', { data: { on: ['ON1', 'ON2'], off: ['OFF1', 'OFF2'] }, interval: .1 }, 'On'],
  ]) {
    it(`${name}: "off" replaces an "on" sequence that is still going out, and is sent completely`, async () => {
      const { tap, sent, state } = make(type(name), config);
      await tap(Characteristic[char], 1);
      await wait(.04);
      await tap(Characteristic[char], 0);
      await wait(.5);
      expect(sent()).to.eql(['ON1', 'OFF1', 'OFF2']);
      expect(Number(state.switchState)).to.equal(0);
    });
  }

  it('a repeat switch too', async () => {
    const { tap, sent } = make(SwitchRepeat, { data: power, sendCount: 3, interval: .05 });
    await tap(Characteristic.On, true);
    await wait(.02);
    await tap(Characteristic.On, false);
    await wait(.3);
    expect(sent()).to.eql(['ON', 'OFF', 'OFF', 'OFF']);
  });

  it('a timer that was replaced does not switch it off', async () => {
    const { tap, sent, state } = make(Switch, { data: { on: [{ data: 'ON1', pause: .1 }, { data: 'ON2' }], off: 'OFF' }, enableAutoOff: true, onDuration: .3, allowResend: true });
    await tap(Characteristic.On, true);
    await wait(.25);
    await tap(Characteristic.On, true);
    await wait(.3);
    expect(sent()).to.eql(['ON1', 'ON2', 'ON1', 'ON2']);
    expect(state.switchState).to.equal(true);
    await wait(.25);
    expect(sent().at(-1)).to.equal('OFF');
  });

  it('a light that goes on with a brightness gets its "onDelay", and one brightness', async () => {
    for (const order of [['On', 'Brightness'], ['Brightness', 'On']]) {
      const { tap, sent, device } = make(Light, light);
      const times = [];
      const send = device.sendData.bind(device);
      device.sendData = (...args) => {times.push(Date.now()); return send(...args);};
      await Promise.all(order.map((c) => tap(Characteristic[c], c === 'On' ? true : 50)));
      await wait(.35);
      expect(sent(), `${order}`).to.eql(['ON', 'B50']);
      expect(times[1] - times[0]).to.be.at.least(95);
    }
  });

  it('a colour is one code, whichever part HomeKit sends first', async () => {
    for (const order of [['Hue', 'Saturation'], ['Saturation', 'Hue']]) {
      const { tap, sent } = restart(Light, colour, { switchState: true, brightness: 100, hue: 120, saturation: 100 });
      const pick = async (Hue, Saturation) => {
        await Promise.all(order.map((c) => tap(Characteristic[c], { Hue, Saturation }[c])));
        await wait(.1);
      };
      await pick(0, 100);
      await pick(0, 0);     // white
      await pick(120, 90);  // and back to a colour
      expect(sent(), `${order}`).to.eql(['RED', 'WHITE', 'GREEN']);
    }
  });

  it('only the saturation goes to white', async () => {
    const { tap, sent } = restart(Light, colour, { switchState: true, brightness: 100, hue: 120, saturation: 100 });
    await tap(Characteristic.Saturation, 80);
    await wait(.1);
    await tap(Characteristic.Saturation, 0);
    await wait(.1);
    expect(sent().at(-1)).to.equal('WHITE');
  });

  it('a colour turns off the lights it replaces, like "on" does', async () => {
    const a = make(Light, colour);
    const b = restart(Light, { ...colour, name: 'Test' }, { switchState: true, brightness: 100 });
    a.accessory.exclusives = [b.accessory];
    await a.tap(Characteristic.Hue, 120);
    await wait(.2);
    expect(b.state.switchState).to.equal(false);
  });

  it('an AC gets the temperature of a scene, not the default of the mode', async () => {
    const data = { on: 'ON', off: 'OFF', cool20: 'C20', cool24: 'C24', cool26: 'C26', heat22: 'H22', heat24: 'H24' };
    const config = { pseudoDeviceTemperature: 21, defaultCoolTemperature: 20, defaultHeatTemperature: 24, data };
    const scene = (t, mode, temperature, order) => Promise.all((order ? ['TargetHeatingCoolingState', 'TargetTemperature'] : ['TargetTemperature', 'TargetHeatingCoolingState'])
      .map((c) => t.tap(Characteristic[c], c === 'TargetTemperature' ? temperature : mode)));

    await Promise.all([true, false].flatMap((order) => [
      [config, 2, 26, ['C26']],
      [{ ...config, turnOnWhenOff: true }, 2, 26, ['ON', 'C26']],
      [{ ...config, data: { ...data, cool: 'COOL' } }, 2, 26, ['COOL', 'C26']],
      [{ ...config, replaceAutoMode: 'cool' }, 3, 26, ['C26']],
      [{ ...config, delay: .05 }, 2, 26, ['C26']],
      [config, 0, 26, ['OFF']],
    ].map(async ([c, mode, temperature, codes]) => {
      const t = make(AirCon, c);
      await scene(t, mode, temperature, order);
      await wait(1);
      expect(t.sent(), `${JSON.stringify(c)} ${mode} ${order}`).to.eql(codes);
      expect(t.state.targetTemperature).to.equal(26);
      if (!mode) {return;}
      await scene(t, mode, 24, order);         // the same mode, another temperature
      await wait(.7);
      expect(t.sent().at(-1)).to.equal('C24');
      await scene(t, 1, 22, order);            // and another mode
      await wait(.7);
      expect(t.sent().slice(-2)).to.eql(['C24', 'H22']);
      expect(t.state.targetTemperature).to.equal(22);
    })));
  }).timeout(6000);

  it('a mode alone still uses its default temperature', async () => {
    const t = make(AirCon, { pseudoDeviceTemperature: 21, defaultCoolTemperature: 20, data: { off: 'OFF', cool20: 'C20', cool24: 'C24' } });
    await t.tap(Characteristic.TargetTemperature, 24);
    await wait(.05);
    await t.tap(Characteristic.TargetHeatingCoolingState, 2);
    await wait(.4);
    expect(t.sent()).to.eql(['C20']);
    expect(t.state.targetTemperature).to.equal(20);
  });

  it('a heater-cooler turned off while it is just going on stays off', async () => {
    const { tap, sent, state } = make(Heater, heater);
    await tap(Characteristic.Active, 1);
    await wait(.1);
    await tap(Characteristic.Active, 0);
    await wait(1.2);
    expect(sent()).to.eql(['CON', 'COFF']);
    expect([state.active, state.currentHeaterCoolerState]).to.eql([0, 0]);
  });

  it('"on" twice, and the first one fails: the second decides', async () => {
    for (const second of [true, false]) {
      const { tap, device, state, shows } = make(Switch, { data: power, allowResend: true });
      const answers = [false, second];
      device.sendData = async () => {
        const answer = answers.shift();
        await wait(answers.length ? .03 : .06);
        return answer;
      };
      await Promise.all([tap(Characteristic.On, true), tap(Characteristic.On, true)]);
      await wait(.12);
      expect([Boolean(state.switchState), shows(Characteristic.On)]).to.eql([second, second]);
    }
  });

  it('a heater-cooler turned on twice still gets its pause, and shows off if "on" fails', async () => {
    for (const fails of [false, true]) {
      const { tap, sent, device, state } = make(Heater, heater);
      device.failSends = fails;
      await tap(Characteristic.Active, 1);
      await tap(Characteristic.Active, 1);
      await wait(.1);
      expect(sent()).to.eql(['CON']);
      await wait(1.1);
      expect(sent()).to.eql(fails ? ['CON'] : ['CON', 'C24-100']);
      expect(state.active).to.equal(fails ? 0 : 1);
    }
  }).timeout(5000);

  it('a stateless switch tapped twice sends twice', async () => {
    const { tap, sent, device } = make(Switch, { data: 'CODE', stateless: true });
    const send = device.sendData.bind(device);
    device.sendData = async (...args) => {await wait(.05); return send(...args);};
    await tap(Characteristic.On, true);
    await tap(Characteristic.On, true);
    await wait(.2);
    expect(sent()).to.eql(['CODE', 'CODE']);
  });

  it('the older switches can be stateless too', async () => {
    for (const [Type, config] of [[SwitchMulti, { data: ['A', 'B'], interval: .01 }], [SwitchMultiRepeat, { data: [{ data: 'A' }, { data: 'B' }], interval: .01 }], [SwitchRepeat, { data: 'A', sendCount: 2, interval: .01 }]]) {
      const { tap, state, shows, sent } = make(Type, { ...config, stateless: true });
      await tap(Characteristic.On, true);
      await wait(.1);
      expect(sent().length, Type.name).to.equal(2);
      expect([state.switchState, shows(Characteristic.On)], Type.name).to.eql([false, false]);
    }
  });

  it('a long "delay" still answers HomeKit in time, and the code goes out', async () => {
    const Base = require('../base/accessory');
    const limit = Base.CONFIRM_LIMIT;
    Base.CONFIRM_LIMIT = .1;
    try {
      for (const [Type, config, char] of [[Switch, { data: power }, 'On'], [Lock, lock, 'LockTargetState']]) {
        const { tap, sent } = make(Type, { ...config, delay: .3 });
        const start = Date.now();
        expect(await tap(Characteristic[char], 1)).to.equal('ok');
        expect(Date.now() - start).to.be.below(200);
        await wait(.4);
        expect(sent().length).to.equal(1);
      }
    } finally {Base.CONFIRM_LIMIT = limit;}
  });
});

describe('what if there is no code for it', () => {
  failOnBackgroundErrors();

  it('swing, direction, child lock and mode go back instead of pretending', async () => {
    for (const [Type, config, char, key] of [
      [Fan, { data: power }, 'SwingMode', 'swingMode'], [Fan, { data: power }, 'RotationDirection', 'rotationDirection'], [Fanv1, { data: power }, 'RotationDirection', 'rotationDirection'],
      [Purifier, { data: power }, 'SwingMode', 'swingMode'], [Purifier, { data: power }, 'LockPhysicalControls', 'lockPhysicalControls'], [Purifier, { data: power }, 'TargetAirPurifierState', 'targetState'],
      [Humidifier, { data: { ...power }, noHumidity: true }, 'SwingMode', 'swingMode'], [Humidifier, { data: { ...power }, noHumidity: true }, 'LockPhysicalControls', 'lockPhysicalControls'],
    ]) {
      const { tap, state, sent, logged } = make(Type, config);
      await tap(Characteristic[char], 1);
      await wait(.02);
      expect(sent()).to.eql([]);
      expect(Number(state[key]), `${Type.name} ${char}`).to.equal(0);
      expect(logged(/no code for it/)).to.equal(true);
    }
  });

  it('a switch without an "off" code still goes off', async () => {
    const { tap, state } = make(Switch, { data: { on: 'ON' } });
    await tap(Characteristic.On, true);
    await tap(Characteristic.On, false);
    await wait(.02);
    expect(state.switchState).to.equal(false);
  });

  it('a "replaceAutoMode" that is not cool or heat does not loop', async () => {
    const { tap, logged, sent } = make(AirCon, { ...ac, replaceAutoMode: 'auto' });
    await tap(Characteristic.TargetHeatingCoolingState, 3);
    await wait(.5);
    expect(logged(/replaceAutoMode/)).to.equal(true);
    expect(sent().length).to.be.below(2);
  });

  it('a TV key is "No Response" while its BroadLink is away', async () => {
    const { accessory, device } = make(TV, { data: { ...power, inputs: [{ name: 'A', type: 'hdmi', data: 'A' }], remote: { select: 'SELECT' }, volume: { up: 'UP' } } });
    device.availability = () => 'does not respond';
    const services = accessory.getServices();
    const speaker = services.find((s) => s instanceof Service.TelevisionSpeaker);
    const press = (service, c, v) => service.getCharacteristic(Characteristic[c]).handleSetRequest(v, undefined).then(() => 'ok', (status) => status);
    expect(await press(accessory.serviceManager.service, 'RemoteKey', 8)).to.equal(NO_RESPONSE);
    expect(await press(accessory.serviceManager.service, 'ActiveIdentifier', 0)).to.equal(NO_RESPONSE);
    expect(await press(speaker, 'VolumeSelector', 0)).to.equal(NO_RESPONSE);
  });
});
