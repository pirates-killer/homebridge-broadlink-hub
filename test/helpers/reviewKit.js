'use strict';

const { setup } = require('./setup');
const delayForDuration = require('../../helpers/delayForDuration');

/** An accessory on a fake BroadLink, driven the way HomeKit does it. */
const make = (Type, config) => {
  const { device } = setup();
  const lines = [];
  const accessory = new Type((line) => lines.push(line), { isUnitTest: true, persistState: false, noHistory: true, name: 'Test', host: device.host.address, ...config });
  const char = (c) => accessory.serviceManager.getCharacteristic(c);
  return {
    accessory, device, lines, state: accessory.state,
    sent: () => device.sentHexCodes,
    shows: (c) => char(c).value,
    /** A tap in the Home app: resolves 'ok' or the HAP error code HomeKit gets. */
    tap: (c, value) => char(c).handleSetRequest(value, undefined).then(() => 'ok', (status) => status),
    read: (c) => char(c).handleGetRequest().catch((status) => ({ status })),
    logged: (pattern) => lines.some((l) => pattern.test(l)),
  };
};

/** In a describe(): a promise that rejects with nobody listening would stop Homebridge, so it fails the test. */
const failOnBackgroundErrors = () => {
  let errors;
  const note = (err) => errors.push(err);
  beforeEach(() => {errors = []; process.on('unhandledRejection', note);});
  afterEach(async () => {
    await delayForDuration(0.01);
    process.off('unhandledRejection', note);
    if (errors.length) {throw errors[0];}
  });
};

const NO_RESPONSE = -70402; // HAPStatus.SERVICE_COMMUNICATION_FAILURE

module.exports = { make, failOnBackgroundErrors, wait: delayForDuration, NO_RESPONSE };
