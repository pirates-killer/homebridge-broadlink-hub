const { expect } = require('chai');

require('./helpers/setup');
const RMSimulator = require('./sim/rmSimulator');
const { Broadlink } = require('../lib/broadlink');
const { addDevice } = require('../helpers/getDevice');
const { Switch } = require('../accessories');

const read = (accessory) => accessory.serviceManager.getCharacteristic(Characteristic.On).handleGetRequest();
const statusOf = (e) => (typeof e === 'number' ? e : e && e.hapStatus);
const write = (accessory, value) => accessory.serviceManager.getCharacteristic(Characteristic.On).handleSetRequest(value);

describe('a locked or unreachable BroadLink', function () {
  this.timeout(10000);
  let sim;
  let bl;
  let device;
  let sw;
  let lines;

  const start = async ({ locked }) => {
    sim = await new RMSimulator({ devtype: 0x520b, locked }).start();
    bl = new Broadlink();
    bl.log = () => {};
    bl.deviceOptions = { timeout: 300, monitorInterval: 0 };
    device = await bl.addManualHost({ address: '127.0.0.1', port: sim.port, mac: '34:ea:34:5a:c0:de', isRM4: true });
    device.isUnitTestDevice = true;           // replace any 127.0.0.1 device left by other tests
    addDevice(device);
    lines = [];
    sw = new Switch((l) => lines.push(l), { name: 'Desk', host: '127.0.0.1', isUnitTest: true, persistState: false, data: { on: '2600050000', off: '2600060000' } });
  };

  afterEach(async () => {
    bl.close();
    await sim.stop();
  });

  it('locked: reads and taps answer "No Response", with the reason logged once', async () => {
    await start({ locked: true });
    expect(device.locked).to.equal(true);

    let err = await read(sw).then(() => null, (e) => e);
    expect(statusOf(err)).to.equal(-70402);
    err = await write(sw, true).then(() => null, (e) => e);
    expect(statusOf(err)).to.equal(-70402);
    expect(sim.sent.length).to.equal(0);
    expect(lines.filter((l) => /locked in the BroadLink app/.test(l)).length).to.equal(1);
  });

  it('unlocked in the app: works again after the next login', async () => {
    await start({ locked: true });
    await read(sw).catch(() => {});           // seen as "No Response" while locked
    sim.locked = false;
    await device.authenticate();

    expect(device.locked).to.equal(false);
    expect(await read(sw)).to.equal(false);
    await write(sw, true);
    await new Promise((r) => setTimeout(r, 300));
    expect(sim.sent.length).to.equal(1);
    expect(lines.some((l) => /works again/.test(l))).to.equal(true);
  });

  it('locked later: a refused login asks the device, which says it is locked', async () => {
    await start({ locked: false });
    await device.authenticate();
    expect(device.locked).to.equal(false);

    sim.locked = true;
    device.authenticated = false;             // e.g. the device rebooted
    await device._keepalive();
    await new Promise((r) => setTimeout(r, 200));

    expect(device.locked).to.equal(true);
    const err = await read(sw).then(() => null, (e) => e);
    expect(statusOf(err)).to.equal(-70402);
  });

  it('not responding: "No Response" until it answers again', async () => {
    await start({ locked: false });
    await device.authenticate();
    device._markMissed(); device._markMissed(); device._markMissed();

    const err = await read(sw).then(() => null, (e) => e);
    expect(statusOf(err)).to.equal(-70402);

    await device._keepalive();               // the simulator answers: alive again
    expect(await read(sw)).to.equal(false);
    expect(lines.filter((l) => /works again/.test(l)).length).to.equal(1);
  });

  it('says nothing while all is well', async () => {
    await start({ locked: false });
    await device.authenticate();
    await read(sw);
    await read(sw);
    expect(lines.filter((l) => /works again|No Response/.test(l))).to.deep.equal([]);
  });
});
