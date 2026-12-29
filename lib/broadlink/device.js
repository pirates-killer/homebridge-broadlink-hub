'use strict';

const dgram = require('dgram');
const dns = require('dns').promises;
const net = require('net');
const { EventEmitter } = require('events');
const P = require('./protocol');
const { lookup } = require('./deviceTypes');

class DeviceError extends Error {
  constructor(code, command) {
    super(`${P.ERRORS[code] || 'Device error'} (${code}) for command 0x${command.toString(16)}`);
    this.code = code;
  }
}

class TimeoutError extends Error {
  constructor(ms) {
    super(`No reply within ${ms} ms`);
    this.code = 'ETIMEDOUT';
  }
}

// Extra pause after a code's estimated airtime before the next request.
const AIRTIME_GUARD_MS = 40;

const formatMac = (mac) => [...mac].map((b) => b.toString(16).padStart(2, '0')).join(':');

/**
 * One BroadLink RM device.
 *
 * Control model (from the official SDK, tuned for latency):
 * - one request in flight per device; each waits for its reply, which is matched
 *   by the echoed packet counter (verified on RM4 Pro firmware), so a late reply
 *   can never be credited to the next command;
 * - the reply timeout adapts to the measured round trip (RFC 6298 style,
 *   clamped to [floor, timeout]); the official SDK uses a fixed 2000 ms, which
 *   is ~100x a real LAN round trip and stalls the queue for 2 s on a lost reply;
 * - codes are paced by their airtime (estimated from the code's pulses): the
 *   next request waits until the RM has finished transmitting, and a code's
 *   reply may take its airtime on top of the round trip. Back-to-back codes
 *   (scenes, "speed + on" from one tap) used to overlap and be answered late
 *   or dropped;
 * - codes are sent once (SDK sendcount = 1). With retries > 0 the *identical*
 *   packet (same counter) is resent, like python-broadlink;
 * - an authorisation error means the device rejected the command, so we
 *   re-authenticate and resend it;
 * - the session is kept warm by a cheap authenticated keepalive, so a reboot is
 *   noticed and re-authenticated in the background instead of on the next tap.
 *
 * kiwicam-broadlinkjs-rm method/event names are kept (sendData, enterLearning,
 * checkData, 'rawData', 'temperature', ...) so existing accessories work as-is.
 */
class RMDevice extends EventEmitter {
  constructor({ address, port = 80, mac, devtype, family, log = () => {}, debug = false,
    timeout = 2000, retries = 0, sendGap = 0, monitorInterval = 30000, adaptiveTimeout = true }) {
    super();
    this.setMaxListeners(0);

    this.host = { address, port, macAddress: formatMac(mac) };
    this.mac = Buffer.from(mac);
    this._setType(devtype, family);
    this.log = log;
    this.debug = debug;
    this.timeout = timeout;
    this.retries = retries;
    this.sendGap = sendGap;
    this.monitorInterval = monitorInterval;
    this.adaptiveTimeout = adaptiveTimeout;

    this.state = 'unknown';
    this.locked = false;        // "Lock device" is on in the BroadLink app: local control refused
    this.authenticated = false;
    this.key = P.DEFAULT_KEY;
    this.id = Buffer.alloc(4);
    this.count = Math.floor(Math.random() * 0xffff);
    this.missed = 0;
    this.stats = { requests: 0, timeouts: 0, reauths: 0, lastRtt: null };

    this._rtt = { send: null, ctl: null }; // { srtt, rttvar } per request class
    this._strictCount = false; // set once the device proves it echoes counters
    this._readyEmitted = false;
    this._queue = Promise.resolve();
    this._depth = 0;
    this._pending = null;
    this._lastTx = 0;
    this._busyUntil = 0; // RM still transmitting the previous code until then
    this._closed = false;

    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.on('message', (msg, rinfo) => this._onMessage(msg, rinfo));
    this.socket.on('error', (err) => this.log(`\x1b[31m[ERROR]\x1b[0m ${this.host.address} socket: ${err.message}`));
    // Bind once and resolve a hostname once; replies are filtered by IP.
    this._bound = Promise.all([
      new Promise((resolve) => this.socket.bind(0, resolve)),
      net.isIP(address) ? address : dns.lookup(address, { family: 4 }).then((r) => r.address, () => address),
    ]).then(([, ip]) => {this._ip = ip;}, () => { /* keep the configured address */ });
    this.socket.unref();
  }

  _setType(devtype, family) {
    const info = lookup(devtype) || family || { model: `Unknown (0x${devtype.toString(16)})`, rm4: false, rf: false };
    this.type = devtype;
    this.model = info.model;
    this.rm4 = Boolean(info.rm4);
    this.rf = Boolean(info.rf);
    // Accessories feature-detect RF support by method presence.
    for (const method of ['enterRFSweep', 'checkRFData', 'checkRFData2']) {
      if (this.rf) {delete this[method];} else {this[method] = undefined;}
    }
  }

