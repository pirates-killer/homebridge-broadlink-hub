'use strict';

// What if anything happens in any order: random options, taps, scenes, failing codes, a BroadLink
// that goes away and restarts of Homebridge, against a device that does what the codes say. When
// it is quiet again, Home must show what the device is really doing.
//
// Every run has a number; a failure names it. WHAT_IF_SEED=n starts from another one,
// WHAT_IF_RUNS=n does more of them.

const { expect } = require('chai');
const { make, restart, failOnBackgroundErrors, wait } = require('./helpers/reviewKit');
const type = (name) => require(`../accessories/${name}`);

const SEED = Number(process.env.WHAT_IF_SEED || 1);
const RUNS = Number(process.env.WHAT_IF_RUNS || 40);

/** Small seeded random generator (mulberry32). */
const random = (seed) => {
  let a = seed * 2654435761 >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)], shuffle: (list) => list.map((x) => [next(), x]).sort((x, y) => x[0] - y[0]).map(([, x]) => x) };
};

const common = (r) => ({
  ...(r.chance(.3) ? { allowResend: r.pick([true, false]) } : {}),
  ...(r.chance(.1) ? { delay: .02 } : {}),
  ...(r.chance(.3) ? { resendDataAfterReload: true, resendDataAfterReloadDelay: .02 } : {}),
});
const power = { on: 'ON', off: 'OFF' };
const list = [{ data: 'ON', pause: .02 }, { data: 'NOISE' }];
const auto = (r) => (r.chance(.2) ? { enableAutoOff: true, onDuration: .1 } : {});
const onOff = (code, d) => {
  if (code === 'ON') {d.on = true;}
  if (code === 'OFF') {d.on = false;}
};

