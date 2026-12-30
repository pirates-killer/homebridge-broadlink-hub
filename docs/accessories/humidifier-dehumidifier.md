# Humidifier / dehumidifier <span class="badge adv">advanced</span>

`"type": "humidifier-dehumidifier"`. A humidifier-dehumidifier tile with power, mode, target humidity and the current humidity. Built on the [fan](accessories/fan.md) (speeds, swing). Configured in the JSON tab.

## Codes

| Key | Description |
| --- | --- |
| `on`, `off` | Power. |
| `targetStateHumidifier` | Switch to humidifying. |
| `targetStateDehumidifier` | Switch to dehumidifying. |
| `fanOnly` | Fan-only mode, sent when the humidity is fine. Without it `off` is sent then, and `on` before the next start. |
| `fanSpeedNN`, `swingToggle` | As for the [fan](accessories/fan.md?id=codes). |
| `lockControls`, `unlockControls` | Child lock. |

When it is turned on, the power code goes first and then the code for the mode.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `humidifierOnly` | `false` | Offer only humidifying. |
| `deHumidifierOnly` | `false` | Offer only dehumidifying. |
| `threshold` | `5` | Accepted for compatibility; currently has no effect. |
| `humidityUpdateFrequency` | `10` | Seconds between humidity readings. |
| `humidityAdjustment` | `0` | Added to every humidity reading. |
| `humidityFilePath` | — | Read humidity from a file instead of the BroadLink ([Sensors](advanced/sensors.md?id=a-file)). |
| `noHumidity` | `false` | There are no readings: no *Auto* mode, and it humidifies or dehumidifies until you turn it off. |
| `showLockPhysicalControls`, `showSwingMode`, `showRotationDirection` | `true` | Show these controls. |

MQTT can also feed the humidity: see [Sensors & MQTT](advanced/sensors.md?id=mqtt).
