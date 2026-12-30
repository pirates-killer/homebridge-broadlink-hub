# Garage door <span class="badge adv">advanced</span>

`"type": "garage-door-opener"`. A garage door tile that shows *opening → open* and *closing → closed*. Usually RF (Pro models).

!> Most modern garage door remotes use **rolling codes**, which can't be recorded and replayed. Fixed-code remotes and gate motors with a "learn" button for extra remotes work.

## Codes

| Key | Description |
| --- | --- |
| `open` | Sent to open. |
| `close` | Sent to close. For single-button remotes, use the same code as `open`. |
| `lock`, `unlock` | Optional: the door's lock control in the Home app. |

## Options

| Option | Default | Description |
| --- | --- | --- |
| `openDuration` | `8` | Seconds the tile shows *opening* before *open*. |
| `closeDuration` | `8` | Seconds it shows *closing* before *closed*. |
| `openCloseDuration` | `8` | Sets both at once (used when `openDuration` / `closeDuration` aren't set). |
| `autoCloseDelay` | — | Seconds after opening to close automatically (sends `close`). Not set = never auto-closes. |

A tap without a code for it gives an error and changes nothing. The exception is a door that closes by itself: leave out `close` and set `autoCloseDelay` to the time it takes.

## When a code doesn't get through

If the BroadLink doesn't confirm the code, the Home app gets an error and the door keeps showing what it was; it never shows *closed* for a code that failed. This also goes for `autoCloseDelay`: the door then stays *open*, with a warning in the log, and is tried again after the same time.

## One button for both

If `open` and `close` are the same code, the plugin only sends it when Home shows the other state, and never by itself after a failure or a restart: it might open the door.

!> IR and RF are one-way. The plugin knows that the BroadLink transmitted the code, not that the door received it. Don't rely on the tile alone for security.

## Example

```json
{ "name": "Garage Door", "type": "garage-door-opener", "host": "192.168.1.50",
  "openDuration": 12, "closeDuration": 12, "autoCloseDelay": 300,
  "data": { "open": "b200…", "close": "b200…" } }
```
