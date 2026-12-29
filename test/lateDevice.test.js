const { expect } = require('chai');

const { make, failOnBackgroundErrors, wait, NO_RESPONSE } = require('./helpers/reviewKit');
const RMSimulator = require('./sim/rmSimulator');
const { Broadlink } = require('../lib/broadlink');
const broadlink = require('../helpers/broadlink');
const { getDevice, addDevice, search, searching } = require('../helpers/getDevice');
const BroadlinkRMPlatform = require('../platform');
const A = require('../accessories');

// After a power cut Homebridge is often ready before the router and the BroadLink.

const MAC = '34:ea:34:5a:c0:de';
const until = async (what, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(0.02)) {if (what()) {return;}}
  throw new Error('timeout');
};

describe('late device: accessories', () => {
  failOnBackgroundErrors();
  const lost = (Type, config) => {
    const t = make(Type, config);
    t.accessory.host = `10.0.0.${Math.random()}`;
    return t;
  };

  it('show "No Response" while their BroadLink has not been found', async () => {
    const t = lost(A.Lock, { data: { lock: 'LOCK', unlock: 'UNLOCK' } });
    t.state.lockCurrentState = 1;
    expect(await t.read(Characteristic.LockCurrentState)).to.deep.equal({ status: NO_RESPONSE });
    expect(await t.tap(Characteristic.LockTargetState, 0)).to.equal(NO_RESPONSE);
    addDevice({ isUnitTestDevice: true, host: { address: t.accessory.host, macAddress: t.accessory.host } });
    expect(await t.read(Characteristic.LockCurrentState)).to.equal(1);
  });

  it('a sensor with its own source does not need one', async () => {
    const t = lost(A.TemperatureSensor, { pseudoDeviceTemperature: 21 });
    expect(await t.read(Characteristic.CurrentTemperature)).to.equal(21);
  });
});

describe('late device: the search', () => {
  const real = { discover: broadlink.discover, discoverOnce: broadlink.discoverOnce };
  let asked;
  let swept;
  beforeEach(() => {
    asked = swept = 0;
    broadlink.discover = () => {asked += 1;};
    broadlink.discoverOnce = async () => {swept += 1;};
  });
  afterEach(() => {
    search({ seconds: 0, log: () => {}, seldom: 1e8 });
    Object.assign(broadlink, real);
  });

  it('goes on after the first minute while one is missing, says so once, and rests when it is there', async () => {
    const host = `10.0.1.${Math.random()}`;
    getDevice({ host });
    expect(searching()).to.equal(true);
    const lines = [];
    search({ seconds: 0.05, log: (l) => lines.push(l), often: 10, seldom: 20 });
    await wait(0.4);
    expect(asked).to.be.above(8);
    expect(swept).to.be.above(2);
    expect(lines.filter((l) => l.includes(host) && /the search goes on/.test(l))).to.have.length(1);

    addDevice({ isUnitTestDevice: true, host: { address: host, macAddress: host } });
    if (searching()) {return;} // hosts other test files left missing
    await wait(0.05);
    const before = asked;
    await wait(0.1);
    expect(asked).to.equal(before);
  });

  it('an empty "hosts" list searches too', () => {
    const lines = [];
    BroadlinkRMPlatform.prototype.discoverBroadlinkDevices.call({ config: { hosts: [] }, log: (l) => lines.push(l), logLevel: 2 });
    expect(asked).to.equal(1);
    expect(lines.join()).to.match(/Automatically discovering/);
  });
});

