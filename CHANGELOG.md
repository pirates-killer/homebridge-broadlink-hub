# Changelog

All notable changes to this project are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project uses [Semantic Versioning](https://semver.org/).

## [0.4.3] - 2026-12-30

Homebridge's review found two cases where a code goes out, or doesn't, when nobody expects it. This version checks the same question for every accessory type and every option: *what if* Homebridge restarts, the device is off, Home already shows that state, two taps come together, or the BroadLink is away?

### Fixed

**After a restart with `resendDataAfterReload`**
- A device that was **off** only gets its off code. A heater-cooler, light, fan, air purifier or humidifier also got its temperature, brightness or speed, which could turn it on.
- Nothing is **unlocked or opened** again, blinds don't get *stop*, swing is not switched over, and a device with one button for on and off is left alone.
- A light gets its brightness and colour back, an AC with mode buttons its mode. It waits for a BroadLink that starts later, and a new accessory sends nothing.

**After any restart**
- An automatic off, on, lock or close that was waiting is no longer forgotten.
- A door or lock that was moving is shown where it ended. A blind that was moving is shown fully open or closed, as nothing stopped it.
- A fan with `alwaysResetToDefaults` keeps showing its speed.

**Asking for the state Home already shows**
- A **lock** sends its code, for a door that was opened with a key.
- A **one-button** lock or garage door (the same code for both) doesn't: closing a closed door used to open it.
- `"preventResendHex": false` works for every type, and an AC with `preventResendHex` doesn't repeat the same temperature.

**While the device is off**
- Heater-cooler: a new mode, temperature, speed or swing is only saved. It used to send a code that could turn the device on.
- Fan: a speed waits for the next "on". Speed 0 turns the fan off; it used to send the lowest speed.
- Light: brightness 0 turns the light off once. It could no longer be turned on afterwards.

**Taps and scenes**
- An AC scene with a mode **and a temperature** uses that temperature, not the default of the mode.
- Turning a heater-cooler off within a second of turning it on keeps it off.
- "Off" during a list of codes for "on" is sent completely, and nothing of "on" follows.
- A light gets its `onDelay` when "on" comes with a brightness, white and colours are never mixed up, and a colour also turns off the `exclusives`.
- A one-button fan (`speedCycle`) counts from the right speed after a restart.
- A `delay` of 9 seconds or more no longer shows *No Response*.

**When the BroadLink is away, or a code fails**
- An automatic off, lock or close waits until the BroadLink is back, and an automatic lock or close that failed is tried again.
- A door, lock or blind that is moving no longer stays on *opening* or *closing*.
- Swing, direction and child lock without a code go back instead of showing a state the device doesn't have. TV keys show *No Response*, like the other controls.

**Automatic off and ping**
- Fans turn off automatically also when their speed wasn't changed. A change of speed or colour no longer cancels an automatic off.
- Ping only sends a code when the device really changed, and `pingGrace` counts from the last tap.

**Sensors and humidifiers**
- An MQTT reading is shown, and acted on, when it arrives. It used to wait for the next check, up to 10 minutes. The heater-cooler and humidity sensor also read again by themselves.
- A 1-Wire sensor and a plain MQTT temperature no longer show a humidity.
- A new humidifier no longer shows *off* right after it is turned on, and starts in the mode that Home shows. One without a `fanOnly` code goes on again after a pause.

### Changed
- `disableAutomaticOff` / `disableAutomaticOn` also work for fans, `stepSize` for every fan type, and `stateless` for the older multi and repeat switches.
- The documentation now says what `allowResend` does for each type. It was only the default for some.

## [0.4.2] - 2026-12-29

More from Homebridge's review: what happens after a power cut, when Homebridge is ready before the router and the BroadLink.

### Fixed
- **The search for the BroadLink goes on until it is found.** It used to end after a minute, and then nothing worked until Homebridge was restarted.
- **Accessories show *No Response* while their BroadLink has not been found**, not the state from last time. Sensors that read from a file or MQTT don't need one and keep working.
- A BroadLink that comes back with **another IP address** is found there (automatic search).
- A BroadLink in the device list that **starts later than Homebridge** was treated as the wrong model until a restart, if its *RM4* and *RF* flags weren't set.
- An empty device list (`"hosts": []`), which the settings page saved for new users, switched the automatic search off.
- Lock and garage door: a tap **without a code** for it gives an error instead of showing *locked* or *closed*. One that locks or closes by itself (`autoLockDelay` / `autoCloseDelay` without a code) works as before.

### Added
- The log says so when it finds a BroadLink product that is not an RM remote. Those are not supported.

## [0.4.1] - 2026-12-29

Fixes from Homebridge's review of the plugin, and from checking every accessory type for the same kinds of problem.

### Fixed

**A tile no longer shows a state the device never got**
- Lock and garage door: when a code fails, HomeKit gets an error and the tile never changes to *locked* or *closed*. The same goes for automatic locking and closing. Unlocking during an automatic lock is no longer shown as *locked* afterwards, and neither is an unlocked lock after a restart with `resendDataAfterReload`.
- Air conditioner, heater-cooler, humidifier, air purifier, blinds, lights, fan speed and TV input: the current state, position or speed only changes once the code is confirmed. A light or fan speed that failed is sent again on the next try.
- An automatic "off" that fails (switch, outlet, light, TV, air conditioner) is tried again after `onDuration`.
- Air purifier: shows *purifying* while on. It always showed *inactive*.

**Codes that were not sent**
- Air conditioner: codes learned on the settings page (saved as text) are sent. Before, only `{ "data": … }` was, while the log said the temperature was sent.
- All accessories accept a code as text, as `{ "data": … }` or as a list of either.
- Air conditioner: turning it on while the room was exactly at the target temperature sent nothing. So did changing from Auto to Cool with `preventResendHex`.
- Heater-cooler: a temperature without a code is reported and goes back, instead of sending an empty code.

**Homebridge no longer stops when**
- a temperature has no code, or a temperature or humidity file is missing or unreadable;
- automatic heating or cooling turns the air conditioner off, or you do shortly after it started;
- a 1-Wire sensor is below zero, a blind has a duration of 0, or a light's `exclusives` isn't a list.

**No reading is not 0 degrees**
- With the MQTT broker offline, no message yet, or a message that isn't a number, accessories keep the last value. Automatic heating, cooling and humidifying only act on a real reading.
- Sensors that never had a reading show *No Response* instead of 0. Files can contain negative temperatures.

**Wrong or double codes**
- Air purifier: `targetStateAuto` and `targetStateManual` were swapped. **If you swapped them in your config to make it work, swap them back.**
- Heater-cooler without temperature codes: "on" was sent twice, which switched a toggle straight off again. A list as `on` code no longer grows with every use.
- Air conditioner: the automatic "off" and, with `replaceAutoMode`, the "on" code were sent twice.
- Humidifier: the power code goes before the mode code.
- Learn buttons answer HomeKit when no BroadLink is found.

## [0.4.0] - 2026-12-26

### Added
- Fan: **When turned on with a speed, send** (`onWithSpeed`) chooses what goes out when the Home app sends "on" and a speed together: automatic, only the speed code, or the on code and then the speed code. See [turning on](https://pirates-killer.github.io/homebridge-broadlink-hub/#/accessories/fan?id=turning-on).

### Fixed
- Fan: turning it on in the Home app sent two codes even when the `on` code is the same as one of the speed codes. Automatic, the default, now sends one. Fans with a separate `on` code work as before.

## [0.3.1] - 2026-12-15

### Fixed
- TV speaker: tells HomeKit the volume can only be stepped up or down (the Remote's volume buttons), instead of promising a volume level IR can't report.

### Added
- Homebridge 2.5+: a clear warning when HomeKit is switched off for the bridge (Matter only), as the accessories would then not appear in the Home app.

## [0.3.0] - 2026-12-15

Ready for Homebridge's *Verified* review: every current requirement is met.

### Changed
- **Always a dynamic platform.** Homebridge keeps the accessories in its cache in every setup; the old static mode is gone. Accessory IDs are unchanged, so rooms, scenes and automations stay.
- **Several blocks on the main bridge** (configs from before 0.3.0) are combined at startup, so nothing disappears from the Home app. The settings page shows a **Combine** button that makes this permanent. See [one block per bridge](https://pirates-killer.github.io/homebridge-broadlink-hub/#/advanced/platform?id=one-block-per-bridge).
- `staticAccessories` is no longer supported and is ignored, with a warning.
- State is always stored in the Homebridge storage folder. The old, undocumented `homebridgeDirectory` option is ignored (with a warning).

### Fixed
- A locked BroadLink ("Lock device" on in the BroadLink app) is reported once, not every 2 seconds while discovery runs.
- Errors in background work (sensor polling, ping/ARP checks, delayed tile updates) are caught and logged instead of reaching Homebridge as unhandled errors.

## [0.2.1] - 2026-12-15
- New logo, shown in the README, the docs and a header at the top of the settings page (version, guide, GitHub, report a problem). `supports-hap` keyword for the Homebridge UI.

## [0.2.0] - 2026-12-12

### Added
- **Cached accessories.** Homebridge now keeps the plugin's accessories in its cache, so HomeKit
  can't forget one (with its room, scenes and automations) because a start went wrong. An
  accessory with a config error stays and shows *No Response*; only one removed from the
  config, or disabled, leaves HomeKit. The IDs are unchanged, so updating keeps everything.
  Several `BroadlinkRM` blocks on one bridge stay uncached (Homebridge allows one per bridge;
  use child bridges); `staticAccessories: true` turns it off.
- **Unconfirmed codes.** If the BroadLink doesn't confirm a code, the tile goes back to what it
  showed and the log says so, instead of showing a state the device never got.
- ***No Response* while the BroadLink is locked or not responding**, with the reason in the log.
  A device locked in the BroadLink app after startup is now recognised too, and unlocking it is
  noticed at the next login.
- **Unknown options** are listed at startup with the closest known name ("did you mean").

### Fixed
- A quoted `true` / `false` or number in an accessory's config stopped the whole Homebridge
  process. It now fails that accessory only, with the reason.
- An IR code made only of digits was taken for a quoted number (and stopped Homebridge).

## [0.1.3] - 2026-12-12

### Fixed
- Fan speed one step behind the Home app. Moving the speed slider sends a speed while the slider
  is still moving and then the final one, within a second, and both codes were sent. Many fans act
  only on the first of two codes that close together, so the fan ended at the in-between speed
  and caught up only on the next move. The fan now waits for the slider to settle (`speedSettle`,
  default 0.8 s) and sends only the final speed; turning the fan off drops a waiting speed.

## [0.1.2] - 2026-12-02

### Changed
- No changes to the plugin itself. Releases are now published by GitHub Actions through npm Trusted
  Publishing, so the npm page shows provenance: which commit and workflow built the package.
- `package-lock.json` version brought in line with `package.json` (it was left at an older version).

## [0.1.1] - 2026-11-22

### Fixed
- Codes sent back to back (scenes, or one Home-app tap that changes two things, such as fan speed and power) could reach the BroadLink while it was still transmitting the previous code. It then answered late (logged as `code not acknowledged`) or, with the old plugin which never waited for replies, dropped the code. Each code's airtime is now calculated from its pulse data: the next code waits until the previous one has been transmitted, and a code's reply may take its airtime on top of the network round trip. Short IR codes keep their fast pace.

## [0.1.0] - 2026-11-21

First release of BroadLink Hub, the successor to homebridge-broadlink-rm 4.4.21 (whose history is summarised below).

### Added
- Documentation site (`docs/`, docsify, ready for GitHub Pages) for three audiences: a step-by-step guide with screenshots, a complete option reference with defaults taken from the code, and a developer section (architecture, wire protocol, library API, settings-page internals, testing, contributing).
- Settings page in the Homebridge UI: find devices (broadcast plus a subnet sweep for networks that block broadcasts), add RMs by IP, add/edit/duplicate/delete accessories, learn IR and RF codes with live guidance, test codes, and convert pasted base64 (Home Assistant / SmartIR) and Pronto codes. Every option stays editable in a JSON tab, and unknown options are preserved.
- `lib/broadlink`: standalone BroadLink RM client with discovery, scan, IR/RF learning flows and packets verified against python-broadlink.
- Automatic discovery also sweeps the local subnet once.
- 11 more RM models (RM4 TV mate, RM4C mate, RM4S, RM4C Pro, several RM mini 3s).
- `sendGap`, `retries`, `timeout`, `port` connection options.

### Changed
- Commands wait for the device's acknowledgement. Replies are matched by packet counter and checksum-validated, and the timeout adapts to the measured round trip.
- The session is kept warm: reboots are detected and re-authenticated in the background.
- Commands issued while the plugin starts are queued instead of dropped.
- Runtime dependencies reduced from 13 to 2. No GitHub update check at startup.
- Requires Node 20.18+ and Homebridge 1.8+ or 2.x.

### Fixed
- Commands stopped working after the BroadLink rebooted until Homebridge was restarted.
- Air conditioner: every mode change waited 300 ms (missing `await`), plus 250 ms before the temperature code when no separate mode code exists.
- Air conditioner: the first AUTO/COOL/HEAT tap on a fresh accessory sent nothing.
- Air conditioner / heater-cooler / humidifier: HomeKit reads hung when the RM returned no sensor reading, and `undefined` temperature/humidity values triggered Homebridge 2 warnings.
- RM4 length field, signed sensor values, hostnames for `hosts`, a TV `subType` crash, and per-host options for locked devices.
- `resendDataAfterReload` was always overwritten by the old name `resendHexAfterReload`; both names work now.
- `adaptiveTimeout` is now accepted at platform level and per `hosts` entry.
- RF learning gives 2 seconds (was 1) to release the button after the frequency is found.
- Settings page: the hint for empty off codes now says what really happens (nothing is sent; for one toggle button use the same code twice); readable type picker in the Homebridge theme.

### Compatibility
- Registers the `BroadlinkRM` platform name: existing configs work unchanged, and accessory IDs (HomeKit rooms, scenes, automations) and saved state carry over.
