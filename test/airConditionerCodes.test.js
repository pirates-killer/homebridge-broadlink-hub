const { expect } = require('chai');

const { make, failOnBackgroundErrors, wait } = require('./helpers/reviewKit');
const A = require('../accessories');

const OFF = 0, HEAT = 1, COOL = 2, AUTO = 3;

describe('air conditioner: codes', () => {
  failOnBackgroundErrors();

  const ac = (config) => make(A.AirCon, { pseudoDeviceTemperature: 27, ...config });
  const mode = (t, value) => t.tap(Characteristic.TargetHeatingCoolingState, value).then(() => wait(0.03));
  const target = (t) => t.shows(Characteristic.TargetHeatingCoolingState);
  const current = (t) => t.shows(Characteristic.CurrentHeatingCoolingState);

  for (const [form, code] of [['text (as the settings page saves them)', 'C22'], ['objects', { data: 'C22' }], ['lists', [{ data: 'C22' }]]]) {
    it(`sends codes saved as ${form}`, async () => {
      const t = ac({ defaultCoolTemperature: 22, data: { off: 'OFF', cool22: code, cool23: 'C23' } });
      await mode(t, COOL);
      for (const temperature of [23, 22]) {
        await t.tap(Characteristic.TargetTemperature, temperature);
        await wait(0.01);
      }
      expect(t.sent()).to.deep.equal(['C22', 'C23', 'C22']);
    });
  }

  it('a temperature without a code: logged, goes back, Homebridge keeps running', async () => {
    const t = ac({ defaultCoolTemperature: 22, data: { off: 'OFF', cool22: 'C22' } });
    await mode(t, COOL);
    await t.tap(Characteristic.TargetTemperature, 25);
    await wait(0.03);
    expect(t.sent()).to.deep.equal(['C22']);
    expect(t.shows(Characteristic.TargetTemperature)).to.equal(22);
    expect(t.logged(/no code for 25 degrees in cool mode/)).to.equal(true);
    expect(t.logged(/sentTemperature \(25\)/)).to.equal(false);
  });

  it('a mode without any code goes back to off', async () => {
    const t = ac({ data: { off: 'OFF', cool22: 'C22' } });
    await mode(t, HEAT);
    expect(t.sent()).to.deep.equal([]);
    expect([target(t), current(t)]).to.deep.equal([OFF, OFF]);
  });

  it('still falls back to the default temperature', async () => {
    const t = ac({ defaultCoolTemperature: 20, data: { off: 'OFF', temperature20: 'T20' } });
    await mode(t, COOL);
    await t.tap(Characteristic.TargetTemperature, 21);
    await wait(0.03);
    expect(t.sent()).to.deep.equal(['T20', 'T20']);
    expect(t.shows(Characteristic.TargetTemperature)).to.equal(20);
  });

  it('an unconfirmed "off" keeps showing that it is cooling', async () => {
    const t = ac({ data: { off: 'OFF', cool16: 'C16' } });
    await mode(t, COOL);
    t.device.failSends = true;
    await mode(t, OFF);
    expect([target(t), current(t)]).to.deep.equal([COOL, COOL]);
  });

  it('an unconfirmed "cool" keeps showing off', async () => {
    const t = ac({ data: { off: 'OFF', cool16: 'C16' } });
    t.device.failSends = true;
    await mode(t, COOL);
    expect([target(t), current(t)]).to.deep.equal([OFF, OFF]);
  });

  it('turns on when the room is exactly at the target temperature', async () => {
    const t = ac({ pseudoDeviceTemperature: undefined, preventResendHex: true, defaultCoolTemperature: 24, data: { off: 'OFF', cool24: 'C24' } });
    t.state.currentTemperature = 24;
    await mode(t, COOL);
    expect(t.sent()).to.deep.equal(['C24']);
  });

  it('switches from auto to cool with "preventResendHex", and still skips a repeated mode', async () => {
    const t = ac({ preventResendHex: true, defaultCoolTemperature: 24, data: { off: 'OFF', auto24: 'A24', cool24: 'C24' } });
    await mode(t, AUTO);
    await mode(t, AUTO);
    await mode(t, COOL);
    await mode(t, COOL);
    expect(t.sent()).to.deep.equal(['A24', 'C24']);
    expect([target(t), current(t)]).to.deep.equal([COOL, COOL]);
  });

  it('keeps auto after a restart', () => {
    const t = ac({ data: { off: 'OFF' } });
    const state = { currentHeatingCoolingState: COOL, confirmedMode: AUTO };
    t.accessory.correctReloadedState(state);
    expect(state.targetHeatingCoolingState).to.equal(AUTO);
  });

  it('separate mode codes: mode, then temperature; and a mode without temperature codes works', async () => {
    const t = ac({ data: { off: 'OFF', cool: 'MC', heat: 'MH', temperature16: 'T16' } });
    await mode(t, COOL);
    await wait(0.3);
    expect(t.sent()).to.deep.equal(['MC', 'T16']);
    const only = ac({ data: { off: 'OFF', cool: 'MC' } });
    await mode(only, COOL);
    await wait(0.3);
    expect(only.sent()).to.deep.equal(['MC']);
    expect([target(only), current(only)]).to.deep.equal([COOL, COOL]);
  });

  it('off right after a mode code: no temperature code follows', async () => {
    const t = ac({ data: { off: 'OFF', cool: 'MC', temperature16: 'T16' } });
    await mode(t, COOL);
    await mode(t, OFF);
    await wait(0.3);
    expect(t.sent()).to.deep.equal(['MC', 'OFF']);
    expect([target(t), current(t)]).to.deep.equal([OFF, OFF]);
  });

  it('"turnOnWhenOff" sends on first, once, also with "replaceAutoMode"', async () => {
    const t = ac({ turnOnWhenOff: true, replaceAutoMode: 'cool', data: { on: 'ON', off: 'OFF', cool16: 'C16' } });
    await mode(t, AUTO);
    await wait(0.6);
    expect(t.sent()).to.deep.equal(['ON', 'C16']);
    expect(target(t)).to.equal(COOL);
  });

  it('changing the temperature while off sends nothing', async () => {
    const t = ac({ data: { off: 'OFF', cool20: 'C20' } });
    await t.tap(Characteristic.TargetTemperature, 20);
    expect(t.sent()).to.deep.equal([]);
    expect(t.shows(Characteristic.TargetTemperature)).to.equal(20);
  });

  it('"pseudo-mode" shows its mode; an invalid one is logged', async () => {
    const t = ac({ data: { off: 'OFF', temperature16: { data: 'T16', 'pseudo-mode': 'heat' }, cool20: { data: 'C20', 'pseudo-mode': 'dry' } } });
    await mode(t, COOL);
    expect(current(t)).to.equal(HEAT);
    await t.tap(Characteristic.TargetTemperature, 20);
    await wait(0.02);
    expect(t.logged(/pseudo-mode.*"dry"/)).to.equal(true);
  });

  it('"enableAutoOff" turns it off with one code, and tries again if that fails', async function () {
    this.timeout(5000);
    const t = ac({ enableAutoOff: true, onDuration: 1, data: { off: 'OFF', cool16: 'C16' } });
    t.device.failSends = ['OFF'];
    await mode(t, COOL);
    await wait(1.05);
    expect(t.sent()).to.deep.equal(['C16', 'OFF']);
    expect(current(t)).to.equal(COOL);
    t.device.failSends = false;
    await wait(1.05);
    expect(t.sent()).to.deep.equal(['C16', 'OFF', 'OFF']);
    expect([target(t), current(t)]).to.deep.equal([OFF, OFF]);
  });
});

