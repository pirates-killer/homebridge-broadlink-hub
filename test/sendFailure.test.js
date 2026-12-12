const { expect } = require('chai');

const { setup } = require('./helpers/setup');
const delayForDuration = require('../helpers/delayForDuration');
const { Switch, Light } = require('../accessories');

const base = { isUnitTest: true, persistState: false };

describe('codes the BroadLink does not confirm', () => {
  it('a switch goes back to off and says why', async () => {
    const { device } = setup();
    device.failSends = true;
    const lines = [];
    const sw = new Switch((l) => lines.push(l), { ...base, name: 'Desk', host: device.host.address, data: { on: 'ON', off: 'OFF' } });

    sw.serviceManager.setCharacteristic(Characteristic.On, true);
    await delayForDuration(0.1);

    expect(device.hasSentCode('ON')).to.equal(true);
    expect(sw.state.switchState).to.equal(false);
    expect(sw.serviceManager.getCharacteristic(Characteristic.On).value).to.equal(false);
    expect(lines.some((l) => /not confirmed by the BroadLink/.test(l))).to.equal(true);
  });

  it('a confirmed code keeps the new state', async () => {
    const { device } = setup();
    const sw = new Switch(() => {}, { ...base, name: 'Desk', host: device.host.address, data: { on: 'ON', off: 'OFF' } });

    sw.serviceManager.setCharacteristic(Characteristic.On, true);
    await delayForDuration(0.1);

    expect(sw.state.switchState).to.equal(true);
    expect(sw.serviceManager.getCharacteristic(Characteristic.On).value).to.equal(true);
  });

  it('does not undo a newer change', async () => {
    const { device } = setup();
    const sw = new Switch(() => {}, { ...base, name: 'Desk', host: device.host.address, data: { on: 'ON', off: 'OFF' } });

    device.failSends = true;
    sw.serviceManager.setCharacteristic(Characteristic.On, true);
    sw.state.switchState = 'changed meanwhile';
    await delayForDuration(0.1);

    expect(sw.state.switchState).to.equal('changed meanwhile');
  });

  it('a light brightness change goes back too', async () => {
    const { device } = setup();
    const light = new Light(() => {}, { ...base, name: 'Lamp', host: device.host.address, data: { on: 'ON', off: 'OFF', brightness10: 'B10', brightness90: 'B90' } });

    light.serviceManager.setCharacteristic(Characteristic.Brightness, 10);
    await delayForDuration(0.6);
    expect(light.state.brightness).to.equal(10);

    device.failSends = true;
    light.serviceManager.setCharacteristic(Characteristic.Brightness, 90);
    await delayForDuration(0.6);
    expect(light.state.brightness).to.equal(10);
  });
});
