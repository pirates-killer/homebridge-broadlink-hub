'use strict';

// Switching from the static platform to cached accessories must not change anything HomeKit
// keys on: accessory IDs (aid), service and characteristic IDs (iid) and their types. Rooms,
// scenes and automations hang off those.
//
//   node test/e2e/cache-migration.js <old-plugin-dir> [new-plugin-dir]
//
// Boots the real Homebridge (devDependency, insecure mode, bound to 127.0.0.1) against the RM
// simulator four times on ONE storage folder: old plugin, new plugin (first start, no cache),
// new plugin again (restored from the cache), and new plugin with one accessory broken (it must
// stay, answering "No Response"; the others unchanged). Prints the differences; exit code 1 if
// any.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const RMSimulator = require('../sim/rmSimulator');

const oldDir = path.resolve(process.argv[2] || '');
const newDir = path.resolve(process.argv[3] || path.join(__dirname, '../..'));
if (!process.argv[2]) {
  console.error('usage: node test/e2e/cache-migration.js <old-plugin-dir> [new-plugin-dir]');
  process.exit(2);
}
const hbBin = path.join(__dirname, '../../node_modules/homebridge/bin/homebridge.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const code = (n) => `2600${n.toString(16).padStart(2, '0')}00${'1213'.repeat(20)}000d05`;
let n = 1;
const c = () => code(n++);

const accessories = [
  { name: 'Desk Switch', type: 'switch', data: { on: c(), off: c() } },
  { name: 'Heater Plug', type: 'outlet', data: { on: c(), off: c() } },
  { name: 'Room Light', type: 'light', data: { on: c(), off: c(), brightness20: c(), brightness60: c(), brightness100: c() } },
  { name: 'Ceiling Fan', type: 'fan', hideSwingMode: true, data: { on: c(), off: c(), clockwise: c(), counterClockwise: c(), fanSpeed30: c(), fanSpeed60: c(), fanSpeed100: c() } },
  { name: 'Bedroom AC', type: 'air-conditioner', noHumidity: true, data: { off: c(), temperature16: { pseudo: 'cool', data: c() }, temperature24: { pseudo: 'heat', data: c() } } },
  { name: 'Blinds', type: 'window-covering', totalDurationOpen: 2, totalDurationClose: 2, data: { open: c(), close: c(), stop: c() } },
  { name: 'Garage', type: 'garage-door-opener', data: { open: c(), close: c(), lock: c(), unlock: c() } },
  { name: 'Purifier', type: 'air-purifier', data: { on: c(), off: c() } },
];

const writeConfig = (storage, port, mac, accs) => fs.writeFileSync(path.join(storage, 'config.json'), JSON.stringify({
  bridge: { name: 'Cache Test', username: '0E:AA:BB:CC:DD:01', port: 51931, pin: '031-45-154', bind: ['lo'] },
  platforms: [{ platform: 'BroadlinkRM', name: 'BroadLink', hosts: [{ address: '127.0.0.1', port, mac }], hideScanFrequencyButton: false, accessories: accs }],
}, null, 2));

const hap = (method, url, body) => new Promise((resolve, reject) => {
  const data = body ? JSON.stringify(body) : undefined;
  const req = http.request({ host: '127.0.0.1', port: 51931, method, path: url,
    headers: { Authorization: '031-45-154', 'Content-Type': 'application/hap+json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
    let s = '';
    res.on('data', (d) => (s += d));
    res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
  });
  req.on('error', reject);
  if (data) {req.write(data);}
  req.end();
});

/** aid/iid/type layout of the bridge, keyed by accessory name. */
const layout = (body) => {
  const out = {};
  for (const acc of body.accessories) {
    let name = '';
    for (const s of acc.services) {for (const ch of s.characteristics) {if (ch.type === '23' && !name) {name = ch.value;}}}
    out[name] = { aid: acc.aid, services: acc.services.map((s) => ({ type: s.type, iid: s.iid, chars: s.characteristics.map((ch) => `${ch.type}@${ch.iid}`).sort() })).sort((a, b) => a.iid - b.iid) };
  }
  return out;
};

const boot = async (storage, pluginDir, label, readName) => {
  const plugins = fs.mkdtempSync(path.join(storage, `plugins-${label}-`));
  fs.symlinkSync(pluginDir, path.join(plugins, require(path.join(pluginDir, 'package.json')).name));
  const lines = [];
  const hb = spawn(process.execPath, [hbBin, '-U', storage, '-P', plugins, '--strict-plugin-resolution', '-I', '-C', '-T'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const onData = (d) => String(d).split('\n').filter(Boolean).forEach((l) => lines.push(l));
  hb.stdout.on('data', onData);
  hb.stderr.on('data', onData);
  for (let i = 0; i < 80 && !lines.some((l) => /is running on port/.test(l)); i++) {await sleep(250);}
  await sleep(2500);                                   // didFinishLaunching + device auth
  let result;
  try {
    const { body } = await hap('GET', '/accessories');
    result = { layout: layout(body), body, lines };
    if (readName) {
      const l = result.layout[readName];
      const acc = l && body.accessories.find((a) => a.aid === l.aid);
      const on = acc && acc.services.flatMap((s) => s.characteristics).find((ch) => ch.type === '25');
      if (on) {
        const r = await hap('GET', `/characteristics?id=${acc.aid}.${on.iid}`);
        result.read = r.body && r.body.characteristics && r.body.characteristics[0];
      }
    }
  } finally {
    hb.kill('SIGTERM');
    await new Promise((r) => hb.once('exit', r));
  }
  return result;
};

const diff = (a, b) => {
  const out = [];
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[name]) {out.push(`+ ${name} only in the second run`); continue;}
    if (!b[name]) {out.push(`- ${name} missing in the second run`); continue;}
    if (JSON.stringify(a[name]) !== JSON.stringify(b[name])) {out.push(`~ ${name}: ${JSON.stringify(a[name])}\n    vs ${JSON.stringify(b[name])}`);}
  }
  return out;
};

(async () => {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-cache-migration-'));
  const sim = new RMSimulator({ mac: '34ea345ac0de', devtype: 0x520b });
  await sim.start();
  const mac = '34:ea:34:5a:c0:de';
  let failed = false;
  const report = (title, d) => {console.log(`${d.length ? 'FAIL' : 'ok  '} ${title}`); d.forEach((l) => console.log(`     ${l}`)); if (d.length) {failed = true;}};

  try {
    writeConfig(storage, sim.port, mac, accessories);
    const v1 = await boot(storage, oldDir, 'old');
    console.log(`old plugin: ${Object.keys(v1.layout).length} accessories on the bridge`);

    const v2 = await boot(storage, newDir, 'new1');
    report('first start with cached accessories: same aid/iid/types as the old plugin', diff(v1.layout, v2.layout));
    report('it says it uses cached accessories (no static warning)', v2.lines.some((l) => /not cached by Homebridge/.test(l)) ? ['static warning logged'] : []);

    const cacheDir = path.join(storage, 'accessories');
    const cached = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).filter((f) => f.startsWith('cachedAccessories'))
      .flatMap((f) => JSON.parse(fs.readFileSync(path.join(cacheDir, f), 'utf8'))).filter((a) => a.platform === 'BroadlinkRM') : [];
    report(`Homebridge cached our accessories (${cached.length})`, cached.length === Object.keys(v1.layout).length - 1 ? [] : [`expected ${Object.keys(v1.layout).length - 1}`]);

    const v3 = await boot(storage, newDir, 'new2');
    report('restart restored from the cache: unchanged', diff(v1.layout, v3.layout));

    // Break one accessory (quoted boolean): it must stay, the others unchanged.
    const broken = accessories.map((a) => (a.name === 'Desk Switch' ? { ...a, enableAutoOff: 'true' } : a));
    writeConfig(storage, sim.port, mac, broken);
    const v4 = await boot(storage, newDir, 'broken', 'Desk Switch');
    report('one accessory with a config error: every accessory still on the bridge, same IDs', diff(v1.layout, v4.layout));
    const desk = v4.body.accessories.find((acc) => acc.aid === v1.layout['Desk Switch'].aid);
    const on = desk && desk.services.flatMap((s) => s.characteristics).find((ch) => ch.type === '25');
    report('the broken accessory reads as "No Response"', on && v4.read && v4.read.status === -70402 ? [] : [`read: ${JSON.stringify(v4.read)}`]);
    report('the config error is logged', v4.lines.some((l) => /"Desk Switch" was not set up/.test(l)) ? [] : ['no config error line']);

    // Remove it from the config: now it must go.
    writeConfig(storage, sim.port, mac, accessories.filter((a) => a.name !== 'Purifier'));
    const v5 = await boot(storage, newDir, 'removed');
    report('an accessory removed from the config is removed from HomeKit', v5.layout.Purifier ? ['Purifier still there'] : []);
    const rest = { ...v1.layout };
    delete rest.Purifier;
    report('the others keep their IDs', diff(rest, v5.layout));
  } catch (err) {
    console.error(err);
    failed = true;
  } finally {
    sim.stop && sim.stop();
    fs.rmSync(storage, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
})();