describe('heater-cooler: codes', () => {
  failOnBackgroundErrors();

  const temps = { minTemperature: 18, maxTemperature: 25 };

  it('a heater with only on and off gets "on" once', async () => {
    const t = make(A.HeaterCooler, { data: { heat: { on: 'ON', off: 'OFF' } } });
    await t.tap(Characteristic.Active, 1);
    await wait(1.1);
    expect(t.sent()).to.deep.equal(['ON']);
  });

  it('an unconfirmed "on" shows inactive', async () => {
    const t = make(A.HeaterCooler, { data: { heat: { on: 'ON', off: 'OFF' } } });
    t.device.failSends = true;
    await t.tap(Characteristic.Active, 1);
    await wait(0.3);
    expect(t.shows(Characteristic.Active)).to.equal(0);
    expect(t.shows(Characteristic.CurrentHeaterCoolerState)).to.equal(0);
  });

  it("doesn't change the config when it adds the on code", async () => {
    const on = [{ data: 'ON' }];
    const t = make(A.HeaterCooler, { ...temps, data: { heat: { on, off: 'OFF', temperatureCodes: { 18: 'H18' } } } });
    await t.tap(Characteristic.Active, 1);
    await wait(1.05);
    expect(t.sent()).to.deep.equal(['ON', 'H18']);
    expect(on).to.deep.equal([{ data: 'ON' }]);
  });

  it('a temperature without a code sends nothing and goes back', async () => {
    const t = make(A.HeaterCooler, { ...temps, data: { heat: { on: 'ON', off: 'OFF', temperatureCodes: { 18: 'H18' } } } });
    t.state.active = 1;
    await t.tap(Characteristic.HeatingThresholdTemperature, 20);
    await wait(0.02);
    expect(t.sent()).to.deep.equal([]);
    expect(t.shows(Characteristic.HeatingThresholdTemperature)).to.equal(18);
  });
});

describe('codes in any form', () => {
  failOnBackgroundErrors();

  for (const [form, on, expected] of [['text', 'A', ['A']], ['an object', { data: 'A' }, ['A']], ['an object with repeats', { data: 'A', sendCount: 2, interval: 0.01 }, ['A', 'A']], ['a list of texts', ['A', 'B'], ['A', 'B']], ['a list of steps', [{ data: 'A', pause: 0.01 }, { data: 'B' }], ['A', 'B']]]) {
    it(`a switch sends ${form}`, async () => {
      const t = make(A.Switch, { data: { on, off: 'OFF' } });
      await t.tap(Characteristic.On, true);
      await wait(0.05);
      expect(t.sent()).to.deep.equal(expected);
    });
  }
});