  /** The device was away when it was added, and now says what it really is: log in again as that. */
  identify(devtype, mac, family) {
    this.mac = Buffer.from(mac);
    this.host.macAddress = formatMac(mac);
    if (devtype === this.type) {return;}
    this._setType(devtype, family);
    this.authenticated = false;
    this.authenticate().catch(() => {});
  }

  /** It answers at another address now (a new DHCP lease): go on there. */
  moveTo(address) {
    this.host.address = address;
    this._ip = address;
    this.missed = 0;
    this.authenticated = false;
    this.authenticate().catch(() => {});
  }

  // ---------------------------------------------------------------- transport

  _onMessage(msg, rinfo) {
    if (rinfo.address !== (this._ip || this.host.address)) {return;}

    if (msg.length >= 0x30 && msg[0x26] === P.CMD.HELLO_REPLY) {
      const hello = P.parseHelloReply(msg);
      if (hello) {this._setLocked(hello.isLocked);}
      this._markAlive();
      return;
    }

    const pending = this._pending;
    if (!pending) {return;}
    const decoded = P.decodePacket(msg, pending.key);
    if (!decoded || decoded.command !== pending.expect) {return;}
    if (decoded.count !== pending.count && this._strictCount) {return;}
    if (pending.expect === P.CMD.AUTH_REPLY) {this._strictCount = decoded.count === pending.count;}

    this._pending = null;
    clearTimeout(pending.timer);
    this._markAlive();
    pending.resolve(decoded);
  }

  _markAlive() {
    this.missed = 0;
    if (this.state === 'active') {return;}
    const wasInactive = this.state === 'inactive';
    this.state = 'active';
    if (wasInactive) {
      this.log(`\x1b[35m[INFO]\x1b[0m Broadlink RM device at ${this.host.address} (${this.host.macAddress}) is reachable again.`);
      // It most likely rebooted: get a fresh session now, not on the next tap.
      this.authenticated = false;
      this.authenticate().catch(() => {});
    }
  }

  _markMissed() {
    this.missed += 1;
    this.stats.timeouts += 1;
    if (this.missed >= 3 && this.state !== 'inactive') {
      this.state = 'inactive';
      this.log(`\x1b[33m[WARNING]\x1b[0m Broadlink RM device at ${this.host.address} (${this.host.macAddress}) is not responding.`);
    }
  }

  /** The device's "Lock device" setting, from its hello replies (and a working login). */
  _setLocked(locked, { quiet = false } = {}) {
    locked = Boolean(locked);
    if (this.locked === locked) {return;}
    this.locked = locked;
    if (!quiet) {
      this.log(locked
        ? `\x1b[33m[WARNING]\x1b[0m Broadlink RM device at ${this.host.address} (${this.host.macAddress}) is locked. Turn off "Lock device" in the BroadLink app; until then its accessories show "No Response".`
        : `\x1b[35m[INFO]\x1b[0m Broadlink RM device at ${this.host.address} (${this.host.macAddress}) is unlocked again.`);
    }
    this.emit('locked', locked);
  }

  /** Why the device can't be used now, or null. Accessories answer "No Response" meanwhile. */
  availability() {
    // A session made before it was locked can keep working: only refuse when we have none.
    if (this.locked && !this.authenticated) {return 'is locked in the BroadLink app (turn off "Lock device" there)';}
    if (this.state === 'inactive') {return 'is not responding';}
    return null;
  }

  /** Ask the device for a hello: its reply carries the lock flag. */
  _sendHello() {
    try {
      const hello = P.buildHello('0.0.0.0', this.socket.address().port);
      this.socket.send(hello, this.host.port, this._ip || this.host.address, () => {});
    } catch { /* socket not ready or closed */ }
  }

  /** Reply timeout for a request class: learned from round trips, clamped. */
  _timeoutFor(kind) {
    const r = this._rtt[kind];
    if (!this.adaptiveTimeout || !r || kind === 'auth') {return this.timeout;}
    const floor = kind === 'send' ? 400 : 250;
    return Math.round(Math.min(this.timeout, Math.max(floor, r.srtt + 4 * r.rttvar)));
  }

  _sampleRtt(kind, ms) {
    this.stats.lastRtt = ms;
    if (kind === 'auth') {return;}
    const r = this._rtt[kind];
    if (!r) {
      this._rtt[kind] = { srtt: ms, rttvar: ms / 2 };
    } else {
      r.rttvar = 0.75 * r.rttvar + 0.25 * Math.abs(r.srtt - ms);
      r.srtt = 0.875 * r.srtt + 0.125 * ms;
    }
  }