// Each: options, one request of HomeKit (several writes in any order), what a code does to the
// device, and what Home shows of it. `levels` only counts when no code failed and nothing restarted.
const KINDS = {
  switch: {
    types: ['switch', 'outlet'],
    config: (r) => ({ data: r.chance(.3) ? { on: list, off: 'OFF' } : power, ...auto(r) }),
    request: (r) => ({ On: r.chance(.5) }),
    device: onOff,
    home: (s) => ({ on: Boolean(s.switchState) }),
  },
  tv: {
    types: ['tv'],
    config: (r) => ({ data: power, ...auto(r) }),
    request: (r) => ({ Active: r.pick([0, 1]) }),
    device: onOff,
    home: (s) => ({ on: Boolean(s.switchState) }),
  },
  'one-button switch': {
    types: ['switch', 'light'],
    config: () => ({ data: { on: 'POWER', off: 'POWER' }, onDelay: .01, allowResend: undefined }),
    request: (r) => ({ On: r.chance(.5) }),
    device: (code, d) => {if (code === 'POWER') {d.on = !d.on;}},
    home: (s) => ({ on: Boolean(s.switchState) }),
  },
  light: {
    types: ['light'],
    config: (r) => ({ onDelay: .02, useLastKnownBrightness: r.chance(.5), data: { ...power, ...(r.chance(.2) ? { on: list } : {}), brightness20: 'B20', brightness60: 'B60', brightness100: 'B100', hue0: 'C0', hue120: 'C120', hue240: 'C240', white: 'WHITE' }, ...auto(r) }),
    request: (r) => r.pick([
      () => ({ On: r.chance(.5) }),
      () => ({ On: true, Brightness: r.pick([20, 60, 100]) }),
      () => ({ Brightness: r.pick([0, 20, 60, 100]) }),
      () => ({ On: false, Brightness: 0 }),
      () => ({ Hue: r.pick([0, 120, 240]), Saturation: r.pick([0, 50, 100]) }),
      () => ({ On: true, Brightness: r.pick([20, 60]), Hue: r.pick([0, 120, 240]), Saturation: r.pick([0, 100]) }),
    ])(),
    device: (code, d) => {
      onOff(code, d);
      if (d.on && code[0] === 'B') {d.brightness = Number(code.slice(1));}
      if (d.on && code[0] === 'C') {d.colour = code;}
      if (d.on && code === 'WHITE') {d.colour = code;}
    },
    home: (s) => ({ on: Boolean(s.switchState) }),
    levels: (s, d) => ({ brightness: s.brightness, ...(d.colour ? { colour: s.saturation < 10 ? 'WHITE' : `C${s.hue || 0}` } : {}) }),
  },
  fan: {
    types: ['fan', 'air-purifier'],
    config: (r) => ({ speedSettle: r.pick([0, .03]), onWithSpeed: r.pick([undefined, 'both']), alwaysResetToDefaults: false, data: { ...power, ...(r.chance(.2) ? { on: list } : {}), fanSpeed25: 'F25', fanSpeed50: 'F50', fanSpeed100: 'F100', targetStateAuto: 'AUTO', targetStateManual: 'MANUAL' }, ...auto(r) }),
    request: (r) => r.pick([
      () => ({ Active: r.pick([0, 1]) }),
      () => ({ Active: 1, RotationSpeed: r.pick([25, 50, 100]) }),
      () => ({ Active: 0, RotationSpeed: r.pick([0, 50]) }),
      () => ({ RotationSpeed: r.pick([0, 25, 50, 100]) }),
    ])(),
    // The awkward kind: a speed button starts it
    device: (code, d) => {
      onOff(code, d);
      if (code[0] === 'F') {d.on = true; d.speed = Number(code.slice(1));}
    },
    home: (s) => ({ on: Boolean(s.switchState) }),
    levels: (s, d) => (d.speed ? { speed: s.fanSpeed } : {}),
  },
  'fan without an on button': {
    types: ['fan'],
    config: (r) => ({ speedSettle: .03, onWithSpeed: r.pick([undefined, 'speed']), data: { on: 'F25', off: 'OFF', fanSpeed25: 'F25', fanSpeed50: 'F50', fanSpeed100: 'F100' }, ...auto(r) }),
    request: (r) => KINDS.fan.request(r),
    device: (code, d) => KINDS.fan.device(code, d),
    home: (s) => ({ on: Boolean(s.switchState) }),
  },
  lock: {
    types: ['lock'],
    config: (r) => ({ lockDuration: .02, unlockDuration: .02, data: { lock: 'LOCK', unlock: 'UNLOCK' }, ...(r.chance(.4) ? { autoLockDelay: .06 } : {}) }),
    request: (r) => ({ LockTargetState: r.pick([0, 1]) }),
    start: { lockCurrentState: 1, lockTargetState: 1 }, first: { locked: 1 },
    device: (code, d) => {d.locked = code === 'LOCK' ? 1 : 0;},
    home: (s) => ({ locked: s.lockCurrentState }), also: (s) => [s.lockTargetState, s.lockCurrentState],
  },
  'one-button lock': {
    types: ['lock'],
    config: () => ({ lockDuration: .02, unlockDuration: .02, data: { lock: 'POWER', unlock: 'POWER' }, allowResend: undefined }),
    request: (r) => ({ LockTargetState: r.pick([0, 1]) }),
    start: { lockCurrentState: 1, lockTargetState: 1 }, first: { locked: 1 },
    device: (code, d) => {d.locked = 1 - d.locked;},
    home: (s) => ({ locked: s.lockCurrentState }), also: (s) => [s.lockTargetState, s.lockCurrentState],
  },
  garage: {
    types: ['garageDoorOpener'],
    config: (r) => ({ openDuration: .03, closeDuration: .03, data: { open: 'OPEN', close: 'CLOSE' }, ...(r.chance(.4) ? { autoCloseDelay: .06 } : {}) }),
    request: (r) => ({ TargetDoorState: r.pick([0, 1]) }),
    start: { doorCurrentState: 1, doorTargetState: 1 }, first: { closed: 1 },
    device: (code, d) => {d.closed = code === 'CLOSE' ? 1 : 0;},
    home: (s) => ({ closed: s.doorCurrentState }), also: (s) => [s.doorTargetState, s.doorCurrentState],
  },
  blind: {
    types: ['windowCovering', 'window'],
    config: (r) => ({ totalDurationOpen: .1, totalDurationClose: .1, initialDelay: .01, data: { open: 'OPEN', close: 'CLOSE', stop: 'STOP', ...(r.chance(.3) ? { openCompletely: 'OPEN', closeCompletely: 'CLOSE' } : {}) } }),
    request: (r) => ({ TargetPosition: r.pick([0, 100]) }),
    start: { currentPosition: 0, targetPosition: 0, positionState: 2 }, first: { position: 0 },
    device: (code, d) => {
      if (code === 'OPEN') {d.position = 100;}
      if (code === 'CLOSE') {d.position = 0;}
    },
    home: (s) => ({ position: s.currentPosition }), also: (s) => [s.targetPosition, s.currentPosition], still: (s) => s.positionState === 2,
  },
  'air conditioner': {
    types: ['aircon'],
    config: (r) => ({ pseudoDeviceTemperature: 21, defaultCoolTemperature: 20, defaultHeatTemperature: 24, ...(r.chance(.3) ? { preventResendHex: r.chance(.5), allowResend: undefined } : {}), ...(r.chance(.3) ? { turnOnWhenOff: true } : {}),
      data: { on: 'ON', off: 'OFF', cool20: 'M2T20', cool24: 'M2T24', heat20: 'M1T20', heat24: 'M1T24', auto20: 'M3T20', auto24: 'M3T24' }, ...(r.chance(.2) ? { enableAutoOff: true, onDuration: 1 } : {}) }),
    request: (r) => r.pick([
      () => ({ TargetHeatingCoolingState: r.pick([0, 1, 2, 3]) }),
      () => ({ TargetTemperature: r.pick([20, 24]) }),
      () => ({ TargetHeatingCoolingState: r.pick([1, 2, 3]), TargetTemperature: r.pick([20, 24]) }),
    ])(),
    first: { mode: 0 },
    device: (code, d) => {
      if (code === 'OFF') {d.mode = 0;}
      const full = code.match(/^M(\d)T(\d+)$/);
      if (full) {d.mode = Number(full[1]); d.temperature = Number(full[2]);}
    },
    home: (s) => ({ mode: s.targetHeatingCoolingState }),
    levels: (s, d) => (d.mode ? { temperature: s.targetTemperature } : {}),
    settle: 1.6,
  },
  'heater-cooler': {
    types: ['heater-cooler'],
    config: () => {
      const codes = (mode) => ({ on: 'ON', off: 'OFF', temperatureCodes: Object.fromEntries([20, 24].map((t) => [t, Object.fromEntries([50, 100].map((s) => [`rotationSpeed${s}`, { swingOn: `M${mode}T${t}S${s}W1`, swingOff: `M${mode}T${t}S${s}W0` }]))])) });
      return { defaultNowTemperature: 21, noHumidity: true, coolingThresholdTemperature: 24, heatingThresholdTemperature: 20, minTemperature: 16, maxTemperature: 30, data: { heat: codes(1), cool: codes(2) } };
    },
    request: (r) => r.pick([
      () => ({ Active: r.pick([0, 1]) }),
      () => ({ Active: 1, TargetHeaterCoolerState: r.pick([1, 2]) }),
      () => ({ TargetHeaterCoolerState: r.pick([1, 2]) }),
      () => ({ HeatingThresholdTemperature: r.pick([20, 24]) }),
      () => ({ CoolingThresholdTemperature: r.pick([20, 24]) }),
      () => ({ RotationSpeed: r.pick([50, 100]) }),
      () => ({ SwingMode: r.pick([0, 1]) }),
    ])(),
    device: (code, d) => {
      onOff(code, d);
      const full = code.match(/^M(\d)T(\d+)S(\d+)W(\d)$/);
      if (full) {d.on = true; [d.mode, d.temperature, d.speed, d.swing] = full.slice(1).map(Number);}
    },
    home: (s) => ({ on: Boolean(s.active) }),
    levels: (s, d) => (d.on ? { mode: s.targetHeaterCoolerState, temperature: s.targetHeaterCoolerState === 2 ? s.coolingThresholdTemperature : s.heatingThresholdTemperature, speed: s.rotationSpeed, swing: s.swingMode } : {}),
    settle: 1.5,
  },
};

