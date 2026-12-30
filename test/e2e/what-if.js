'use strict';

// What test/whatIf*.test.js checks on a simulated HomeKit, once more on the real Homebridge: a
// scene is one HAP request with several writes, and Homebridge really stops and starts again.
//
//   node test/e2e/what-if.js [hap-port] [rm-port]
//
// Bound to "lo", with the RM simulator: nothing is transmitted or advertised. Its storage is a
// new folder in the system's temp folder.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { stripVTControlCharacters } = require('util');
const { spawn } = require('child_process');
const RMSimulator = require('../sim/rmSimulator');

const root = path.join(__dirname, '../..');
const port = Number(process.argv[2] || 52610);
const rmPort = Number(process.argv[3] || 52611);
const pin = '031-45-154';
const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-what-if-'));
const plugins = path.join(storage, 'plugins');
fs.mkdirSync(plugins);
fs.symlinkSync(root, path.join(plugins, 'homebridge-broadlink-hub'));

// Codes with a number in them, and what they mean
const names = [];
const code = (name) => {
  if (!names.includes(name)) {names.push(name);}
  return `26000800${(names.indexOf(name) + 16).toString(16).padStart(2, '0').repeat(6)}0d0500000000`;
};
const codes = (o) => Object.fromEntries(Object.entries(o).map(([key, name]) => [key, typeof name === 'string' ? code(name) : codes(name)]));

const resend = { resendDataAfterReload: true };
const accessories = [
  { name: 'AC', type: 'air-conditioner', pseudoDeviceTemperature: 21, minTemperature: 16, maxTemperature: 30, defaultCoolTemperature: 20, ...resend, data: codes({ off: 'AC-OFF', cool20: 'AC-20', cool24: 'AC-24' }) },
  { name: 'Heater', type: 'heater-cooler', defaultNowTemperature: 21, noHumidity: true, minTemperature: 16, maxTemperature: 30, heatingThresholdTemperature: 20, ...resend, data: { heat: codes({ on: 'H-ON', off: 'H-OFF', temperatureCodes: { 20: 'H-20', 22: 'H-22' } }) } },
  { name: 'Lamp', type: 'light', onDelay: 0.3, ...resend, data: codes({ on: 'L-ON', off: 'L-OFF', brightness50: 'L-50', brightness100: 'L-100', hue0: 'L-RED', hue120: 'L-GREEN', white: 'L-WHITE' }) },
  { name: 'Fan', type: 'fan', ...resend, data: codes({ on: 'F-ON', off: 'F-OFF', fanSpeed50: 'F-50', fanSpeed100: 'F-100', swingToggle: 'F-SWING' }) },
  { name: 'Gate', type: 'lock', ...resend, data: codes({ lock: 'LOCK', unlock: 'UNLOCK' }) },
  { name: 'Door', type: 'garage-door-opener', openDuration: 1, closeDuration: 1, ...resend, data: codes({ open: 'DOOR', close: 'DOOR' }) },
];
fs.writeFileSync(path.join(storage, 'config.json'), JSON.stringify({
  bridge: { name: 'What if', username: '0E:AA:BB:02:DD:79', port, pin, bind: ['lo'] },
  platforms: [{ platform: 'BroadlinkRM', name: 'BL', hideLearnButton: true, hideScanFrequencyButton: true, hosts: [{ address: '127.0.0.1', port: rmPort, mac: '34:ea:34:5a:c0:de' }], accessories }],
}));

const sleep = (ms) => new Promise((resolve) => {setTimeout(resolve, ms);});
const hap = (method, url, body) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Authorization: pin, 'Content-Type': 'application/hap+json' } }, (res) => {
    let text = '';
    res.on('data', (chunk) => {text += chunk;}).on('end', () => resolve(text ? JSON.parse(text) : null));
  });
  req.on('error', reject);
  req.end(body && JSON.stringify(body));
});

const { Characteristic } = require('@homebridge/hap-nodejs');
let failed = 0;
let log = '';
let hb;
let sim;

