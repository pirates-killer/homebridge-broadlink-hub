const { getDevice } = require('./getDevice');
const { getHap } = require('./hap');

let closeClient = null;
let timeout = null;
let getDataTimeout = null;

/** Learning can't start: say why and answer HomeKit, so the button doesn't hang. */
const refuse = (log, callback, message) => {
  log(`\x1b[31m[ERROR]\x1b[0m ${message}`);
  const { HapStatusError, HAPStatus } = getHap();
  if (callback) {callback(new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE));}
};

const stop = (log, device, logLevel) => {
  // Reset existing learn requests
  if (!closeClient) {return;}

  closeClient();
  closeClient = null;

  if (log) {log(`\x1b[35m[INFO]\x1b[0m Learn Code (stopped)`);}
  if(this.initalDebug !== undefined && device) {device.debug = this.initalDebug;}
}

const start = (host, callback, turnOffCallback, log, disableTimeout, logLevel) => {
  stop()

  // Get the Broadlink device
  const device = getDevice({ host, log, learnOnly: true });
  if (!device) {
    return refuse(log, callback, `Learn Code (Couldn't learn code, device not found)`);
  }  

  this.initalDebug = device.debug;
  if (logLevel <=1) {device.debug = true;}

  if (!device.enterLearning) {return refuse(log, callback, `Learn Code (IR learning not supported for device at ${host})`);}

  let onRawData

  closeClient = (err) => {
    if (timeout) {clearTimeout(timeout);}
    timeout = null;

    if (getDataTimeout) {clearTimeout(getDataTimeout);}
    getDataTimeout = null;

    device.removeListener('rawData', onRawData);
    device.cancelLearn();
  };

  onRawData = (message) => {
    if (!closeClient) {return;}

    const hex = message.toString('hex');
    log(`\x1b[35m[RESULT]\x1b[0m Learn Code (learned hex code: ${hex})`);
    log(`\x1b[35m[INFO]\x1b[0m Learn Code (complete)`);

    closeClient();

    turnOffCallback();
  };

  device.on('rawData', onRawData);

  device.enterLearning()
  log(`Learn Code (ready)`);

  if (callback) {callback();}

  getDataTimeout = setTimeout(() => {
    getData(device);
  }, 1000)

  if (disableTimeout) {return;}

  // Timeout the client after 10 seconds
  timeout = setTimeout(() => {
    log('\x1b[35m[INFO]\x1b[0m Learn Code (stopped - 10s timeout)');
    device.cancelLearn();

    closeClient();

    turnOffCallback();
  }, 10000); // 10s
}

const getData = (device) => {
  if (getDataTimeout) {clearTimeout(getDataTimeout);}
  if (!closeClient) {return;}

  device.checkData()

  getDataTimeout = setTimeout(() => {
    getData(device);
  }, 1000);
}

module.exports = { start, stop, refuse }
