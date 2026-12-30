const { expect } = require('chai');

const { getAccessories } = require('./helpers/setup')

const log = () => {
  return null
}

// disableLogs
describe('disableLogs', () => {

  it('disableLogs true logs nothing', async () => {
    const lines = [];
    const Switch = require('../accessories/switch');
    const accessory = new Switch((line) => {lines.push(line);}, { name: 'Test', type: 'switch', data: { on: 'ON' }, isUnitTest: true, persistState: false, disableLogs: true });
    await accessory.serviceManager.getCharacteristic(Characteristic.On).handleSetRequest(true, undefined).catch(() => {});
    expect(lines).to.deep.equal([]);
  });

  it('disableLogs false returns useful function', async () => {
    const config = {
      isUnitTest: true,
      hideScanFrequencyButton: true,
      hideLearnButton: true,
      accessories: [
        {
          name: 'Test',
          type: 'switch',
        }
      ]
    };

    const accessories = await getAccessories(config, log);
  
    const logFunctionAsString = accessories[0].log.toString();
    const isEmptyFunction = logFunctionAsString === '() => {}';

    expect(isEmptyFunction).to.equal(false);
  });
})
