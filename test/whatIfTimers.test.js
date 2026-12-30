'use strict';

// What if a timer ends, a reading comes in or a ping answers at an odd moment.

const { expect } = require('chai');
const { make, restart, failOnBackgroundErrors, wait } = require('./helpers/reviewKit');
const type = (name) => require(`../accessories/${name}`);
const [Lock, Garage, Light, Fan, Fanv1, Purifier, Humidifier, AirCon, Heater, Blind, Switch, TV, TemperatureSensor, HumiditySensor] =
  ['lock', 'garageDoorOpener', 'light', 'fan', 'fanv1', 'air-purifier', 'humidifier-dehumidifier', 'aircon', 'heater-cooler', 'windowCovering', 'switch', 'tv', 'temperatureSensor', 'humiditySensor'].map(type);

const power = { on: 'ON', off: 'OFF' };
const fan = { speedSettle: 0, data: { ...power, fanSpeed50: 'F50', fanSpeed100: 'F100' } };
const colour = { onDelay: .02, data: { ...power, hue0: 'RED', hue120: 'GREEN', brightness50: 'B50', brightness100: 'B100' } };
const lock = { lockDuration: .02, unlockDuration: .02, data: { lock: 'LOCK', unlock: 'UNLOCK' } };
const garage = { openDuration: .02, closeDuration: .02, data: { open: 'OPEN', close: 'CLOSE' } };

