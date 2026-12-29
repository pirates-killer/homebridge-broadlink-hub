const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const { make, failOnBackgroundErrors, wait, NO_RESPONSE } = require('./helpers/reviewKit');
const { parseReadingFile, parseW1 } = require('../helpers/readings');
const learnData = require('../helpers/learnData');
const learnRFData = require('../helpers/learnRFData');
const A = require('../accessories');

// No reading is not 0 degrees: keep the last one, and never heat, cool or humidify because of it.

const OFFLINE = { mqttURL: 'mqtt://127.0.0.1:1', mqttTopic: 't' };
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-brm-reading-')), 'reading.txt');
const MISSING = `${file}.missing`;

describe('readings: files', () => {
  failOnBackgroundErrors();

  it('a number, also negative', () => {
    expect(parseReadingFile('23.5\n')).to.deep.equal({ plain: 23.5 });
    expect(parseReadingFile('-5')).to.deep.equal({ plain: -5 });
  });
  it('key:value lines', () => {
    expect(parseReadingFile('temperature:-1.5\r\nhumidity:48\r\nbattery:91\r\n')).to.deep.equal({ temperature: -1.5, humidity: 48, battery: 91 });
  });
  it('nothing usable is undefined, not 0', () => {
    for (const text of [undefined, '', 'unavailable', 'temperature:', 'temperature:nan']) {
      const r = parseReadingFile(text);
      expect(r.plain ?? r.temperature).to.equal(undefined);
    }
  });
  it('1-Wire, also below zero', () => {
    expect(parseW1('72 01 : crc=57 YES\n72 01 t=23125')).to.equal(23.125);
    expect(parseW1('aa ff : crc=57 YES\naa ff t=-1250')).to.equal(-1.25);
    expect(parseW1(undefined)).to.equal(undefined);
  });
});

describe('readings: air conditioner', () => {
  failOnBackgroundErrors();

  const heating = { autoHeatTemperature: 18, minimumAutoOnOffDuration: 0.1, data: { off: 'OFF', temperature30: 'T30' } };

  for (const [what, source] of [['the MQTT broker is offline', OFFLINE], ['"mqttTopic" is missing', { mqttURL: OFFLINE.mqttURL }], ['the file is missing', { temperatureFilePath: MISSING }]]) {
    it(`${what}: keeps the last temperature and doesn't heat`, async () => {
      const t = make(A.AirCon, { ...heating, ...source });
      t.state.currentTemperature = 24;
      expect(await t.read(Characteristic.CurrentTemperature)).to.equal(24);
      await wait(0.05);
      expect(t.sent()).to.deep.equal([]);
      expect(t.state.currentTemperature).to.equal(24);
      t.accessory.mqttClient?.end(true);
    });
  }

  it("a message that isn't a number doesn't heat either", async () => {
    const t = make(A.AirCon, { ...heating, ...OFFLINE });
    t.state.currentTemperature = 24;
    t.accessory.temperatureCallbackQueue = { a: () => {} };
    t.accessory.onMQTTMessage('temperature', Buffer.from('unavailable'));
    await wait(0.05);
    expect(t.state.currentTemperature).to.equal(24);
    expect(t.sent()).to.deep.equal([]);
    t.accessory.mqttClient.end(true);
  });

  const reading = async (t, value) => {
    t.accessory.temperatureCallbackQueue = { a: () => {} };
    t.accessory.onTemperature(value);
    await wait(0.02);
  };

  it('a real 0 degrees does heat', async () => {
    const t = make(A.AirCon, heating);
    await reading(t, 0);
    expect(t.sent()).to.deep.equal(['T30']);
  });

  it('automatic heating turns off again, and turning it off by hand is safe', async () => {
    const t = make(A.AirCon, heating);
    await reading(t, 15);
    await wait(0.12);
    await reading(t, 21); // used to stop Homebridge
    expect(t.sent()).to.deep.equal(['T30', 'OFF']);
    await reading(t, 15); // paused for minimumAutoOnOffDuration
    expect(t.sent()).to.have.length(2);
    await wait(0.12);
    await reading(t, 15);
    await t.tap(Characteristic.TargetHeatingCoolingState, 0); // so did this
    await wait(0.05);
    expect(t.sent()).to.deep.equal(['T30', 'OFF', 'T30', 'OFF']);
  });

  it('reads a negative temperature from a file', async () => {
    fs.writeFileSync(file, '-5');
    const t = make(A.AirCon, { temperatureFilePath: file, data: { off: 'OFF' } });
    expect(await t.read(Characteristic.CurrentTemperature)).to.equal(-5);
  });
});

describe('readings: other accessories', () => {
  failOnBackgroundErrors();

  it('heater-cooler: a missing file or broker keeps the last temperature', async () => {
    for (const source of [{ temperatureFilePath: MISSING }, OFFLINE]) {
      const t = make(A.HeaterCooler, { ...source, data: { heat: { on: 'ON', off: 'OFF' } } });
      t.state.currentTemperature = 21;
      expect(await t.read(Characteristic.CurrentTemperature)).to.equal(21);
      t.accessory.mqttClient?.end(true);
    }
  });

  const humidifier = (config) => {
    const t = make(A.HumidifierDehumidifier, { data: { on: 'ON', off: 'OFF', targetStateHumidifier: 'HUMIDIFY' }, ...config });
    Object.assign(t.state, { switchState: 1, targetState: 1, HumidifierThreshold: 40, currentHumidity: 60, currentState: 1 });
    return t;
  };

  it("humidifier: a missing file or broker doesn't start humidifying", async () => {
    for (const source of [{ humidityFilePath: MISSING }, OFFLINE]) {
      const t = humidifier(source);
      expect(await t.read(Characteristic.CurrentRelativeHumidity)).to.equal(60);
      await wait(0.05);
      expect(t.sent()).to.deep.equal([]);
      t.accessory.mqttClient?.end(true);
    }
  });

  it('humidifier: power first, then the mode; an unconfirmed mode is tried again', async () => {
    const t = humidifier({});
    Object.assign(t.state, { switchState: 0, currentHumidity: 20, currentState: 0 });
    t.device.failSends = ['HUMIDIFY'];
    await t.tap(Characteristic.Active, 1);
    await wait(0.02);
    expect(t.sent()).to.deep.equal(['ON', 'HUMIDIFY']);
    expect(t.state.currentState).to.equal(0);
  });

  it('a sensor without any reading says "No Response" instead of 0', async () => {
    for (const [Type, c, source] of [[A.TemperatureSensor, 'CurrentTemperature', { temperatureFilePath: MISSING }], [A.HumiditySensor, 'CurrentRelativeHumidity', { humidityFilePath: MISSING }]]) {
      const t = make(Type, { data: {}, ...source });
      expect(await t.read(Characteristic[c])).to.deep.equal({ status: NO_RESPONSE });
    }
  });
});

describe('learning without a device', () => {
  failOnBackgroundErrors();

  it('answers HomeKit with an error instead of leaving it waiting', () => {
    for (const learn of [learnData, learnRFData]) {
      let error;
      learn.start('192.0.2.1', (err) => {error = err;}, () => {}, () => {});
      expect(error).to.be.an('error');
    }
  });
});
