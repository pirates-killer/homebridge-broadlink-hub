const { expect } = require('chai');

const { setup } = require('./helpers/setup');
const { unknownAccessoryOptions, unknownPlatformOptions, unknownHostOptions, describe: say } = require('../helpers/configCheck');

describe('unknown options', () => {
  it('finds a misspelled fan option and suggests the right one', () => {
    const unknown = unknownAccessoryOptions({ type: 'fan', name: 'Fan', speedSetle: 1, hideSwingMode: true, data: {} });
    expect(unknown.map(say)).to.deep.equal(['"speedSetle" (did you mean "speedSettle"?)']);
  });

  it('accepts common options, notes and anything inside data', () => {
    expect(unknownAccessoryOptions({ type: 'switch', name: 'S', host: 'x', persistState: false, _note: 'mine', comment: 'x', data: { whatever: 'A' } })).to.deep.equal([]);
  });

  it('suggests nothing for a name that is far from every option', () => {
    expect(unknownAccessoryOptions({ type: 'light', name: 'L', colourWheel: true }).map(say)).to.deep.equal(['"colourWheel"']);
  });

  it('checks the platform and hosts', () => {
    expect(unknownPlatformOptions({ platform: 'BroadlinkRM', name: 'B', hideLearnButon: true }).map(say)).to.deep.equal(['"hideLearnButon" (did you mean "hideLearnButton"?)']);
    expect(unknownHostOptions({ address: '1.2.3.4', mac: 'aa', isRm4: true }).map(say)).to.deep.equal(['"isRm4" (did you mean "isRM4"?)']);
  });

  it('logs them at startup', async () => {
    const lines = [];
    const config = { hideLearnButton: true, hideScanFrequencyButton: true, accessories: [{ type: 'switch', name: 'Desk', enableAutoOf: true, data: { on: 'A', off: 'B' } }] };
    const { platform } = setup(config);
    platform.log = (l) => lines.push(l);
    await new Promise((resolve) => platform.accessories(resolve));
    expect(lines.some((l) => /"Desk": unknown option "enableAutoOf" \(did you mean "enableAutoOff"\?\), ignored/.test(l))).to.equal(true);
  });
});
