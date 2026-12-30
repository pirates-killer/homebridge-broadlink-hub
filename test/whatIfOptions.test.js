'use strict';

// What if an option is used: every option of every accessory type, and what it does together with
// a restart, an unlucky moment or another option. The last test fails for an option nobody tests.

const { expect } = require('chai');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { make, restart, failOnBackgroundErrors, wait } = require('./helpers/reviewKit');
const { getAccessories } = require('./helpers/setup');
const type = (name) => require(`../accessories/${name}`);
const [Lock, Light, Fan, Fanv1, Purifier, Humidifier, AirCon, Heater, Blind, Switch, TV, SwitchRepeat, TemperatureSensor, HumiditySensor, LearnCode] =
  ['lock', 'light', 'fan', 'fanv1', 'air-purifier', 'humidifier-dehumidifier', 'aircon', 'heater-cooler', 'windowCovering', 'switch', 'tv', 'switchRepeat', 'temperatureSensor', 'humiditySensor', 'learnCode'].map(type);

const power = { on: 'ON', off: 'OFF' };
const has = (t, name) => t.accessory.serviceManager.service.characteristics.some((c) => c instanceof Characteristic[name]);

describe('what if: blinds', () => {
  failOnBackgroundErrors();

  /** A blind that really moves: what the codes do to it, second by second. */
  const real = (config, saved = { currentPosition: 0, targetPosition: 0, positionState: 2 }) => {
    const t = restart(Blind, { totalDurationOpen: 1.2, totalDurationClose: 1.5, initialDelay: .01, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP' }, ...config }, saved);
    let position = saved.currentPosition;
    let speed = 0;
    let since = Date.now();
    const now = () => Math.max(0, Math.min(100, position + speed * (Date.now() - since) / 1000));
    const send = t.device.sendData.bind(t.device);
    t.device.sendData = (buffer, debug, code) => {
      const ok = send(buffer, debug, code);
      if (ok === false) {return false;}
      position = now();
      since = Date.now();
      speed = code === 'OPEN' ? 100 / 1.2 : code === 'CLOSE' ? -100 / 1.5 : 0;
      return true;
    };
    return { ...t, now, to: (value) => t.tap(Characteristic.TargetPosition, value), at: () => t.shows(Characteristic.CurrentPosition), moves: () => t.shows(Characteristic.PositionState) !== 2 };
  };
  const near = (a, b, why) => expect(Math.abs(a - b), `${why}: ${a} and ${b}`).to.be.below(9);

  it('it stops where Home says, on the way up, down and in between', async () => {
    const t = real({});
    await t.to(50);
    await wait(.03);
    expect(t.moves()).to.equal(true);
    await wait(.9);
    near(t.now(), 50, 'half open');
    await t.to(90);
    await wait(.8);
    near(t.now(), 90, 'up');
    await t.to(60);
    await wait(.8);
    near(t.now(), 60, 'down');
    expect([t.at(), t.moves()]).to.eql([60, false]);
    expect(t.sent()).to.eql(['OPEN', 'STOP', 'OPEN', 'STOP', 'CLOSE', 'STOP']);
  }).timeout(6000);

  it('it turns round halfway, and stops where the last tap says', async () => {
    const t = real({});
    await t.to(100);
    await wait(.75);
    await t.to(20);
    await wait(1.2);
    near(t.now(), 20, 'after turning round');
    expect([t.at(), t.moves()]).to.eql([20, false]);
  }).timeout(6000);

  it('several taps while the slider moves: only the last counts', async () => {
    const t = real({ initialDelay: .03 });
    for (const value of [10, 30, 70, 40]) {await t.to(value);}
    await wait(.8);
    expect(t.sent()).to.eql(['OPEN', 'STOP']);
    near(t.now(), 40, 'the last one');
  });

  it('at the ends it only gets "stop" with "sendStopAt0" and "sendStopAt100"', async () => {
    await Promise.all([[{}, ['OPEN', 'CLOSE']], [{ sendStopAt0: true, sendStopAt100: true }, ['OPEN', 'STOP', 'CLOSE', 'STOP']],
      [{ data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP', openCompletely: 'UP', closeCompletely: 'DOWN' } }, ['UP', 'DOWN']]].map(async ([config, codes]) => {
      const t = real(config);
      await t.to(100);
      await wait(1.5);
      await t.to(0);
      await wait(1.9);
      expect(t.sent()).to.eql(codes);
      expect([t.at(), t.moves()]).to.eql([0, false]);
    }));
  }).timeout(8000);
});

describe('what if: air conditioner options', () => {
  failOnBackgroundErrors();
  const data = { on: 'ON', off: 'OFF', cool16: 'C16', cool20: 'C20', cool24: 'C24', heat20: 'H20', heat30: 'H30', auto20: 'A20', temperature16: 'T16', temperature30: 'T30' };
  const ac = (config, saved) => (saved ? restart(AirCon, { pseudoDeviceTemperature: 21, data, ...config }, saved) : make(AirCon, { pseudoDeviceTemperature: 21, data, ...config }));
  const COOLING = { currentHeatingCoolingState: 2, targetHeatingCoolingState: 2, confirmedMode: 2, targetTemperature: 20, userSpecifiedTargetTemperature: 20 };
  const mode = (t, value) => t.tap(Characteristic.TargetHeatingCoolingState, value).then(() => wait(.02));
  const temperature = (t, value) => t.tap(Characteristic.TargetTemperature, value).then(() => wait(.02));
  const reading = async (t, value) => {
    t.accessory.temperatureCallbackQueue = { a: () => {} };
    t.accessory.onTemperature(value);
    await wait(.03);
  };

  it('a temperature without a code of its own uses the default one', async () => {
    const t = ac({ defaultCoolTemperature: 16, defaultHeatTemperature: 30, heatTemperature: 22 }, COOLING);
    await temperature(t, 18);
    await temperature(t, 27);
    expect(t.sent()).to.eql(['T16', 'T30']);
  });

  it('the same temperature again: sent, but not with "allowResend": false', async () => {
    for (const [config, codes] of [[{}, ['C24', 'C24']], [{ allowResend: false }, ['C24']], [{ preventResendHex: true }, ['C24']]]) {
      const t = ac(config, COOLING);
      await temperature(t, 24);
      await temperature(t, 24);
      expect(t.sent(), JSON.stringify(config)).to.eql(codes);
    }
  });

  it('a temperature while it is off sends nothing, with or without "ignoreTemperatureWhenOff"', async () => {
    for (const config of [{}, { ignoreTemperatureWhenOff: true }, { sendTemperatureOnlyWhenOff: true }]) {
      const t = ac(config);
      await temperature(t, 24);
      expect(t.sent()).to.eql([]);
      expect([t.state.targetHeatingCoolingState, t.state.targetTemperature]).to.eql([0, 24]);
    }
  });

  it('"offDryMode" replaces "off" only after cooling', async () => {
    const t = ac({ data: { ...data, offDryMode: 'DRY' }, defaultCoolTemperature: 20 });
    await mode(t, 2);
    await mode(t, 0);
    await mode(t, 1);
    await mode(t, 0);
    expect(t.sent()).to.eql(['C20', 'DRY', 'H30', 'OFF']);
  });

  it('"sendOnWhenOff" is the old name of "turnOnWhenOff"', async () => {
    const t = ac({ sendOnWhenOff: true, defaultCoolTemperature: 20 });
    await mode(t, 2);
    await wait(.35);
    expect(t.sent()).to.eql(['ON', 'C20']);
  });

  it('"heatOnly" and "coolOnly" offer only that mode; "units" is only for display', async () => {
    const modes = (t) => t.accessory.serviceManager.getCharacteristic(Characteristic.TargetHeatingCoolingState).props.validValues;
    expect(modes(ac({ heatOnly: true }))).to.eql([0, 1]);
    expect(modes(ac({ coolOnly: true }))).to.eql([0, 2]);
    expect(await ac({ units: 'F' }).read(Characteristic.TemperatureDisplayUnits)).to.equal(1);
    expect(await ac({}).read(Characteristic.TemperatureDisplayUnits)).to.equal(0);
  });

  it('automatic heating and cooling: the pause, the switch and the off', async () => {
    for (const names of [{ autoSwitchName: 'Auto', minimumAutoOnOffDuration: .1 }, { autoSwitch: 'Auto', autoMinimumDuration: .1 }]) {
      const t = ac({ autoHeatTemperature: 18, autoCoolTemperature: 27, defaultCoolTemperature: 20, ...names });
      const auto = make(Switch, { data: power });
      auto.accessory.name = 'Auto';
      t.accessory.updateAccessories([auto.accessory]);

      await reading(t, 30);                      // the switch is off
      expect(t.sent()).to.eql([]);
      auto.state.switchState = true;
      await reading(t, 30);
      expect(t.sent()).to.eql(['C20']);
      await reading(t, 22);                      // too soon
      expect(t.sent()).to.eql(['C20']);
      await wait(.12);
      await reading(t, 22);
      expect(t.sent()).to.eql(['C20', 'OFF']);
      await wait(.12);
      await reading(t, 10);
      expect(t.sent()).to.eql(['C20', 'OFF', 'H30']);
    }
  });

  it('automatic heating that could not be sent is tried at a later reading', async () => {
    const t = ac({ autoHeatTemperature: 18, minimumAutoOnOffDuration: .1 });
    t.device.failSends = true;
    await reading(t, 10);
    expect(t.state.targetHeatingCoolingState).to.equal(0);
    t.device.failSends = false;
    await wait(.12);
    await reading(t, 10);
    expect(t.state.targetHeatingCoolingState).to.equal(1);
  });

  it('one button for on and off: "off" while it is off would turn it on', async () => {
    const t = ac({ data: { ...data, on: 'POWER', off: 'POWER' } });
    await mode(t, 0);
    expect(t.sent()).to.eql([]);
    const h = make(Heater, { defaultNowTemperature: 21, data: { heat: { on: 'POWER', off: 'POWER' } } });
    await h.tap(Characteristic.Active, 0);
    await wait(.02);
    expect(h.sent()).to.eql([]);
    await h.tap(Characteristic.Active, 1);
    await h.tap(Characteristic.Active, 0);
    await wait(.02);
    expect(h.sent()).to.eql(['POWER', 'POWER']);
  });
});

describe('what if: options of the fan and its relatives', () => {
  failOnBackgroundErrors();
  const data = { ...power, fanSpeed50: 'F50', fanSpeed100: 'F100', swingToggle: 'SWING' };

  it('controls that are hidden are not there', () => {
    for (const Type of [Fan, Purifier, Humidifier]) {
      const all = make(Type, { data: { ...data } });
      expect([has(all, 'SwingMode')].concat(Type === Humidifier ? [] : [has(all, 'RotationDirection') || Type === Purifier]), Type.name).to.not.include(false);
      expect(has(make(Type, { data: { ...data }, showSwingMode: false }), 'SwingMode')).to.equal(false);
      expect(has(make(Type, { data: { ...data }, hideSwingMode: true }), 'SwingMode')).to.equal(false);
      if (Type !== Fan) {
        expect(has(all, 'LockPhysicalControls')).to.equal(true);
        expect(has(make(Type, { data: { ...data }, showLockPhysicalControls: false }), 'LockPhysicalControls')).to.equal(false);
      }
    }
    for (const Type of [Fan, Fanv1]) {
      expect(has(make(Type, { data }), 'RotationDirection')).to.equal(true);
      expect(has(make(Type, { data, showRotationDirection: false }), 'RotationDirection')).to.equal(false);
      expect(has(make(Type, { data, hideRotationDirection: true }), 'RotationDirection')).to.equal(false);
    }
  });

  it('"stepSize" and "speedSteps" set the slider, for every kind of fan', () => {
    const step = (t) => t.accessory.serviceManager.getCharacteristic(Characteristic.RotationSpeed).props.minStep;
    for (const Type of [Fan, Fanv1, Purifier, Humidifier]) {
      expect(step(make(Type, { data: { ...data }, stepSize: 25 })), Type.name).to.equal(25);
      expect(step(make(Type, { data: { ...data }, speedSteps: 3 })), Type.name).to.equal(33);
      expect(step(make(Type, { data: { ...data }, stepSize: 1000 })), Type.name).to.equal(1);
    }
  });

  it('"alwaysResetToDefaults" shows the default speed after "off", and sends nothing for it', async () => {
    for (const [config, speed] of [[{ defaultFanSpeed: 50 }, 50], [{ speedSteps: 4, defaultSpeedStep: 2 }, 50], [{}, 100]]) {
      const t = restart(Fan, { data, speedSettle: .02, alwaysResetToDefaults: true, ...config }, { switchState: 1, fanSpeed: 25 });
      await t.tap(Characteristic.Active, 0);
      await wait(.1);
      expect(t.shows(Characteristic.RotationSpeed)).to.equal(speed);
      await t.tap(Characteristic.Active, 1);
      await wait(.1);
      expect(t.sent()).to.eql(['OFF', 'ON']);
    }
  });

  it('"defaultSpeedStep" is where a one-button fan starts counting', async () => {
    const t = make(Fan, { data: { ...power, fanSpeed: 'NEXT' }, speedCycle: true, speedSteps: 3, defaultSpeedStep: 1, speedSettle: 0 });
    await t.tap(Characteristic.Active, 1);
    await wait(.02);
    await t.tap(Characteristic.RotationSpeed, 99);
    await wait(.02);
    expect(t.sent()).to.eql(['ON', 'NEXT', 'NEXT']);
  });

  it('a humidifier: "threshold" changes nothing, a limit while off is only saved', async () => {
    const t = make(Humidifier, { data: { ...data, targetStateHumidifier: 'HUMIDIFY' }, threshold: 9 });
    t.state.currentHumidity = 30;
    await t.tap(Characteristic.RelativeHumidityHumidifierThreshold, 50);
    await wait(.02);
    expect(t.sent()).to.eql([]);
    expect(t.state.currentState || 0).to.equal(0);
  });

  it('a humidifier without readings has no "auto"', () => {
    const t = make(Humidifier, { data: { ...data, targetStateDehumidifier: 'DRY' }, noHumidity: true });
    expect(t.accessory.serviceManager.getCharacteristic(Characteristic.TargetHumidifierDehumidifierState).props.validValues).to.eql([1, 2]);
    expect(t.state.targetState).to.equal(2);
  });
});

describe('what if: other options', () => {
  failOnBackgroundErrors();

  it('the old names "disableAutomaticOn" and "lockUnlockDuration"', async () => {
    const t = make(Switch, { data: power, disableAutomaticOn: false, offDuration: .05 });
    await t.tap(Characteristic.On, true);
    await t.tap(Characteristic.On, false);
    await wait(.12);
    expect(t.sent()).to.eql(['ON', 'OFF', 'ON']);

    const lock = make(Lock, { data: { lock: 'LOCK', unlock: 'UNLOCK' }, lockUnlockDuration: .1 }, { saved: { lockCurrentState: 1, lockTargetState: 1 } });
    await lock.tap(Characteristic.LockTargetState, 0);
    await wait(.05);
    expect(lock.state.lockCurrentState).to.equal(1);
    await wait(.1);
    expect(lock.state.lockCurrentState).to.equal(0);
  });

  it('a repeat switch has its own counts for on and off', async () => {
    const t = make(SwitchRepeat, { data: power, onSendCount: 2, offSendCount: 1, sendCount: 5, interval: .01 });
    await t.tap(Characteristic.On, true);
    await wait(.06);
    await t.tap(Characteristic.On, false);
    await wait(.06);
    expect(t.sent()).to.eql(['ON', 'ON', 'OFF']);
  });

  it('"defaultBrightness" and "useLastKnownBrightness" after a restart', async () => {
    const data = { ...power, brightness30: 'B30', brightness60: 'B60', brightness100: 'B100' };
    for (const [config, code] of [[{}, 'B100'], [{ defaultBrightness: 30 }, 'B30'], [{ useLastKnownBrightness: true }, 'B60']]) {
      const t = restart(Light, { data, onDelay: .01, ...config }, { switchState: false, brightness: 60 });
      await t.tap(Characteristic.On, true);
      await wait(.05);
      expect(t.sent()).to.eql(['ON', code]);
    }
  });

  it('TV settings menu ("powerMode") and "subType"', async () => {
    const t = make(TV, { data: { ...power, powerMode: { show: 'SHOW', hide: 'HIDE' } }, subType: 'receiver' });
    for (const value of [0, 1]) {await t.accessory.serviceManager.getCharacteristic(Characteristic.PowerModeSelection).handleSetRequest(value, undefined);}
    await wait(.02);
    expect(t.sent()).to.eql(['SHOW', 'HIDE']);
    expect(t.accessory.config.subType).to.equal('receiver');
  });

  it('a "disabled" accessory is not made', async () => {
    const accessories = await getAccessories({ hideLearnButton: true, hideScanFrequencyButton: true, accessories: [
      { name: 'A', type: 'switch', data: power, isUnitTest: true }, { name: 'B', type: 'switch', data: power, disabled: true, isUnitTest: true }
    ] });
    expect(accessories.map(({ name }) => name)).to.eql(['A']);
  });

  it('"pingUseArp" looks in the ARP table instead of pinging', async () => {
    // This computer answers a ping, but is never in its own ARP table
    const { state, sent } = restart(Switch, { isUnitTest: false, data: power, pingIPAddress: '127.0.0.1', pingUseArp: true, pingFrequency: .05, pingIPAddressStateOnly: true }, { switchState: true });
    await wait(.3);
    expect(state.switchState).to.equal(false);
    expect(sent()).to.eql([]);
  });

  it('"scanFrequency" and "scanRF" learn RF, and say so without a BroadLink', async () => {
    for (const [config, start] of [[{}, 'learnData'], [{ scanFrequency: true }, 'learnRFData'], [{ scanRF: true }, 'learnRFData']]) {
      const learn = require(`../helpers/${start}`);
      const original = learn.start;
      let used = 0;
      learn.start = (host, callback) => {used += 1; callback();};
      try {
        await make(LearnCode, config).tap(Characteristic.On, true);
      } finally {learn.start = original;}
      expect(used, JSON.stringify(config)).to.equal(1);
    }
  });

  it('the MQTT broker gets the user name and password', async () => {
    let connect = '';
    const broker = net.createServer((socket) => {
      socket.on('data', (packet) => {connect += packet.toString('latin1');});
      socket.on('error', () => {});
    });
    await new Promise((resolve) => {broker.listen(0, '127.0.0.1', resolve);});
    const { accessory } = make(TemperatureSensor, { mqttURL: `mqtt://127.0.0.1:${broker.address().port}`, mqttTopic: 'a', mqttUsername: 'someone', mqttPassword: 'secret', mqttStateOnly: true });
    await wait(.2);
    accessory.mqttClient.end(true);
    broker.close();
    expect(connect).to.include('someone').and.to.include('secret');
  });
});

describe('what if: sensor options', () => {
  failOnBackgroundErrors();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-what-if-')), 'reading');
  const mqtt = (t) => Object.assign(t.accessory, { mqttValues: {}, mqttValuesTemp: {}, mqttClient: { connected: true } });

  it('adjustments and Fahrenheit', async () => {
    fs.writeFileSync(file, 'temperature:70\nhumidity:40\n');
    for (const units of ['F', 'f']) {
      const t = make(TemperatureSensor, { temperatureFilePath: file, tempSourceUnits: units, temperatureAdjustment: -2, humidityAdjustment: 5 });
      expect(await t.read(Characteristic.CurrentTemperature)).to.equal(20);
      expect(await t.read(Characteristic.CurrentRelativeHumidity)).to.equal(45);
    }
    const h = make(HumiditySensor, { humidityFilePath: file, humidityAdjustment: -5 });
    expect(await h.read(Characteristic.CurrentRelativeHumidity)).to.equal(35);
  });

  it('"batteryAlerts": low, fine, and before there is a reading', async () => {
    for (const [Type, option, read] of [[TemperatureSensor, 'temperatureFilePath', 'CurrentTemperature'], [HumiditySensor, 'humidityFilePath', 'CurrentRelativeHumidity']]) {
      for (const [battery, low] of [[15, 1], [80, 0]]) {
        fs.writeFileSync(file, `temperature:20\nhumidity:40\nbattery:${battery}\n`);
        const t = make(Type, { [option]: file, batteryAlerts: true });
        await t.read(Characteristic[read]);
        expect([await t.read(Characteristic.BatteryLevel), await t.read(Characteristic.StatusLowBattery)], Type.name).to.eql([battery, low]);
      }
      const fresh = make(Type, { mqttURL: 'mqtt://test.invalid', batteryAlerts: true });
      expect([await fresh.read(Characteristic.BatteryLevel), await fresh.read(Characteristic.StatusLowBattery)]).to.eql([100, 0]);
    }
  });

  it('a topic without a name is a temperature, not also a humidity', async () => {
    const t = make(TemperatureSensor, { mqttURL: 'mqtt://test.invalid' });
    mqtt(t).onMQTTMessage('unknown', Buffer.from('23'));
    expect(await t.read(Characteristic.CurrentTemperature)).to.equal(23);
    expect(await t.read(Characteristic.CurrentRelativeHumidity)).to.equal(0);
  });
});

describe('what if an option has no test', () => {
  it('every option of every type is in one', () => {
    const known = require('../helpers/knownOptions.json');
    const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : f.name.endsWith('.js') ? [path.join(dir, f.name)] : []));
    const tests = files(__dirname).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    // Internal, or nothing to see from here
    const skip = ['_bridge', '_discover', 'w1Device'];

    const options = new Set([...known.platform, ...known.common, ...Object.values(known.types).flat()]);
    const untested = [...options].filter((option) => !skip.includes(option) && !new RegExp(`\\b${option.replace(/NN$/, '')}(\\b|\\d)`).test(tests));
    // How long the first, quick search lasts: test/lateDevice.test.js calls search() with it
    expect(untested.filter((option) => option !== 'deviceDiscoveryTimeout')).to.eql([]);
  });
});
