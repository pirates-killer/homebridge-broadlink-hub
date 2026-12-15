'use strict';

const assert = require('assert');
const { combineBlocks, mainBridgeBlocks } = require('../helpers/combineBlocks');

const A = { platform: 'BroadlinkRM', name: 'Living', hosts: [{ address: '10.0.0.7', mac: 'aa:aa:aa:aa:aa:01' }],
  accessories: [{ name: 'Fan', type: 'fan', data: {} }], hideScanFrequencyButton: true };
const B = { platform: 'BroadlinkRM', name: 'Bedroom', timeout: 3000, hosts: [{ address: '10.0.0.8', mac: 'aa:aa:aa:aa:aa:02' }],
  accessories: [{ name: 'AC', type: 'air-conditioner', data: {} }], hideLearnButton: true, hideScanFrequencyButton: true, debug: true };

describe('combining platform blocks', () => {
  it('picks only our blocks on the main bridge', () => {
    const list = [A, { platform: 'Other' }, { ...B, _bridge: { username: 'X' } }, B];
    assert.deepStrictEqual(mainBridgeBlocks(list), [A, B]);
  });

  it('keeps every device and accessory', () => {
    const { block, problems } = combineBlocks([A, B]);
    assert.deepStrictEqual(problems, []);
    assert.deepStrictEqual(block.accessories.map((a) => a.name), ['Fan', 'AC']);
    assert.deepStrictEqual(block.hosts.map((h) => h.address), ['10.0.0.7', '10.0.0.8']);
    assert.strictEqual(block.name, 'Living');
  });

  it('moves block-wide connection options onto that block\'s devices', () => {
    const { block } = combineBlocks([A, B]);
    assert.strictEqual(block.hosts[1].timeout, 3000);
    assert.strictEqual(block.hosts[0].timeout, undefined);
    assert.strictEqual(block.timeout, undefined);
  });

  it('shows Learn if any block did, uses the most detailed log level', () => {
    const { block } = combineBlocks([A, B]);
    assert.strictEqual(block.hideLearnButton, undefined);
    assert.strictEqual(block.hideScanFrequencyButton, true);
    assert.strictEqual(block.logLevel, 'debug');
    assert.strictEqual(block.debug, undefined);
  });

  it('refuses repeated names and blocks that rely on discovery', () => {
    const dup = { ...B, accessories: [{ name: 'Fan', type: 'switch', data: {} }] };
    assert.strictEqual(combineBlocks([A, dup]).problems.length, 1);
    const discovering = { ...B, hosts: undefined };
    assert.strictEqual(combineBlocks([A, discovering]).problems.length, 1);
  });

  it('at startup keeps discovery running instead of refusing', () => {
    const { block, problems } = combineBlocks([A, { ...B, hosts: undefined }], { runtime: true });
    assert.deepStrictEqual(problems, []);
    assert.strictEqual(block._discover, true);
  });

  it('removes the old staticAccessories option', () => {
    assert.strictEqual(combineBlocks([{ ...A, staticAccessories: true }, B]).block.staticAccessories, undefined);
  });
});
