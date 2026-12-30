# Fan <span class="badge adv">advanced</span>

`"type": "fan"`. A fan tile with power, a speed slider and optional swing (oscillation) and direction.

![Fan editor with speed codes](../images/editor-fan.jpg)

## Codes

| Key | Description |
| --- | --- |
| `on` | Power on. |
| `off` | Power off. |
| `fanSpeedNN` | One code per speed in percent: `fanSpeed33`, `fanSpeed66`, `fanSpeed100` … The slider sends the closest one. |
| `fanSpeed` | With `speedCycle`: the single "speed" button that steps through the levels. |
| `swingToggle` | Sent when swing is switched on or off. |
| `clockwise`, `counterClockwise` | Sent when the rotation direction changes. |

## Options

| Option | Default | Description |
| --- | --- | --- |
| `hideSwingMode` | `false` | Hide the swing control. (`showSwingMode: false` does the same.) |
| `hideRotationDirection` | `false` | Hide the direction control. (`showRotationDirection: false` does the same.) |
| `stepSize` | `1` | Granularity of the speed slider in percent (1–100). |
| `speedSteps` | — | Number of speed levels. Sets `stepSize` to 100 / `speedSteps`, so the slider has exactly that many positions. |
| `speedCycle` | `false` | For fans whose remote has one "speed" button that cycles through the levels: the plugin sends the `fanSpeed` code as many times as needed to reach the chosen level, wrapping around after the highest (needs `speedSteps`). |
| `defaultSpeedStep` | — | Speed level (in `speedSteps`) the fan starts at when turned on. With `speedCycle` the plugin counts from there. |
| `onWithSpeed` | `"auto"` | What to send when the fan is turned on with a speed: `"auto"`, `"speed"` or `"both"`. See [turning on](accessories/fan.md?id=turning-on). |
| `speedSettle` | `0.8` | Seconds to wait for the speed slider to settle before sending. The Home app sends a speed while the slider is still moving and then the final one; sent back to back, many fans act only on the first. `0` sends every value at once (the old behaviour). |
| `defaultFanSpeed` | `100` | Speed (percent) to restore with `alwaysResetToDefaults`. |
| `alwaysResetToDefaults` | `false` | Reset the speed to the default each time the fan turns off. |
| auto on/off, ping | | Same as [switch](accessories/switch.md?id=options). |

## The speed slider

While you drag the speed slider, the Home app sends the speed several times, not only when you let
go. The fan waits until the slider has been still for `speedSettle` seconds (0.8 by default) and
then sends one code, the closest `fanSpeedNN` to where you stopped. Without this, a fan that
ignores a code sent right after another would stay at the in-between speed and seem to be one step
behind. Siri, scenes and automations send a single speed and take the same short wait. Turning the
fan off while a speed is waiting cancels it.

If your fan copes with codes close together and you want it to follow the slider live, set
`"speedSettle": 0`.

## Turning on

Turning the fan on in the Home app often sends "on" and a speed together. **When turned on with a
speed, send** in the fan's settings (`onWithSpeed`, since 0.4.0) decides which codes go out:

| Setting | `onWithSpeed` | What is sent |
| --- | --- | --- |
| Automatic | `"auto"` | Only the speed code if your `on` code is the same as one of the `fanSpeedNN` codes (remotes without an "on" button). Otherwise `on`, then the speed. |
| Only the speed code | `"speed"` | Only the speed code. For fans that start when a speed button is pressed. |
| The On code, then the speed code | `"both"` | Always both. For fans that ignore the speed buttons while off. |

If "on" comes without a speed, the `on` code is sent.

A speed that is set while the fan is off is only remembered, because a speed button starts many fans. It goes out with the next "on". Speed 0 turns the fan off.

With `speedCycle` both codes are sent, whatever the setting.

## Example

```json
{
  "name": "Ceiling Fan", "type": "fan", "hideRotationDirection": true,
  "data": {
    "on": "b1c0…", "off": "b1c0…", "swingToggle": "b1c0…",
    "fanSpeed33": "b1c0…", "fanSpeed66": "b1c0…", "fanSpeed100": "b1c0…"
  }
}
```

## fanv1

`"type": "fanv1"` uses HomeKit's older fan service (no swing). Same codes and options otherwise. Use it only if a home hub or app needs the old service.