const start = async () => {
  log = '';
  hb = spawn(process.execPath, [path.join(root, 'node_modules/homebridge/bin/homebridge.js'), '-U', storage, '-P', plugins, '--strict-plugin-resolution', '-I'], { stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [hb.stdout, hb.stderr]) {stream.on('data', (chunk) => {log += chunk;});}
  for (let i = 0; i < 200 && !(/is running on port/.test(log) && /Discovered/.test(log)); i++) {await sleep(200);}
};
const stop = async () => {
  const gone = new Promise((resolve) => {hb.once('exit', resolve);});
  hb.kill();
  await gone;
};

let all;
const ids = (name, characteristic) => {
  const accessory = all.find((a) => a.services.some((s) => s.characteristics.some((c) => c.type === '23' && c.value === name)));
  const short = Characteristic[characteristic].UUID.split('-')[0].replace(/^0+/, '');
  return { aid: accessory.aid, iid: accessory.services.flatMap((s) => s.characteristics).find((c) => c.type === short).iid };
};
/** One HAP request, like a scene: [accessory, characteristic, value], ... */
const scene = (...writes) => hap('PUT', '/characteristics', { characteristics: writes.map(([name, c, value]) => ({ ...ids(name, c), value })) });
const read = async (name, c) => {
  const { aid, iid } = ids(name, c);
  return (await hap('GET', `/characteristics?id=${aid}.${iid}`)).characteristics[0].value;
};
const sent = () => sim.sent.splice(0).map((item) => {
  const hex = Buffer.isBuffer(item) ? item.toString('hex') : typeof item === 'string' ? item : JSON.stringify(item);
  return names[parseInt(hex.match(/26000800([0-9a-f]{2})/)[1], 16) - 16];
});
const check = (what, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {failed += 1;}
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`}`);
};

(async () => {
  sim = new RMSimulator({ port: rmPort, mac: '34ea345ac0de', devtype: 0x520b });
  await sim.start();
  await start();
  all = (await hap('GET', '/accessories')).accessories;

  await scene(['AC', 'TargetHeatingCoolingState', 2], ['AC', 'TargetTemperature', 24]);
  await sleep(600);
  check('a scene "cool at 24" is 24, not the default 20', [sent(), await read('AC', 'TargetTemperature')], [['AC-24'], 24]);

  await scene(['Lamp', 'On', true], ['Lamp', 'Brightness', 50], ['Lamp', 'Hue', 120], ['Lamp', 'Saturation', 100]);
  await sleep(1200);
  check('a scene turns a lamp on, dimmed and green', sent(), ['L-ON', 'L-50', 'L-GREEN']);
  await scene(['Lamp', 'Hue', 0], ['Lamp', 'Saturation', 0]);
  await sleep(500);
  check('white', sent(), ['L-WHITE']);

  await scene(['Fan', 'Active', 1], ['Fan', 'RotationSpeed', 50], ['Fan', 'SwingMode', 1]);
  await sleep(2000);
  check('a fan with a speed and swing', sent().sort(), ['F-50', 'F-ON', 'F-SWING']);
  await scene(['Fan', 'Active', 0], ['Fan', 'RotationSpeed', 0]);
  await sleep(1300);
  check('and off again', [sent(), await read('Fan', 'Active')], [['F-OFF'], 0]);

  await scene(['Heater', 'Active', 1]);
  await sleep(200);
  await scene(['Heater', 'Active', 0]);
  await sleep(1500);
  check('a heater that is turned off while it goes on stays off', [sent(), await read('Heater', 'Active')], [['H-ON', 'H-OFF'], 0]);
  await scene(['Heater', 'HeatingThresholdTemperature', 22]);
  await sleep(300);
  check('a temperature for a heater that is off is only saved', sent(), []);

  await scene(['Gate', 'LockTargetState', 1], ['Door', 'TargetDoorState', 1]);
  await sleep(2500);
  check('lock and close', sent().sort(), ['DOOR', 'LOCK']);
  await scene(['Gate', 'LockTargetState', 1], ['Door', 'TargetDoorState', 1]);
  await sleep(500);
  check('again: the lock locks, a one-button door is left alone', sent(), ['LOCK']);

  await stop();
  await start();
  await sleep(4500);
  check('after a restart', sent().sort(), ['AC-24', 'F-OFF', 'H-OFF', 'L-50', 'L-ON', 'L-WHITE', 'LOCK']);
  check('and Home shows', [await read('Heater', 'Active'), await read('Heater', 'HeatingThresholdTemperature'), await read('Lamp', 'On'), await read('Lamp', 'Brightness'), await read('Gate', 'LockCurrentState'), await read('Door', 'CurrentDoorState')], [0, 22, 1, 50, 1, 1]);

  await scene(['Gate', 'LockTargetState', 0]);
  await sleep(1500);
  await stop();
  sent();
  await start();
  await sleep(4000);
  check('an unlocked lock is not unlocked again after a restart', sent().includes('UNLOCK'), false);
  check('no errors in the log', stripVTControlCharacters(log).split('\n').filter((l) => /ERROR|TypeError|WARNING|This plugin/.test(l)), []);
})().catch((err) => {
  failed += 1;
  console.error(err, log.slice(-2000));
}).finally(async () => {
  if (hb && hb.exitCode === null) {await stop();}
  process.exit(failed ? 1 : 0);
});
