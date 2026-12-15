'use strict';

// Behaviour the Homebridge "Verified" requirements ask for.

const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { Broadlink } = require('../lib/broadlink');
const { guard, settle } = require('../helpers/guard');

const MAC = Buffer.from('24dfa7000001', 'hex');

describe('verified: locked device warning', () => {
  it('is logged once per device, again only after an unlock', () => {
    const b = new Broadlink();
    const lines = [];
    b.log = (l) => lines.push(l);
    b.addDevice = () => null; // registration is not under test
    const hello = (isLocked) => ({ devtype: 0x5f36, mac: MAC, name: 'RM', isLocked });

    for (let i = 0; i < 30; i++) {b._onHello(hello(true), { address: '10.0.0.9', port: 80 });}
    assert.strictEqual(lines.filter((l) => l.includes('is locked')).length, 1);

    b._onHello(hello(false), { address: '10.0.0.9', port: 80 });
    b._onHello(hello(true), { address: '10.0.0.9', port: 80 });
    assert.strictEqual(lines.filter((l) => l.includes('is locked')).length, 2);
  });
});

describe('verified: errors are caught and logged', () => {
  it('guard logs a sync throw', () => {
    const lines = [];
    guard((l) => lines.push(l), 'poll', () => {throw new Error('boom');})();
    assert.ok(lines[0].includes('poll') && lines[0].includes('boom'));
  });

  it('guard and settle log a rejection instead of leaving it unhandled', async () => {
    const lines = [];
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      guard((l) => lines.push(l), 'timer', async () => {throw new Error('a');})();
      settle((l) => lines.push(l), 'read', Promise.reject(new Error('b')));
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    assert.strictEqual(unhandled.length, 0);
    assert.strictEqual(lines.length, 2);
  });
});

describe('verified: files stay in the Homebridge storage folder', () => {
  it('ignores "homebridgeDirectory" outside the unit tests', () => {
    const HomebridgePlatform = require('../base/platform');
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-storage-'));
    const elsewhere = path.join(os.tmpdir(), `bl-elsewhere-${process.pid}`);
    const lines = [];
    const homebridge = { user: { storagePath: () => storage } };
    new HomebridgePlatform((l) => lines.push(l), { homebridgeDirectory: elsewhere }, homebridge);
    assert.ok(fs.existsSync(path.join(storage, 'plugin-persist', 'homebridge-broadlink-rm')));
    assert.ok(!fs.existsSync(elsewhere));
    assert.ok(lines.some((l) => l.includes('homebridgeDirectory')));
    fs.rmSync(storage, { recursive: true, force: true });
  });
});

describe('Homebridge 2.5 transports', () => {
  it('warns when HomeKit is switched off for the bridge', () => {
    const Platform = require('../platform');
    const lines = [];
    const api = { isHapEnabled: () => false, on: () => {}, user: { configPath: () => '/nonexistent', storagePath: () => os.tmpdir() } };
    new Platform((l) => lines.push(l), { isUnitTest: true, homebridgeDirectory: os.tmpdir() }, api);
    assert.ok(lines.some((l) => l.includes('HomeKit (HAP) is switched off')));
  });
});

describe('TV speaker', () => {
  it('declares relative volume (IR can only step it up or down)', () => {
    require('./helpers/setup');
    const { TV } = require('../accessories');
    const tv = new TV(() => {}, { name: 'Sound Bar', type: 'tv', isUnitTest: true, data: { on: 'A', off: 'B', volume: { up: 'C', down: 'D', mute: 'E' } } });
    const speaker = tv.getServices().find((s) => s instanceof Service.TelevisionSpeaker);
    assert.strictEqual(speaker.getCharacteristic(Characteristic.VolumeControlType).value, Characteristic.VolumeControlType.RELATIVE);
  });
});
