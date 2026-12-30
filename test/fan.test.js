const { expect } = require('chai');

const { log, setup } = require('./helpers/setup')
const ping = require('./helpers/fakePing')
const FakeServiceManager = require('./helpers/fakeServiceManager')

const delayForDuration = require('../helpers/delayForDuration')
const { getDevice } = require('../helpers/getDevice')

const { Fan } = require('../accessories')

// TODO: Check the closest hex is chosen for fan speed

const data = {
  on: 'ON',
  off: 'OFF',
  clockwise: 'CLOCKWISE',
  counterClockwise: 'COUNTERCLOCKWISE',
  swingToggle: 'SWINGTOGGLE',
  fanSpeed5: 'FANSPEED5',
  fanSpeed10: 'FANSPEED10',
  fanSpeed20: 'FANSPEED20',
  fanSpeed30: 'FANSPEED30',
  fanSpeed40: 'FANSPEED40',
}

const defaultConfig = {
  data,
  isUnitTest: true,
  persistState: false,
  speedSettle: 0
};

describe('fanAccessory', () => {





  // Fan Speed
  it('fan speed set to 20', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig,
    }
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.state.switchState = fanAccessory.actual.on = true // a speed for a fan that is off waits for "on"
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 20)
    await delayForDuration(0.02)
    
    expect(fanAccessory.state.fanSpeed).to.equal(20);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('FANSPEED20');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(1);
  });


  // Fan Speed Closed
  it('fan speed set to 32 (closest 30)', async () => {
    const { device } = setup();

    const config = {
      ...defaultConfig,
      host: device.host.address
    }
    
    
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.state.switchState = fanAccessory.actual.on = true // a speed for a fan that is off waits for "on"
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 32)
    await delayForDuration(0.02)
    
    expect(fanAccessory.state.fanSpeed).to.equal(32);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('FANSPEED30');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(1);
  });


  // Fan Speed Closed
  it('fan speed set to 36 (closest 40)', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig,
    }
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.state.switchState = fanAccessory.actual.on = true // a speed for a fan that is off waits for "on"
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 36)
    await delayForDuration(0.02)
    
    expect(fanAccessory.state.fanSpeed).to.equal(36);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('FANSPEED40');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(1);
  });


  // Fan Turn Swing Mode On
  it('swing mode on', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig,
    }
    
    
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.serviceManager.setCharacteristic(Characteristic.SwingMode, 1)
    await delayForDuration(0.02)
    
    expect(fanAccessory.state.swingMode).to.equal(1);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('SWINGTOGGLE');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(1);
  });


  // Fan Turn Swing Mode On then Off
  it('swing mode off', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig,
    }
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')

    // Turn On Swing Mode
    fanAccessory.serviceManager.setCharacteristic(Characteristic.SwingMode, 1)
    await delayForDuration(0.02)
    expect(fanAccessory.state.swingMode).to.equal(1);
    
    // Turn Off Swing Mode
    fanAccessory.serviceManager.setCharacteristic(Characteristic.SwingMode, 0)
    await delayForDuration(0.02)
    expect(fanAccessory.state.swingMode).to.equal(0);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('SWINGTOGGLE');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(2);
  });


  // Hide Swing Mode
  it('"hideSwingMode": true', async () => {
    const { device } = setup();

    const config = {
      ...defaultConfig,
      host: device.host.address,
      persistState: false,
      hideSwingMode: true,
    };
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager');

    // Attempt To Turn On Swing Mode
    fanAccessory.serviceManager.setCharacteristic(Characteristic.SwingMode, 1)
    await delayForDuration(0.02)
    expect(fanAccessory.state.swingMode).to.equal(undefined);

    // Check that no code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(0);
  });


  // Fan Turn Swing Mode On
  it('rotation direction clockwise', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig,
    };
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager');
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationDirection, 0);
    await delayForDuration(0.02)
    
    expect(fanAccessory.state.rotationDirection).to.equal(0);

    // Check hex code was sent
    const hasSentCode = device.hasSentCode('CLOCKWISE');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(1);
  });


  // Set Rotation Direction To Clockwise Then Anti-clockwise
  it('rotation direction anti-clockwise', async () => {
    const { device } = setup();

    const config = {
      host: device.host.address,
      ...defaultConfig
    }
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')

    // Turn On Swing Mode
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationDirection, 0)
    await delayForDuration(0.02)
    expect(fanAccessory.state.rotationDirection).to.equal(0);

    // Check hex code was sent
    let hasSentCode = device.hasSentCode('CLOCKWISE');
    expect(hasSentCode).to.equal(true);
    
    // Turn Off Swing Mode
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationDirection, 1)
    await delayForDuration(0.02)
    expect(fanAccessory.state.rotationDirection).to.equal(1);

    // Check hex code was sent
    hasSentCode = device.hasSentCode('COUNTERCLOCKWISE');
    expect(hasSentCode).to.equal(true);

    // Check that only one code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(2);
  });


  // Hide Rotation Direction
  it('"hideRotationDirection": true', async () => {
    const { device } = setup();

    const config = {
      ...defaultConfig,
      host: device.host.address,
      hideRotationDirection: true,
    }
    
    const fanAccessory = new Fan(null, config, 'FakeServiceManager')

    // Attempt To Set Rotation Direction To Clockwise
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationDirection, 1)
    await delayForDuration(0.02)
    expect(fanAccessory.state.rotationDirection).to.equal(undefined);

    // Check that no code has been sent
    const sentHexCodeCount = device.getSentHexCodeCount();
    expect(sentHexCodeCount).to.equal(0);
  });








  // Home app slider: a speed while moving, then the final one, within a second
  it('sends only the final speed when the slider settles', async () => {
    const { device } = setup();
    const config = { ...defaultConfig, host: device.host.address, speedSettle: 0.3 }

    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.state.switchState = fanAccessory.actual.on = true
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 9)
    await delayForDuration(.1);
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 38)

    await delayForDuration(.1);
    expect(device.getSentHexCodeCount()).to.equal(0);

    await delayForDuration(.4);
    expect(device.hasSentCode('FANSPEED40')).to.equal(true);
    expect(device.hasSentCode('FANSPEED10')).to.equal(false);
    expect(device.getSentHexCodeCount()).to.equal(1);
  });

  it('drops a waiting speed when the fan is turned off', async () => {
    const { device } = setup();
    const config = { ...defaultConfig, host: device.host.address, speedSettle: 0.3 }

    const fanAccessory = new Fan(null, config, 'FakeServiceManager')
    fanAccessory.serviceManager.setCharacteristic(Characteristic.Active, true)
    await delayForDuration(.1);
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 38)
    fanAccessory.serviceManager.setCharacteristic(Characteristic.Active, false)

    await delayForDuration(.5);
    expect(device.hasSentCode('FANSPEED40')).to.equal(false);
    expect(device.hasSentCode('OFF')).to.equal(true);
  });

  // Home app: turning the fan on sends a speed and "on" together
  describe('"on" is also a speed code', () => {
    const sameData = { ...data, on: 'FANSPEED10' };
    const make = (extra) => {
      const { device } = setup();
      const config = { ...defaultConfig, data: sameData, host: device.host.address, speedSettle: 0.2, ...extra };
      const fan = new Fan(null, config, 'FakeServiceManager');
      return { device, set: (type, value) => fan.serviceManager.setCharacteristic(type, value) };
    };

    it('speed then on: one code', async () => {
      const { device, set } = make();
      set(Characteristic.RotationSpeed, 9);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('FANSPEED10')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('on then speed: one code', async () => {
      const { device, set } = make();
      set(Characteristic.Active, 1);
      set(Characteristic.RotationSpeed, 9);
      await delayForDuration(.4);
      expect(device.hasSentCode('FANSPEED10')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('a higher speed then on: only that speed', async () => {
      const { device, set } = make();
      set(Characteristic.RotationSpeed, 38);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('FANSPEED40')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('on then a higher speed: only that speed', async () => {
      const { device, set } = make();
      set(Characteristic.Active, 1);
      set(Characteristic.RotationSpeed, 38);
      await delayForDuration(.4);
      expect(device.hasSentCode('FANSPEED40')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('"onWithSpeed": "both" sends on and the speed', async () => {
      const { device, set } = make({ onWithSpeed: 'both' });
      set(Characteristic.RotationSpeed, 38);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('FANSPEED10')).to.equal(true);
      expect(device.hasSentCode('FANSPEED40')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(2);
    });

    it('"onWithSpeed": "speed" with a separate on code: only the speed', async () => {
      const { device, set } = make({ data, onWithSpeed: 'speed' });
      set(Characteristic.RotationSpeed, 9);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('ON')).to.equal(false);
      expect(device.hasSentCode('FANSPEED10')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('"onWithSpeed": "speed", on alone: the on code', async () => {
      const { device, set } = make({ data, onWithSpeed: 'speed' });
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('ON')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('"onWithSpeed": "speed" never drops the on code of a speedCycle fan', async () => {
      const { device, set } = make({ data: { on: 'ON', off: 'OFF', fanSpeed: 'CYCLE' }, onWithSpeed: 'speed', speedCycle: true, speedSteps: 3 });
      set(Characteristic.RotationSpeed, 33);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('ON')).to.equal(true);
    });

    it('on alone still sends the on code at once', async () => {
      const { device, set } = make();
      set(Characteristic.Active, 1);
      await delayForDuration(.05);
      expect(device.hasSentCode('FANSPEED10')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(1);
    });

    it('on again at the same speed still sends (fan was turned off with its remote)', async () => {
      const { device, set } = make({ allowResend: true });
      set(Characteristic.RotationSpeed, 9);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      set(Characteristic.RotationSpeed, 9);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.getSentHexCodeCount()).to.equal(2);
    });

    it('off, then on at the same speed: every tap sends', async () => {
      const { device, set } = make();
      set(Characteristic.Active, 1);
      await delayForDuration(.05);
      set(Characteristic.Active, 0);
      await delayForDuration(.02);
      set(Characteristic.RotationSpeed, 9);
      set(Characteristic.Active, 1);
      await delayForDuration(.4);
      expect(device.hasSentCode('OFF')).to.equal(true);
      expect(device.getSentHexCodeCount()).to.equal(3);
    });
  });

  it('a separate "on" code is still sent before the speed', async () => {
    const { device } = setup();
    const config = { ...defaultConfig, host: device.host.address, speedSettle: 0.2 };
    const fanAccessory = new Fan(null, config, 'FakeServiceManager');
    fanAccessory.serviceManager.setCharacteristic(Characteristic.RotationSpeed, 9);
    fanAccessory.serviceManager.setCharacteristic(Characteristic.Active, 1);
    await delayForDuration(.4);
    expect(device.hasSentCode('ON')).to.equal(true);
    expect(device.hasSentCode('FANSPEED10')).to.equal(true);
    expect(device.getSentHexCodeCount()).to.equal(2);
  });
})
