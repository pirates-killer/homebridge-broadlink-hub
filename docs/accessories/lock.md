# Lock <span class="badge adv">advanced</span>

`"type": "lock"`. A lock tile with *locking → locked* and *unlocking → unlocked*.

## Codes

| Key | Description |
| --- | --- |
| `lock` | Sent to lock. |
| `unlock` | Sent to unlock. |

## Options

| Option | Default | Description |
| --- | --- | --- |
| `lockDuration` | `1` | Seconds shown as *locking*. |
| `unlockDuration` | `1` | Seconds shown as *unlocking*. |
| `lockUnlockDuration` | — | Sets both at once. |
| `autoLockDelay` | — | Seconds after unlocking to lock again automatically. Not set = stays unlocked. |

?> HomeKit asks for confirmation (and Face ID / passcode for remote access) before unlocking, like for any lock.

A tap without a code for it gives an error and changes nothing. The exception is a lock that locks by itself: leave out `lock` and set `autoLockDelay` to the time it takes.

## When a code doesn't get through

If the BroadLink doesn't confirm the code, the Home app gets an error and the lock keeps showing what it was; it never shows *locked* for a code that failed. This also goes for `autoLockDelay`: the lock then stays *unlocked*, with a warning in the log, and is tried again after the same time.

## One button for both

If `lock` and `unlock` are the same code, the plugin only sends it when Home shows the other state, and never by itself after a failure or a restart: it might unlock.

!> IR and RF are one-way. The plugin knows that the BroadLink transmitted the code, not that the lock received it. Don't rely on the tile alone for security.

## Example

```json
{ "name": "Gate", "type": "lock", "autoLockDelay": 30, "data": { "lock": "b200…", "unlock": "b200…" } }
```