  _build(command, payload, key) {
    this.count = (this.count + 1) & 0xffff;
    const packet = P.encodePacket({
      devtype: this.type, command, count: this.count, mac: this.mac, id: this.id, key, payload,
    });
    return { packet, count: this.count, command, key };
  }

  /**
   * Send a built packet and wait for its reply.
   * `airtime` (codes only): how long the RM will be busy transmitting it. The
   * next request is held until that has passed, so codes never overlap on air
   * (an RM that is still transmitting answers late or drops the request), and
   * this request's reply may take that long on top of the network round trip.
   */
  async _exchange({ packet, count, command, key }, kind, airtime = 0) {
    await this._bound;
    const wait = Math.max(this.sendGap - (Date.now() - this._lastTx), this._busyUntil - Date.now());
    if (wait > 0) {await new Promise((r) => setTimeout(r, wait));}

    const expect = command === P.CMD.AUTH ? P.CMD.AUTH_REPLY : P.CMD.COMMAND_REPLY;
    const base = this._timeoutFor(kind);
    const ms = airtime ? Math.round(Math.min(Math.max(base, airtime + 400), this.timeout + airtime)) : base;
    this.stats.requests += 1;

    return new Promise((resolve, reject) => {
      const t0 = process.hrtime.bigint();
      const timer = setTimeout(() => {
        this._pending = null;
        reject(new TimeoutError(ms));
      }, ms);
      this._pending = {
        expect, key, count, timer,
        resolve: (reply) => {
          const rtt = Number(process.hrtime.bigint() - t0) / 1e6;
          // Learn the network part only: an RM that replies after transmitting
          // adds the airtime, which must not inflate the timeout for short codes.
          this._sampleRtt(kind, rtt > airtime ? rtt - airtime : rtt);
          if (this.debug) {this.log(`\x1b[33m[DEBUG]\x1b[0m ${this.host.address} <- 0x${reply.command.toString(16)} #${count} err=${reply.error} ${rtt.toFixed(1)} ms`);}
          resolve(reply);
        },
      };
      this._lastTx = Date.now();
      if (airtime) {this._busyUntil = Math.max(this._busyUntil, this._lastTx + airtime + AIRTIME_GUARD_MS);}
      this.socket.send(packet, this.host.port, this._ip, (err) => {
        if (!err) {return;}
        clearTimeout(timer);
        this._pending = null;
        reject(err);
      });
    });
  }

  /** Serialise work on this device. */
  _enqueue(fn) {
    this._depth += 1;
    const run = this._queue.then(fn, fn).finally(() => {this._depth -= 1;});
    this._queue = run.catch(() => {});
    return run;
  }

  async _authenticateNow() {
    this.key = P.DEFAULT_KEY;
    this.id = Buffer.alloc(4);
    let reply;
    try {
      reply = await this._exchange(this._build(P.CMD.AUTH, P.buildAuthPayload(), P.DEFAULT_KEY), 'auth');
    } catch (err) {
      if (err.code === 'ETIMEDOUT') {this._markMissed();}
      throw err;
    }
    if (reply.error !== 0) {throw new DeviceError(reply.error, P.CMD.AUTH);}
    const auth = P.parseAuthReply(reply.payload);
    if (!auth) {throw new Error('Malformed auth reply');}
    this.id = auth.id;
    this.key = auth.key;
    this.authenticated = true;
    this._setLocked(false);
    if (!this._readyEmitted) {
      this._readyEmitted = true;
      this.emit('deviceReady', this);
    }
  }

  authenticate() {
    return this._enqueue(() => (this.authenticated ? undefined : this._authenticateNow()));
  }

  /**
   * Send an RM sub-command and return the unframed reply data.
   * @param {object} opts  retries: resends of the identical packet after a timeout
   */
  rmCommand(subcommand, data = Buffer.alloc(0), { retries = 0 } = {}) {
    if (this._closed) {return Promise.reject(new Error('Device closed'));}
    const kind = subcommand === P.RM.SEND_DATA ? 'send' : 'ctl';
    const airtime = subcommand === P.RM.SEND_DATA ? P.estimateAirtime(data) : 0;
    return this._enqueue(async () => {
      const payload = P.frameRM(this.rm4, subcommand, data);
      let reauthed = false;
      let built = null;
      for (let attempt = 0; ;) {
        try {
          if (!this.authenticated) {
            await this._authenticateNow();
            built = null;
          }
          built = built || this._build(P.CMD.COMMAND, payload, this.key);
          const reply = await this._exchange(built, kind, airtime);
          if (P.AUTH_ERRORS.has(reply.error) && !reauthed) {
            // Rejected before execution, so resending is safe.
            reauthed = true;
            this.stats.reauths += 1;
            this.authenticated = false;
            continue;
          }
          if (reply.error !== 0) {throw new DeviceError(reply.error, subcommand);}
          return P.unframeRM(this.rm4, reply.payload).data;
        } catch (err) {
          if (err.code !== 'ETIMEDOUT') {throw err;}
          this._markMissed();
          if (attempt >= retries) {
            // Check the session in the background so the next command is fast.
            setImmediate(() => this._keepalive());
            throw err;
          }
          attempt += 1;
        }
      }
    });
  }