describe('late device: the client', function () {
  this.timeout(15000);
  let bl;
  let sim;
  afterEach(async () => {
    bl.close();
    await sim.stop();
  });
  const client = () => {
    bl = new Broadlink();
    bl.log = () => {};
    bl.deviceOptions = { timeout: 200, monitorInterval: 0 };
  };

  it('a listed device that starts later is asked again what it is', async () => {
    client();
    sim = await new RMSimulator({ devtype: 0x520b }).start();
    const { port } = sim;
    await sim.stop();
    const device = await bl.addManualHost({ address: '127.0.0.1', port, mac: MAC }); // no isRM4: taken for an old model
    expect([device.rm4, device.enterRFSweep]).to.deep.equal([false, undefined]);
    sim = await new RMSimulator({ devtype: 0x520b, port }).start();
    await until(() => device.rm4, 9000);
    expect(device.model).to.equal('RM4 Pro');
    expect(device.enterRFSweep).to.be.a('function');
    expect(await device.sendData(Buffer.from('2600050000', 'hex'))).to.equal(true);
  });

  it('a device that comes back at another address is used there', async () => {
    client();
    sim = await new RMSimulator({ devtype: 0x520b }).start();
    const device = await bl.addManualHost({ address: '127.0.0.1', port: sim.port, mac: MAC });
    await device.authenticate();
    const { port } = sim;
    await sim.stop();
    sim = await new RMSimulator({ devtype: 0x520b, host: '127.0.0.2', port }).start();
    const hello = { mac: Buffer.from(MAC.replace(/:/g, ''), 'hex'), devtype: 0x520b, name: '', isLocked: false };
    let moved = 0;
    bl.on('deviceMoved', () => {moved += 1;});
    bl._onHello(hello, { address: '127.0.0.2' });
    expect(moved, 'still active: not touched').to.equal(0);
    for (let i = 0; i < 3; i++) {await device.sendData(Buffer.from('2600050000', 'hex'));}
    expect(device.state).to.equal('inactive');
    bl._onHello(hello, { address: '127.0.0.2' });
    expect([moved, device.host.address]).to.deep.equal([1, '127.0.0.2']);
    expect(await device.sendData(Buffer.from('2600050000', 'hex'))).to.equal(true);
    expect(device.availability()).to.equal(null);
  });

  it('other BroadLink products are named once, not silently ignored', async () => {
    client();
    sim = await new RMSimulator().start();
    const lines = [];
    bl.log = (l) => lines.push(l);
    for (let i = 0; i < 2; i++) {expect(bl.addDevice({ address: '10.0.0.9' }, '34ea34000001', 0x2711)).to.equal(i ? 'unsupported' : null);}
    expect(lines.filter((l) => /not an RM remote/.test(l))).to.have.length(1);
  });
});

describe('lock and garage door without a code', () => {
  failOnBackgroundErrors();

  it('a tap is an error, and nothing is shown as done', async () => {
    const lock = make(A.Lock, { lockDuration: 0.02, data: { unlock: 'UNLOCK' } });
    lock.state.lockTargetState = 0; lock.state.lockCurrentState = 0;
    expect(await lock.tap(Characteristic.LockTargetState, 1)).to.equal(NO_RESPONSE);
    const door = make(A.GarageDoorOpener, { openCloseDuration: 0.02, data: { open: 'OPEN' } });
    door.state.doorTargetState = 0; door.state.doorCurrentState = 0;
    expect(await door.tap(Characteristic.TargetDoorState, 1)).to.equal(NO_RESPONSE);
    expect(await door.tap(Characteristic.LockTargetState, 1)).to.equal(NO_RESPONSE);
    await wait(0.1);
    expect([lock.state.lockCurrentState, lock.state.lockTargetState, door.state.doorCurrentState, door.state.doorTargetState]).to.deep.equal([0, 0, 0, 0]);
    expect(lock.logged(/has no "lock" code/)).to.equal(true);
  });

  it('one that locks or closes by itself still does', async () => {
    const lock = make(A.Lock, { lockDuration: 0.02, unlockDuration: 0.02, autoLockDelay: 0.05, data: { unlock: 'UNLOCK' } });
    lock.state.lockTargetState = 1;
    await lock.tap(Characteristic.LockTargetState, 0);
    const door = make(A.GarageDoorOpener, { openCloseDuration: 0.02, autoCloseDelay: 0.05, data: { open: 'OPEN' } });
    door.state.doorTargetState = 1;
    await door.tap(Characteristic.TargetDoorState, 0);
    await wait(0.25);
    expect([lock.state.lockCurrentState, door.state.doorCurrentState]).to.deep.equal([1, 1]);
  });
});
