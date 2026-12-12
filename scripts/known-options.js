'use strict';

// Builds helpers/knownOptions.json: the options each accessory type (and the platform) reads,
// from the code (every `config.x` and `{ x } = config` in its class and the classes it extends)
// plus the option tables in the docs. The plugin uses it to warn about unknown options.
//
//   node scripts/known-options.js           write the file
//   node scripts/known-options.js --check   exit 1 if the file is out of date (run by the tests)

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// accessory type -> [class file, doc pages]
const TYPES = {
  'air-conditioner': ['aircon', ['air-conditioner', '../advanced/sensors']],
  'air-purifier': ['air-purifier', ['air-purifier', 'fan']],
  'humidifier-dehumidifier': ['humidifier-dehumidifier', ['humidifier-dehumidifier', '../advanced/sensors']],
  'learn-ir': ['learnCode', ['learn-code']],
  'learn-code': ['learnCode', ['learn-code']],
  'switch': ['switch', ['switch']],
  'garage-door-opener': ['garageDoorOpener', ['garage-door-opener']],
  'lock': ['lock', ['lock']],
  'switch-multi': ['switchMulti', ['switch-multi', 'switch']],
  'switch-multi-repeat': ['switchMultiRepeat', ['switch-multi', 'switch']],
  'switch-repeat': ['switchRepeat', ['switch-multi', 'switch']],
  'fan': ['fan', ['fan']],
  'fanv1': ['fanv1', ['fan']],
  'outlet': ['outlet', ['outlet', 'switch']],
  'light': ['light', ['light', 'switch']],
  'window': ['window', ['window-covering']],
  'window-covering': ['windowCovering', ['window-covering']],
  'tv': ['tv', ['tv']],
  'temperatureSensor': ['temperatureSensor', ['../advanced/sensors']],
  'humiditySensor': ['humiditySensor', ['../advanced/sensors']],
  // heater-cooler checks its own config; not listed here, so it gets no unknown-option warnings
};

const fromCode = (src) => {
  const out = new Set();
  for (const m of src.matchAll(/\bconfig\.([A-Za-z_]\w*)/g)) {out.add(m[1]);}
  for (const m of src.matchAll(/\{([^{}]*)\}\s*=\s*(?:this\.)?config\b/g)) {
    for (const part of m[1].split(',')) {
      const key = part.split(/[:=]/)[0].trim();
      if (/^[A-Za-z_]\w*$/.test(key)) {out.add(key);}
    }
  }
  return out;
};

const fromDocs = (page) => {
  const file = path.join('docs/accessories', `${page}.md`);
  const out = new Set();
  for (const line of read(file).split('\n')) {
    const cell = line.match(/^\|([^|]*)\|/);
    if (!cell) {continue;}
    for (const m of cell[1].matchAll(/`([A-Za-z_]\w*)`/g)) {out.add(m[1]);}
  }
  return out;
};

/** The class file and every accessory class it extends. */
const chain = (file) => {
  const files = [];
  let current = file;
  while (current) {
    const src = read(`accessories/${current}.js`);
    files.push(src);
    const parent = src.match(/class \w+ extends (\w+)/);
    const req = parent && src.match(new RegExp(`const ${parent[1]} = require\\('\\./([\\w-]+)(?:\\.js)?'\\)`));
    current = req ? req[1] : null;
  }
  return files;
};

const common = new Set([
  ...fromCode(read('base/accessory.js')), ...fromCode(read('accessories/accessory.js')),
  ...fromDocs('../advanced/common-options'), ...fromDocs('../advanced/ping'), ...fromDocs('../advanced/codes'),
  'type', 'name', 'disabled', 'mqttPassword', 'mqttStateOnly',
]);

const types = {};
for (const [type, [file, docs]] of Object.entries(TYPES)) {
  const own = new Set();
  for (const src of chain(file)) {for (const k of fromCode(src)) {own.add(k);}}
  for (const page of docs) {for (const k of fromDocs(page)) {own.add(k);}}
  types[type] = [...own].filter((k) => !common.has(k)).sort();
}

const platform = new Set([...fromCode(read('platform.js')), ...fromDocs('../advanced/platform'), ...fromDocs('../advanced/sensors'),
  'platform', 'name', 'hosts', 'accessories', '_bridge', 'staticAccessories']);
for (const k of ['address', 'mac', 'isRM4', 'isRFSupported', 'port']) {platform.delete(k);}   // these belong in "hosts"

// Internal or test-only keys are never reported.
const ignore = ['isUnitTest', 'internalConfig', 'json'];
const result = {
  platform: [...platform].filter((k) => !ignore.includes(k)).sort(),
  common: [...common].filter((k) => !ignore.includes(k)).sort(),
  types: Object.fromEntries(Object.entries(types).map(([t, ks]) => [t, ks.filter((k) => !ignore.includes(k))])),
};
const json = `${JSON.stringify(result, null, 2)}\n`;
const target = path.join(root, 'helpers/knownOptions.json');

if (process.argv.includes('--check')) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  if (current !== json) {
    console.error('helpers/knownOptions.json is out of date: run node scripts/known-options.js');
    process.exit(1);
  }
} else {
  fs.writeFileSync(target, json);
  console.log(`wrote ${path.relative(root, target)}`);
}