describe('what if an automatic off or lock comes at a bad moment', () => {
  failOnBackgroundErrors();

  it('the BroadLink is away: it is done as soon as it is back', async () => {
    for (const [Type, config, char, on, codes] of [
      [Switch, { data: power, enableAutoOff: true, onDuration: .1 }, 'On', 1, ['ON', 'OFF']],
      [Fan, { ...fan, enableAutoOff: true, onDuration: .1 }, 'Active', 1, ['ON', 'OFF']],
      [TV, { data: power, enableAutoOff: true, onDuration: .1 }, 'Active', 1, ['ON', 'OFF']],
      [AirCon, { pseudoDeviceTemperature: 21, data: { off: 'OFF', cool16: 'C16' }, enableAutoOff: true, onDuration: 1 }, 'TargetHeatingCoolingState', 2, ['C16', 'OFF']],
      [Lock, { ...lock, autoLockDelay: .1 }, 'LockTargetState', 0, ['UNLOCK', 'LOCK']],
      [Garage, { ...garage, autoCloseDelay: .1 }, 'TargetDoorState', 0, ['OPEN', 'CLOSE']],
    ]) {
      const { tap, sent, device } = make(Type, config);
      await tap(Characteristic[char], on);
      await wait(Type === AirCon ? .3 : .05);
      device.availability = () => 'does not respond';
      await wait(Type === AirCon ? 1 : .2);
      expect(sent(), Type.name).to.eql(codes.slice(0, 1));
      device.availability = () => null;
      await wait(1.2);
      expect(sent(), Type.name).to.eql(codes);
    }
  }).timeout(20000);

  it('the BroadLink goes away while something moves: it still arrives', async () => {
    const cases = [
      [Lock, { ...lock, lockDuration: .1 }, 'LockTargetState', 1, { lockCurrentState: 0, lockTargetState: 0 }, 'lockCurrentState', 'LockCurrentState'],
      [Garage, { ...garage, closeDuration: .1 }, 'TargetDoorState', 1, { doorCurrentState: 0, doorTargetState: 0 }, 'doorCurrentState', 'CurrentDoorState'],
      [Blind, { totalDurationOpen: .1, totalDurationClose: .1, initialDelay: .01, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP' } }, 'TargetPosition', 100, { currentPosition: 0, targetPosition: 0, positionState: 2 }, 'currentPosition', 'CurrentPosition'],
    ];
    for (const [Type, config, target, value, saved, key, current] of cases) {
      const { tap, device, state, shows } = restart(Type, config, saved);
      await tap(Characteristic[target], value);
      await wait(.04);
      device.availability = () => 'does not respond';
      await wait(.2);
      expect([state[key], shows(Characteristic[current])], Type.name).to.eql([value, value]);
    }
  });

  it('an automatic lock or close that failed is tried again', async () => {
    for (const [Type, config, char, codes] of [
      [Lock, { ...lock, autoLockDelay: .1 }, 'LockTargetState', ['UNLOCK', 'LOCK', 'LOCK']],
      [Garage, { ...garage, autoCloseDelay: .1 }, 'TargetDoorState', ['OPEN', 'CLOSE', 'CLOSE']],
    ]) {
      const { tap, sent, device, shows } = make(Type, config);
      device.failSends = [codes[1]];
      await tap(Characteristic[char], 0);
      await wait(.17);
      device.failSends = false;
      expect(sent()).to.eql(codes.slice(0, 2));
      await wait(.2);
      expect(sent()).to.eql(codes);
      expect(shows(Characteristic[char])).to.equal(1);
    }
  });

  it('a failed "lock" by hand does not stop or double the automatic one', async () => {
    const { tap, sent, device } = make(Lock, { ...lock, autoLockDelay: .2 });
    await tap(Characteristic.LockTargetState, 0);
    await wait(.05);
    device.failSends = true;
    await tap(Characteristic.LockTargetState, 1);
    device.failSends = false;
    await wait(.5);
    expect(sent()).to.eql(['UNLOCK', 'LOCK', 'LOCK']);
  });

  it('changing the speed or colour of a device that is on keeps its automatic off', async () => {
    for (const [Type, config, char, on, changes] of [
      [Fan, fan, 'Active', 1, [['RotationSpeed', 49]]],
      [Fan, fan, 'Active', 1, [['RotationSpeed', 50], ['RotationSpeed', 51]]],
      [Fan, { data: power, speedSettle: 0 }, 'Active', 1, [['RotationSpeed', 50]]],
      [Purifier, fan, 'Active', 1, [['RotationSpeed', 50], ['RotationSpeed', 51]]],
      [Light, colour, 'On', true, [['Hue', 120]]],
      [Light, colour, 'On', true, [['Brightness', 50], ['Brightness', 50]]],
    ]) {
      const { tap, sent } = make(Type, { ...config, enableAutoOff: true, onDuration: .25 });
      await tap(Characteristic[char], on);
      await wait(.08);
      for (const [c, v] of changes) {
        await tap(Characteristic[c], v);
        await wait(.02);
      }
      await wait(.4);
      expect(sent().at(-1), `${Type.name} ${changes}`).to.equal('OFF');
    }
  }).timeout(6000);

  it('a failed speed, brightness or colour keeps it too', async () => {
    for (const [Type, config, char, on, change, code] of [
      [Fan, fan, 'Active', 1, ['RotationSpeed', 50], 'F50'],
      [Light, colour, 'On', true, ['Brightness', 50], 'B50'],
      [Light, colour, 'On', true, ['Hue', 120], 'GREEN'],
    ]) {
      const { tap, sent, device } = make(Type, { ...config, enableAutoOff: true, onDuration: .25 });
      device.failSends = [code];
      await tap(Characteristic[char], on);
      await wait(.08);
      await tap(Characteristic[change[0]], change[1]);
      await wait(.45);
      expect(sent().at(-1), `${Type.name} ${change}`).to.equal('OFF');
    }
  }).timeout(6000);

  it('the old names "disableAutomaticOff/On" work for a fan as for a switch', async () => {
    for (const Type of [Fan, Fanv1, Switch, TV]) {
      const { tap, sent } = make(Type, { ...fan, disableAutomaticOff: false, onDuration: .1 });
      await tap(Type === Fan || Type === TV ? Characteristic.Active : Characteristic.On, 1);
      await wait(.25);
      expect(sent(), Type.name).to.eql(['ON', 'OFF']);
    }
  });
});

describe('what if a ping finds the device on or off', () => {
  failOnBackgroundErrors();

  it('codes are only sent for a change, even with "allowResend"', async () => {
    for (const [Type, saved] of [[Switch, { switchState: true }], [TV, { switchState: 1 }], [Fan, { switchState: 1, fanSpeed: 50 }]]) {
      const { accessory, sent } = restart(Type, { ...fan, allowResend: true, pingGrace: .05 }, saved);
      accessory.stateChangeInProgress = false;
      accessory.pingCallback(true);
      await wait(.02);
      expect(sent(), Type.name).to.eql([]);
      accessory.stateChangeInProgress = false;
      accessory.pingCallback(false);
      await wait(.02);
      expect(sent(), Type.name).to.eql(['OFF']);
    }
  });

  it('the grace time counts from the last tap', async () => {
    for (const [Type, char] of [[Switch, 'On'], [TV, 'Active'], [Fan, 'Active']]) {
      const { tap, accessory, state } = make(Type, { ...fan, pingIPAddressStateOnly: true, pingGrace: .2 });
      await tap(Characteristic[char], 0);
      await tap(Characteristic[char], 1);
      await tap(Characteristic[char], 0);
      await wait(.15);
      await tap(Characteristic[char], 1);
      await wait(.1);
      accessory.pingCallback(false); // still starting up
      expect(Number(state.switchState), Type.name).to.equal(1);
      await wait(.15);
      accessory.pingCallback(false);
      expect(Number(state.switchState), Type.name).to.equal(0);
    }
  });

  it('it goes on after a colour change and with a grace of 0', async () => {
    const light = restart(Light, { ...colour, pingIPAddressStateOnly: true, pingGrace: .05 }, { switchState: true, brightness: 100 });
    await light.tap(Characteristic.Hue, 120);
    await wait(.15);
    light.accessory.pingCallback(false);
    expect(light.state.switchState).to.equal(false);

    const none = make(Switch, { data: power, pingIPAddressStateOnly: true, pingGrace: 0 });
    await none.tap(Characteristic.On, true);
    await wait(.02);
    none.accessory.pingCallback(false);
    expect(none.state.switchState).to.equal(false);
  });
});

describe('what if a sensor reports over MQTT', () => {
  failOnBackgroundErrors();
  const mqtt = (accessory) => Object.assign(accessory, { mqttValues: {}, mqttValuesTemp: {}, mqttClient: { connected: true } });

  it('HomeKit gets it at once, not at the next check', async () => {
    for (const [Type, config, id, char] of [
      [TemperatureSensor, {}, 'temperature', 'CurrentTemperature'],
      [AirCon, { data: { off: 'OFF' } }, 'temperature', 'CurrentTemperature'],
      [Heater, { data: { cool: { on: 'CON', off: 'COFF' } } }, 'temperature', 'CurrentTemperature'],
      [HumiditySensor, {}, 'humidity', 'CurrentRelativeHumidity'],
      [Humidifier, { data: { ...power } }, 'humidity', 'CurrentRelativeHumidity'],
    ]) {
      const { accessory, shows } = make(Type, { ...config, mqttURL: 'mqtt://test.invalid' });
      mqtt(accessory).onMQTTMessage(id, Buffer.from('23'));
      await wait(.02);
      expect(shows(Characteristic[char]), Type.name).to.equal(23);
      accessory.onMQTTMessage('unknown', Buffer.from(JSON.stringify({ [id]: 24 })));
      await wait(.02);
      expect(shows(Characteristic[char]), Type.name).to.equal(24);
    }
  });

  it('an AC cools and a humidifier starts on it', async () => {
    const ac = make(AirCon, { data: { off: 'OFF', cool16: 'C16' }, autoCoolTemperature: 25, mqttURL: 'mqtt://test.invalid' });
    mqtt(ac.accessory).onMQTTMessage('temperature', Buffer.from('27'));
    await wait(.4);
    expect(ac.sent()).to.eql(['C16']);

    const humidifier = restart(Humidifier, { speedSettle: 0, data: { ...power, targetStateHumidifier: 'HUMIDIFY', fanOnly: 'FAN' }, mqttURL: 'mqtt://test.invalid' },
      { switchState: 1, targetState: 1, HumidifierThreshold: 50, currentHumidity: 60, currentState: 1 });
    mqtt(humidifier.accessory).onMQTTMessage('humidity', Buffer.from('40'));
    await wait(.05);
    expect(humidifier.sent()).to.eql(['HUMIDIFY']);
  });

  it('a sensor on the BroadLink is read again by itself', async () => {
    for (const [Type, config, char, reading] of [
      [TemperatureSensor, { temperatureUpdateFrequency: .1 }, 'CurrentTemperature', [22, 50]],
      [Heater, { temperatureUpdateFrequency: .1, data: { cool: { on: 'CON', off: 'COFF' } } }, 'CurrentTemperature', [22, 50]],
      [HumiditySensor, { humidityUpdateFrequency: .1 }, 'CurrentRelativeHumidity', [22, 50]],
    ]) {
      const { device } = make(Switch, { data: power });
      const listeners = [];
      device.on = (_, cb) => listeners.push(cb);
      device.checkTemperature = () => {listeners.forEach((cb) => cb(...reading));};
      const { shows, accessory } = make(Type, { ...config, isUnitTest: false, pingFrequency: 1 }, { device });
      await wait(.25);
      expect(shows(Characteristic[char]), Type.name).to.equal(char === 'CurrentTemperature' ? 22 : 50);
      expect(Boolean(accessory)).to.equal(true);
    }
  });

  it('a 1-wire sensor has no humidity to show', () => {
    for (const Type of [AirCon, TemperatureSensor]) {
      const { accessory } = make(Type, { data: { off: 'OFF' }, w1DeviceID: '28-000000000000' });
      expect(accessory.config.noHumidity).to.equal(true);
    }
  });
});

describe('what if a humidifier or fan is used for the first time', () => {
  failOnBackgroundErrors();
  const data = { ...power, targetStateHumidifier: 'HUMIDIFY', targetStateDehumidifier: 'DEHUMIDIFY' };

  it('a new humidifier stays on when turned on', async () => {
    const { tap, sent, state } = make(Humidifier, { data: { ...data, fanOnly: 'FAN' }, speedSettle: 0 });
    await tap(Characteristic.Active, 1);
    await wait(.05);
    expect(sent()[0]).to.equal('ON');
    expect(Number(state.switchState)).to.equal(1);
  });

  it('its first mode is the one Home shows', async () => {
    const auto = make(Humidifier, { data: { ...data, fanOnly: 'FAN' }, speedSettle: 0 });
    auto.state.currentHumidity = 30;
    auto.state.HumidifierThreshold = 40;
    auto.state.DehumidifierThreshold = 60;
    await auto.tap(Characteristic.Active, 1);
    await wait(.05);
    expect(auto.sent()).to.eql(['ON', 'HUMIDIFY']);
    expect(make(Humidifier, { data: { ...data }, humidifierOnly: true }).state.targetState).to.equal(1);
    expect(make(Humidifier, { data: { ...data }, deHumidifierOnly: true }).state.targetState).to.equal(2);
  });

  it('one without a "fanOnly" code goes on again after a pause', async () => {
    const { accessory, sent } = restart(Humidifier, { data: { ...data }, speedSettle: 0 }, { switchState: 1, targetState: 1, HumidifierThreshold: 50, currentHumidity: 40, currentState: 2 });
    for (const humidity of [60, 40]) {
      accessory.getCurrentHumidity(() => {});
      accessory.onHumidity(20, humidity);
      await wait(.05);
    }
    expect(sent()).to.eql(['OFF', 'ON', 'HUMIDIFY']);
  });

  it('a fan with one speed button counts from the speed Home shows', async () => {
    const cycle = { data: { ...power, fanSpeed: 'NEXT' }, speedCycle: true, speedSteps: 3, speedSettle: 0 };
    const up = restart(Fan, cycle, { switchState: 1, fanSpeed: 33 });
    await up.tap(Characteristic.RotationSpeed, 99);
    await wait(.05);
    expect(up.sent()).to.eql(['NEXT', 'NEXT']);
    const down = restart(Fan, cycle, { switchState: 1, fanSpeed: 66 });
    await down.tap(Characteristic.RotationSpeed, 33);
    await wait(.05);
    expect(down.sent()).to.eql(['NEXT', 'NEXT']);
  });
});
