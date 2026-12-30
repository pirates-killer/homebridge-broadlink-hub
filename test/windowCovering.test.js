const { expect } = require('chai');

const { log, setup } = require('./helpers/setup')
const FakeServiceManager = require('./helpers/fakeServiceManager')
const delayForDuration = require('../helpers/delayForDuration')
const { getDevice } = require('../helpers/getDevice')

const { WindowCovering } = require('../accessories')

const data = {
  open: 'OPEN',
  close: 'CLOSE',
  stop: 'STOP',
  openCompletely: 'OPEN_COMPLETELY',
  closeCompletely: 'CLOSE_COMPLETELY',
};

// TODO: resendData

describe('windowCoveringAccessory', () => {

  it ('default config', async () => {
    const { device } = setup();

    const config = {
      data,
      totalDurationOpen: 5,
      totalDurationClose: 5,
      persistState: false,
      host: device.host.address
    }
    
    const windowCoveringAccessory = new WindowCovering(null, config, 'FakeServiceManager');
    
    expect(windowCoveringAccessory.config.initialDelay).to.equal(0.1);
  })

  it ('custom config', async () => {
    const { device } = setup();

    const config = {
      data,
      initialDelay: 0.5,
      totalDurationOpen: 5,
      totalDurationClose: 5,
      persistState: false,
      host: device.host.address
    }
    
    const windowCoveringAccessory = new WindowCovering(null, config, 'FakeServiceManager');
    
    expect(windowCoveringAccessory.config.initialDelay).to.equal(0.5);
  })







  // Test initialDelay
  it('"initialDelay": 1', async () => {
    const { device } = setup();
  
    const config = {
      data,
      initialDelay: 1,
      totalDurationOpen: 2, 
      totalDurationClose: 1,
      persistState: false,
      host: device.host.address
    }
    
    const windowCoveringAccessory = new WindowCovering(null, config, 'FakeServiceManager')
  
    const durationPerPercent = windowCoveringAccessory.determineOpenCloseDurationPerPercent({
      opening: true,
      totalDurationOpen: config.totalDurationOpen,
      totalDurationClose: config.totalDurationClose 
    });
  
    // Set Blinds to 10%
    windowCoveringAccessory.serviceManager.setCharacteristic(Characteristic.TargetPosition, 10)
  
    // Wait for initialDelay. Subtract .1 to allow for minor timeout discrepancies.
    await delayForDuration(windowCoveringAccessory.config.initialDelay - .1);
  
    // Ensure `initialDelay` has been taken into account by checking that no hex codes have
    // been sent yet.
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(0);
    
  }).timeout(6000);

  
  // Open blinds to 100%
  it('0% -> 100%', async () => {
    const { device } = setup();

    const config = {
      data,
      totalDurationOpen: 1,
      totalDurationClose: 1,
      sendStopAt100: true,
      sendStopAt0: true,
      persistState: false,
      host: device.host.address
    }
    
    const windowCoveringAccessory = new WindowCovering(null, config, 'FakeServiceManager')

    const durationPerPercent = windowCoveringAccessory.determineOpenCloseDurationPerPercent({
      opening: true,
      totalDurationOpen: config.totalDurationOpen,
      totalDurationClose: config.totalDurationClose 
    });

    // Set Blinds to 100%
    windowCoveringAccessory.serviceManager.setCharacteristic(Characteristic.TargetPosition, 100)

    // Wait for initialDelay
    await delayForDuration(windowCoveringAccessory.config.initialDelay);
    expect(windowCoveringAccessory.state.currentPosition).to.equal(100);

    await delayForDuration(.1);

    // Check hex code was sent
    const hasSentCodes = device.hasSentCodes([ 'OPEN_COMPLETELY', 'STOP' ]);
    expect(hasSentCodes).to.equal(true);

    // Check the number of sent codes
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(2);
  }).timeout(6000);


  // Open blinds to 0%
  it('0% -> 100% -> 0%', async () => {
    const { device } = setup();

    const config = {
      data,
      totalDurationOpen: 1, 
      totalDurationClose: 1,
      sendStopAt100: true,
      sendStopAt0: true,
      persistState: false,
      host: device.host.address
    }
    
    const windowCoveringAccessory = new WindowCovering(null, config, 'FakeServiceManager')

    const durationPerPercent = windowCoveringAccessory.determineOpenCloseDurationPerPercent({
      opening: true,
      totalDurationOpen: config.totalDurationOpen,
      totalDurationClose: config.totalDurationClose
    });

    // Set Blinds to 100%
    windowCoveringAccessory.serviceManager.setCharacteristic(Characteristic.TargetPosition, 100)

    // Wait for initialDelay
    await delayForDuration(windowCoveringAccessory.config.initialDelay);
    expect(windowCoveringAccessory.state.currentPosition).to.equal(100);

    await delayForDuration(.1);

    // Check hex code was sent
    let hasSentCodes = device.hasSentCodes([ 'OPEN_COMPLETELY', 'STOP' ]);
    expect(hasSentCodes).to.equal(true);

    // Check the number of sent codes
    let sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(2);

    // Set Blinds to 0%
    windowCoveringAccessory.serviceManager.setCharacteristic(Characteristic.TargetPosition, 0)

    // Wait for initialDelay
    await delayForDuration(windowCoveringAccessory.config.initialDelay);
    expect(windowCoveringAccessory.state.currentPosition).to.equal(0);

    await delayForDuration(.1);

    // Check hex code was sent
    hasSentCodes = device.hasSentCodes([ 'OPEN_COMPLETELY', 'STOP', 'CLOSE_COMPLETELY' ]);
    expect(hasSentCodes).to.equal(true);

    // Check the number of sent codes
    sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(4);

  }).timeout(6000);

})