const run = async (kind, seed, { failures, restarts }) => {
  const r = random(seed);
  const Type = type(r.pick(kind.types));
  const config = { ...common(r), ...kind.config(r) };
  // Half a sequence that got through: nobody can know what the device made of it
  if (failures && Array.isArray(config.data.on)) {config.data = { ...config.data, on: 'ON' };}
  const model = { on: false, ...kind.first };
  const story = [JSON.stringify(config)];

  let now = make(Type, config, kind.start ? { saved: kind.start } : {});
  const { device } = now;
  let failing = false;
  let away = null;
  device.availability = () => away;
  let queue = Promise.resolve();
  device.sendData = (buffer, debug, code) => (queue = queue.then(async () => { // one at a time, in order
    await wait(.001 + r.next() * .004);
    const ok = !failing && !away;
    story.push(`${ok ? '' : 'FAILED '}${code}`);
    if (ok) {kind.device(code, model);}
    return ok;
  }));

  const quiet = () => wait((kind.settle || .35) + (config.delay ? .2 : 0));
  const steps = 3 + Math.floor(r.next() * 6);
  for (let i = 0; i < steps; i++) {
    if (failures) {failing = r.chance(.3);}
    if (failures && r.chance(.1)) {
      story.push('(away)');
      away = 'does not respond';
      setTimeout(() => {story.push('(back)'); away = null;}, 40);
    }
    if (restarts && r.chance(.25)) {
      failing = false;
      await quiet();
      story.push('(restart)');
      now.accessory.reset();
      const saved = { ...now.state };
      now = restart(Type, config, saved, device);
      await wait(.03);
    }
    const request = r.shuffle(Object.entries(kind.request(r)));
    story.push(`tap ${request.map(([c, v]) => `${c}=${v}`).join('+')}`);
    await Promise.all(request.map(([c, v]) => now.tap(Characteristic[c], v)));
    await wait(r.pick([0, .005, .02, .06, .15]));
  }
  failing = false;
  await quiet();
  if (failures) {await wait(1.2);} // timers that waited for the BroadLink

  const { state } = now;
  const is = (keys) => Object.fromEntries(Object.keys(keys).map((k) => [k, model[k]]));
  const why = `run ${seed}\n  ${story.join('\n  ')}\n  device: ${JSON.stringify(model)}\n  home:   ${JSON.stringify(state)}\n`;
  const home = kind.home(state);
  expect(home, why).to.eql(is(home));
  if (kind.also) {expect(kind.also(state)[0], `target, ${why}`).to.equal(kind.also(state)[1]);}
  if (kind.still) {expect(kind.still(state), `still moving, ${why}`).to.equal(true);}
  if (kind.levels && !failures && !restarts && model.on !== false) {
    const levels = kind.levels(state, model);
    expect(levels, why).to.eql(is(levels));
  }
  now.accessory.reset();
};

describe('what if anything happens in any order', () => {
  failOnBackgroundErrors();

  for (const [name, kind] of Object.entries(KINDS)) {
    // One button for on and off can only be followed as long as every code gets through
    const oneButton = name.startsWith('one-button');
    const variants = { 'taps and scenes': {}, 'with restarts': { restarts: true }, ...(oneButton ? {} : { 'with failing codes': { failures: true } }) };

    describe(name, () => {
      // All at once: most of the time is waiting
      const results = {};
      before(() => {
        for (const [what, options] of Object.entries(variants)) {
          results[what] = Promise.allSettled(Array.from({ length: RUNS }, (_, i) => run(kind, SEED + i, options)));
        }
      });

      for (const what of Object.keys(variants)) {
        it(what, async () => {
          const failed = (await results[what]).filter(({ status }) => status === 'rejected').map(({ reason }) => reason);
          if (failed.length) {failed[0].message = `${failed.length} of ${RUNS} runs. ${failed[0].message}`; throw failed[0];}
        }).timeout(60000);
      }
    });
  }
});