  // ---------------------------------------------------------------- liveness

  /**
   * Cheap authenticated round trip (sensor query). Any reply proves the device
   * is alive; an auth error triggers a re-auth inside rmCommand; -4 (no sensor)
   * still proves the session is valid.
   */
  async _keepalive() {
    if (this._closed || this._depth > 0) {return;} // busy: real traffic proves liveness
    if (!this.authenticated) {
      // Refused logins are what a locked device does: its hello reply says whether it's that.
      await this.authenticate().catch(() => this._sendHello());
      return;
    }
    const sub = this.rm4 ? P.RM.CHECK_SENSORS : P.RM.CHECK_TEMPERATURE;
    await this.rmCommand(sub).catch((err) => {
      if (err.code === 'ETIMEDOUT') {this.authenticated = false;} // re-auth on the next tick
    });
  }

  startMonitoring() {
    if (this._monitor || !this.monitorInterval) {return;}
    this._monitor = setInterval(() => this._keepalive(), this.monitorInterval);
    this._monitor.unref();
  }

  close() {
    this._closed = true;
    clearInterval(this._monitor);
    try {this.socket.close();} catch { /* already closed */ }
  }

  // ------------------------------------------------- legacy (kiwicam) facade

  _quiet(promise, what, silent = [-10]) {
    return promise.catch((err) => {
      if (silent.includes(err.code)) {return null;} // e.g. -10: nothing learned yet (normal while polling)
      if (this.debug || err.code !== 'ETIMEDOUT') {
        this.log(`\x1b[31m[ERROR]\x1b[0m ${this.host.address} ${what}: ${err.message}`);
      }
      return null;
    });
  }

  /** Send an IR/RF code. Resolves true when the device acknowledged it. */
  async sendData(data) {
    try {
      await this.rmCommand(P.RM.SEND_DATA, data, { retries: this.retries });
      return true;
    } catch (err) {
      this.log(`\x1b[31m[ERROR]\x1b[0m ${this.host.address} (${this.host.macAddress}) code not acknowledged: ${err.message}`);
      return false;
    }
  }

  enterLearning() {
    return this._quiet(this.rmCommand(P.RM.ENTER_LEARNING), 'enterLearning');
  }

  cancelLearn() {
    return this._quiet(this.rmCommand(P.RM.CANCEL_SWEEP), 'cancelLearn');
  }

  async checkData() {
    const data = await this._quiet(this.rmCommand(P.RM.CHECK_DATA), 'checkData');
    if (data && data.length && data.some((b) => b !== 0)) {this.emit('rawData', data);}
    return data;
  }

  async checkTemperature() {
    const sub = this.rm4 ? P.RM.CHECK_SENSORS : P.RM.CHECK_TEMPERATURE;
    // -4: model has no sensor (e.g. RM mini without the sensor cable)
    const data = await this._quiet(this.rmCommand(sub), 'checkTemperature', [-4, -10]);
    if (!data || data.length < 2) {return null;}
    let temperature;
    let humidity;
    if (this.rm4) {
      temperature = data.readInt8(0) + data.readInt8(1) / 100; // signed, as python-broadlink
      if (data.length >= 4) {humidity = data[2] + data[3] / 100;}
    } else {
      temperature = data.readInt8(0) + data.readInt8(1) / 10; // signed, as python-broadlink
    }
    this.emit('temperature', temperature, humidity);
    return { temperature, humidity };
  }

  checkHumidity() {
    return this.checkTemperature();
  }

  enterRFSweep() {
    return this._quiet(this.rmCommand(P.RM.SWEEP_FREQUENCY), 'enterRFSweep');
  }

  async checkRFData() {
    const data = await this._quiet(this.rmCommand(P.RM.CHECK_FREQUENCY), 'checkRFData');
    if (data && data[0] === 1) {this.emit('rawRFData', data.subarray(0, 1));}
    return data;
  }

  async checkRFData2() {
    const data = await this._quiet(this.rmCommand(P.RM.FIND_RF_PACKET), 'checkRFData2');
    if (data && (data[0] === 1 || this.rm4)) {this.emit('rawRFData2', data.subarray(0, 1));}
    return data;
  }
}

module.exports = { RMDevice, DeviceError, TimeoutError, formatMac };
