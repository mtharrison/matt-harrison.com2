---
title: "Finding a dead AirPod with four-day-old macOS Bluetooth logs and RSSI fingerprinting"
date: 2026-12-18T21:15:00+00:00
draft: false
description: "How I recovered a flat AirPod by mining four-day-old macOS unified logs, PowerLog SQLite archives, a stationary Mac mini, Home Assistant and Frigate — plus an honest audit of what is solid RF engineering and what is not."
summary: "My left AirPod had been dead for four days, so Find My was useless. I dug through macOS Bluetooth logs, PowerLog SQLite archives, Home Assistant and a room-by-room RSSI walk-around with a Mac mini to track it down — and found it stuck to the bed frame."
keywords:
  - macOS
  - Bluetooth
  - BLE
  - RSSI fingerprinting
  - AirPods
  - unified logging
  - PowerLog
  - Home Assistant
  - indoor positioning
---

Earlier this week I lost my left AirPod Pro. By the time I realised it was properly missing, Find My said it had last been seen at home four days earlier with a low battery. By then the battery was flat, which meant no playing a sound, no UWB Precision Finding, and no live Bluetooth advertisements to hunt with a scanner app.

Apple's Find My also does not expose a historical location timeline, and macOS blocks direct access to Find My's local cache.

At that point the sensible thing to do is tidy the house properly. Instead, I opened a terminal, pointed Codex at my MacBook and my Mac mini, and spent an hour doing digital forensics on four-day-old system logs. We found the AirPod stuck to a metal corner bracket inside my bed frame.

If you want to read the raw back-and-forth, the [full shared Codex transcript is here](https://chatgpt.com/s/cx_6b25a01fbb508191b06c1ea077fae3e4). In this post I want to lay out where every measurement actually came from, how to replicate the queries on your own Mac, and — because this kind of write-up rightly invites scepticism — where the radio physics is legitimate and where our informal experiment was decidedly sloppy.

## 1. Recovering the exact time of death from macOS unified logs

macOS retains a surprising amount of Bluetooth Low Energy (BLE) telemetry in its unified logging store (`/var/db/diagnostics/`), readable without `sudo` via `/usr/bin/log show`.

Specifically, `bluetoothd` logs Apple Continuity BLE `AccessoryStatus` packets under the `com.apple.bluetooth` subsystem (`CBStackBLEScanner`), including received signal strength (`RSSI` in dBm) and per-bud / case battery telemetry. Active audio sessions also log `A2DP LinkQualityReport` entries under `Server.Audio`.

Pulling Monday 14 December's logs gave a clean battery drain curve for the left AirPod while the right bud was charging in the case:

| Time (Monday 14 Dec) | Left bud | Right bud |
|---|---|---|
| 09:19 | 98% | — |
| 10:47 | 77% | 3% |
| 12:33 | 55% | 100% |
| 13:48 | 38% | 100% |
| 14:47 | 22% | 100% |
| 15:51 | 8% | 100% |
| 16:25 | 2% | 100% |
| 16:39 | 1% | 100% |
| 16:45 | Signal lost | — |
| 19:42 | Missing | 77% |

There were no matching left-bud BLE advertisements after 16:45:07 on Monday.

The more interesting signal was the RSSI trace in the final two minutes before it vanished. Remember that RSSI is measured in dBm (negative numbers), so values closer to `0` mean a stronger signal:

| Time | Left AirPod → MacBook RSSI | Event |
|---|---|---|
| 16:43:24 | `-65 dBm` | — |
| 16:43:56 | `-54 dBm` | — |
| 16:44:04 | `-49 dBm` | — |
| 16:44:11 | `-36 dBm` | Peak signal |
| 16:44:25 | `-41 dBm` | — |
| 16:44:26 | `-42 dBm` | — |
| 16:44:28 | — | Mac audio connection released |
| 16:45:07 | — | BLE signal lost |

`-36 dBm` for BLE is genuinely close. Typical BLE transmit power sits around `0` to `+4 dBm` and free-space path loss at 2.4 GHz is roughly `40 dB` at 1 metre, so `-36 dBm` puts the earbud roughly within arm's reach of the laptop right before it died.

That gave me a sharp timestamp (`16:44` on Monday) and a strong lead: wherever the MacBook was at 16:44, the AirPod was probably right next to it.

The catch is that my MacBook moves all over the house.

## 2. Reconstructing what the MacBook was doing via PowerLog

To narrow down where the laptop was, I checked macOS's PowerLog SQLite databases in `/var/db/powerlog/Library/BatteryLife/`. This directory holds both `CurrentPowerlog.PLSQL` and gzipped daily archives in `Archives/powerlog_YYYY-MM-DD_*.PLSQL.gz`. On macOS they are world-readable without root.

Querying Monday's archive around 16:44 immediately ruled out my office desk, where the laptop is normally plugged into power and an external display:

| Evidence | Finding at 16:44 | PowerLog table |
|---|---|---|
| Power | Battery at 25%, unplugged (`ExternalConnected = 0`) | `PLBatteryAgent_EventBackward_Battery` |
| External monitor | DisplayPort inactive (`Active = 0`) | `PLPeripheralAgent_EventForward_DisplayPort` |
| Laptop lid | Open (closed later at 17:36:53) | `PLPeripheralAgent_EventForward_ClamshellState` |
| Active app | Google Chrome (from 16:17:56; login window at 16:45:30) | `PLApplicationAgent_EventForward_FrontmostApp` |
| Network | ~582 MB Wi-Fi traffic to Chrome across surrounding intervals | `PLProcessNetworkAgent_EventInterval_UsageDiff` |
| Idle / sleep | Last trackpad activity 16:44:04; asleep at 16:46:20 | `PLSleepWakeAgent_EventForward_UserIdle` |
| Wi-Fi | 5 GHz, channel 36 (no historical RSSI stored) | `PLWifiAgent_EventBackward_CumulativePropertiesMac` |

Combined with the audio/media logs showing Spotify received a pause command at `16:44:04`, the sequence was very clear:

1. `16:17:56` — Chrome becomes the frontmost app on an unplugged laptop, pulling ~582 MB over Wi-Fi with video decoding active.
2. `16:44:04` — Last trackpad interaction and Spotify receives a pause command.
3. `16:44:11` — Left AirPod RSSI jumps to `-36 dBm` (consistent with taking it out near the laptop).
4. `16:44:28` — Audio connection drops.
5. `16:45:07` — AirPod BLE signal disappears for good.
6. `16:46:20` — MacBook sleeps from inactivity, lid still open.

My first thought was to pull historical Wi-Fi RSSI from PowerLog to narrow down distance from the router. No luck: `PLWifiAgent_EventBackward_CumulativePropertiesMac` stores `CurrentChannel` and `CurrentBandwidth`, not signal strength.

## 3. Indoor BLE RSSI fingerprinting with a stationary Mac mini

I do, however, have a stationary Mac mini sitting permanently in the router cabinet. It also runs macOS, and it also keeps unified Bluetooth logs.

SSHing into the Mac mini turned up Monday's BLE scan logs for nearby Apple devices. macOS anonymises device names and rotates BLE identifiers in these logs, so you do not get a neat label saying `"Matt's MacBook"`. What we did find was a persistent candidate transmitter sitting at a weak, steady RSSI across the exact window we cared about:

| Time (Monday) | Candidate MacBook → Mac mini RSSI |
|---|---|
| 16:18 | `-67 dBm` |
| 16:24 | `-78 dBm` |
| 16:33 | `-79 dBm` |
| 16:39 | `-80 dBm` |
| 16:42 | `-79 dBm` |
| 16:43 | `-78 dBm` |
| 16:46 | `-85 dBm` (after MacBook slept) |

That gave a Monday baseline median of **`-79 dBm`**.

To turn `-79 dBm` into a room candidate, we ran a rudimentary **RSSI fingerprinting** experiment: start live BLE log collection on the Mac mini over SSH, carry the MacBook to each room I normally use it in, sit where I normally sit, and compare the live median RSSI against Monday's `-79 dBm`.

<img src="/images/18-12-26-finding-a-dead-airpod/rssi-fingerprint.svg" alt="Dot plot comparing Monday's -79 dBm target RSSI against room-by-room walk-around readings from the Mac mini">

Here is what the walk-around recorded from the Mac mini's perspective:

| Location | Median RSSI (Mac mini) | Range / notes | Delta vs Monday (`-79 dBm`) |
|---|---|---|---|
| Bedroom (visit 1) | `-78 dBm` | `-79` to `-78 dBm` | `1 dB` |
| Kitchen | `-81 dBm` | **only 2 samples** | `2 dB` |
| Bedroom (retest, 1 min) | `-76 dBm` | `-81` to `-74 dBm` | `3 dB` |
| Living room sofa (door closed) | `-71 dBm` | — | `8 dB` |
| Living room sofa (door open) | `-70 dBm` | `-76` to `-67 dBm` | `9 dB` |
| Office desk | `-68 dBm` | `-71` to `-65 dBm` | `11 dB` |
| Router cabinet (30 cm) | `-42.5 dBm` | peak `-38 dBm` (positive control) | `36.5 dB` |

The last row is the most important sanity check in the whole exercise. Because BLE identifiers are anonymised, there was a real risk we were tracking some other Apple device in the house. Carrying the MacBook within 30 cm of the Mac mini made the tracked signal jump by `34 dB` (to `-42.5 dBm`, peaking at `-38 dBm`), while the other persistent background device stayed glued to `-64 dBm`. That is a clean positive control confirming we were actually watching the MacBook.

### Adding two more devices (and where the caveats start)

We also went back to the MacBook's own logs (accounting for the clock offset between the two Macs) to check what nearby Apple devices *it* had heard on Monday versus during the walk-around.

<img src="/images/18-12-26-finding-a-dead-airpod/signal-topology.svg" alt="Diagram showing BLE transmitter-to-receiver directions between Left AirPod, MacBook, Mac mini, iPhone and iPad">

Two candidates stood out via `nearbyd` and `rapportd` logs (using model/hotspot/pairing metadata):

1. **Suspected iPhone:** Median `-59 dBm` on Monday afternoon. Interestingly, its signal jumped from `-73 dBm` (16:43:57) to `-52 dBm` (16:44:08) and `-40 dBm` (16:45:09) right as Spotify paused and the AirPod peaked — consistent with picking up the phone at the same time. During the walk-around, I had left my iPhone in the bedroom, so the bedroom readings (`-62`/`-63 dBm`) naturally matched closest, followed by the kitchen (`-66 dBm`), office (`-75 dBm`) and sofa (`-76`/`-82 dBm`).
2. **Suspected wall-mounted iPad (living room Home Assistant dashboard):** Strongest in the living room during the walk-around (`-64 dBm`), matching its physical position. On Monday between `16:15` and `16:34`, its median was `-76.5 dBm` (close to the bedroom retest of `-76.5 dBm` and kitchen `-76 dBm`). **However**, its final two Monday readings were `-63` and `-64 dBm` (which point to the living room), and there were no identifiable iPad readings at `16:44` itself.

| Location | MacBook → Mac mini | Suspected iPhone → MacBook | Suspected iPad → MacBook |
|---|---|---|---|
| Monday afternoon | `-79` | `-59` | `-76.5` (16:15–16:34 only) |
| Bedroom (visit 1) | `-78` | `-62` | `-81` |
| Bedroom (retest) | `-76` | `-63` | `-76.5` |
| Kitchen | `-81` (n = 2) | `-66` | `-76` |
| Office desk | `-68` | `-75` | `-68.5` |
| Sofa (door open) | `-70` | `-76` | `-64` |
| Sofa (door closed) | `-71` | `-82` | `-64.5` |

All values in dBm.

## 4. Corroborating with Home Assistant and Frigate

Before tearing the bedroom apart, I checked two non-RF log sources running on the Mac mini.

First, **Home Assistant's SQLite database** (`home-assistant_v2.db`). My motion sensors happened to be unavailable during that window, but my office ceiling light switch was logged cleanly:

- `16:06:44` — Office ceiling switch turned **on**
- `16:11:06` — MacBook screen turned off (PowerLog)
- `16:11:27` — Office ceiling switch turned **off**
- `16:16:02` — MacBook screen turned back on
- `16:17:56` — Chrome foregrounded
- `16:44:04`–`16:45:07` — Spotify paused, AirPod peaks at `-36 dBm`, AirPod vanishes
- `18:09:33` — Office ceiling switch next turned **on**

That nailed the office hypothesis shut: I finished up in the office around 16:11, turned the light off, took the laptop somewhere else, and did not turn the office light back on for two hours.

Second, **Frigate** (my front-door NVR). It showed five person detections between `16:42` and `16:49`, suspiciously close to `16:44`. Pulling the retained preview clips showed pedestrians walking along the pavement and someone beside a parked car — nobody came to the door, so I had not been interrupted by a delivery and walked downstairs wearing the bud.

## 5. Found it

With the office ruled out, no front-door interruption, the laptop unplugged streaming video in Chrome, and the bedroom matching the RF baseline, I went back and properly dismantled the gap between the mattress and headboard.

There it was, sitting neatly on the black metal corner bracket under the wooden slats:

<p align="center">
  <img src="/images/18-12-26-finding-a-dead-airpod/found.jpg" alt="Missing left AirPod resting on the metal corner bracket inside the bed frame under wooden slats" width="420">
</p>

Because AirPods contain small magnets, it had dropped down the side of the mattress and parked itself on the steel bracket where a casual sweep underneath the bed completely missed it.

## Is this actually legit science?

If you are reading this from Hacker News, you probably spotted at least three methodological problems by section 3. Let me call them out directly rather than pretending this was an IEEE paper.

**What holds up:**
- **RSSI fingerprinting is a real technique.** Indoors, 2.4 GHz radio suffers badly from multipath fading, wall attenuation and human-body absorption (water absorbs 2.4 GHz readily). Trying to plug RSSI into a free-space path-loss equation to "triangulate" metres fails in almost every house. Building an empirical radio map by walking around and matching signal patterns against a historical vector is genuinely how indoor BLE/Wi-Fi localisation works in practice.
- **The `-36 dBm` proximity reading is physically meaningful.** You do not get `-36 dBm` on BLE from another room through stud walls. That reliably told us the AirPod was very close to the MacBook when it died.
- **The positive control worked.** Seeing the anonymised target jump `+34 dB` at 30 cm while a control device stayed at `-64 dBm` properly verified transmitter identity.
- **Cross-modal corroboration did heavy lifting.** PowerLog + Home Assistant + Frigate eliminated the desk and front door far more cleanly than RF alone ever could.

**What does not hold up:**
- **The iPhone was not a valid stationary anchor.** Fingerprinting requires fixed beacons that sit in the exact same position during the historical event and the calibration walk. Leaving my iPhone in the bedroom during calibration encodes the assumption that it was in the bedroom on Monday — and we literally saw it moving at 16:44 (`-73` to `-40 dBm`).
- **A 2–3 dB gap is inside the noise floor.** Indoor BLE RSSI routinely swings `±5` to `10 dB` from shifting posture, changing laptop lid angle or putting your torso between the antennas. Treating `-78 dBm` (bedroom) as meaningfully closer to `-79 dBm` than `-81 dBm` (kitchen) is noise-fitting — especially when the kitchen only had **two readings**.
- **The wall-mounted iPad was inconclusive at 16:44.** It was the one other genuinely fixed anchor, and it had no readings at the actual moment of disappearance.
- **Beware false precision.** Later in the linked chat I asked for a poster with room probabilities, and the model produced `Bedroom 54% / Kitchen 41% / Office 3% / Living room 2%`. To its credit it labelled them uncalibrated estimates, but I deliberately left them out of this write-up. With `n = 2` in the kitchen and a movable phone anchor, two-significant-figure probabilities imply precision that simply is not in the data.

My honest assessment: the RF measurements legitimately narrowed the search away from the office and sofa and established that the AirPod died right beside the MacBook. What actually pointed me to the bed frame was combining that coarse RF filter with PowerLog, Home Assistant and a strong personal prior (I often watch videos in bed on an unplugged laptop). As pragmatic Bayesian troubleshooting, it worked brilliantly. As precision RF localisation, it was very rough.

## How to replicate this on your own Mac

If you lose a Bluetooth device and want to try this before your logs roll over (macOS typically keeps a few days of unified logs depending on volume, and roughly a week of gzipped PowerLog archives), here are the exact places to look.

### 1. Pull historical BLE RSSI and AirPod battery from unified logs

One minor `zsh` gotcha: `log` is a shell builtin in `zsh`, so invoke `/usr/bin/log` explicitly.

To inspect historical BLE advertisements (`bluetoothd` logs AirPod/accessory battery and RSSI under `CBStackBLEScanner`, and active audio links under `Server.Audio`):

```bash
/usr/bin/log show \
  --start "2026-12-14 16:00:00" \
  --end "2026-12-14 17:00:00" \
  --info \
  --style compact \
  --predicate '(subsystem == "com.apple.bluetooth" AND (eventMessage CONTAINS[c] "RSSI" OR eventMessage CONTAINS[c] "Battery"))'
```

Look for lines like:

```text
bluetoothd [...] [com.apple.bluetooth:CBStackBLEScanner] Device found changed: CBDevice ..., DsFl 0x80 < AccessoryStatus >, ..., RSSI -52, ..., Battery C +94%, ...
bluetoothd [...] [com.apple.bluetooth:Server.Audio] A2DP LinkQualityReport: ... TxPwr = 6 dBm, RSSI = -41 ...
```

To see nearby Apple devices (which helps match your iPhone, iPad or laptop across Macs using model identifiers, `Hotspot`, or `MyMe`/`MyiCloud` flags even when device names are obfuscated):

```bash
/usr/bin/log show \
  --start "2026-12-14 16:00:00" \
  --end "2026-12-14 17:00:00" \
  --info \
  --style compact \
  --predicate '(process == "nearbyd" OR process == "rapportd" OR process == "sharingd") AND eventMessage CONTAINS[c] "RSSI"'
```

### 2. Query macOS PowerLog SQLite archives

Current telemetry lives in `/var/db/powerlog/Library/BatteryLife/CurrentPowerlog.PLSQL`. Older days live in `/var/db/powerlog/Library/BatteryLife/Archives/` as `.PLSQL.gz` files. Copy and decompress the day you care about into `/tmp` so you are not contending with live writes:

```bash
ls -la /var/db/powerlog/Library/BatteryLife/Archives/
gunzip -c /var/db/powerlog/Library/BatteryLife/Archives/powerlog_2026-12-14_*.PLSQL.gz > /tmp/powerlog.sqlite
```

Timestamps are standard Unix epoch seconds. Here are the queries that established whether the laptop was at a desk or being used unplugged:

```sql
-- Battery level and external power state
SELECT datetime(timestamp, 'unixepoch', 'localtime') AS ts,
       Level, ExternalConnected, IsCharging
FROM PLBatteryAgent_EventBackward_Battery
WHERE datetime(timestamp, 'unixepoch', 'localtime') BETWEEN '2026-12-14 16:00:00' AND '2026-12-14 17:00:00';

-- External DisplayPort activity
SELECT datetime(timestamp, 'unixepoch', 'localtime') AS ts,
       Active, HPD_State, PortType
FROM PLPeripheralAgent_EventForward_DisplayPort
WHERE datetime(timestamp, 'unixepoch', 'localtime') BETWEEN '2026-12-14 16:00:00' AND '2026-12-14 17:00:00';

-- Lid open/closed transitions
SELECT datetime(timestamp, 'unixepoch', 'localtime') AS ts, closed
FROM PLPeripheralAgent_EventForward_ClamshellState
WHERE datetime(timestamp, 'unixepoch', 'localtime') BETWEEN '2026-12-14 16:00:00' AND '2026-12-14 18:00:00';

-- Frontmost application
SELECT datetime(timestamp, 'unixepoch', 'localtime') AS ts, BundleID
FROM PLApplicationAgent_EventForward_FrontmostApp
WHERE datetime(timestamp, 'unixepoch', 'localtime') BETWEEN '2026-12-14 16:00:00' AND '2026-12-14 17:00:00';

-- Per-process Wi-Fi traffic
SELECT datetime(timestamp, 'unixepoch', 'localtime') AS ts,
       ProcessName, WifiIn, WifiOut
FROM PLProcessNetworkAgent_EventInterval_UsageDiff
WHERE datetime(timestamp, 'unixepoch', 'localtime') BETWEEN '2026-12-14 16:00:00' AND '2026-12-14 17:00:00'
ORDER BY WifiIn DESC
LIMIT 20;
```

### 3. Run a live RSSI walk-around from a stationary Mac

If you have a second always-on Mac (a Mac mini, iMac or docked Mac Studio), stream its live BLE scanner logs over SSH while carrying your laptop from room to room:

```bash
ssh macmini '/usr/bin/log stream --info --style compact --predicate "(process == \"bluetoothd\" OR process == \"nearbyd\" OR process == \"rapportd\") AND eventMessage CONTAINS[c] \"RSSI\""' | tee /tmp/ble-walkaround.log
```

If you replicate this, three things will make your data considerably cleaner than mine:

1. **Stay in each room for at least 60 seconds** (and check sample counts — do not stop at `n = 2` like I did in the kitchen).
2. **Always run a positive control** by holding your laptop right next to the stationary Mac at the end so you know for certain which anonymised UUID/device ID is yours.
3. **Only trust genuinely stationary anchors** (fixed Macs, wall-mounted devices) and check clock skew (`date -u`) between machines before aligning timestamps to the second.

### 4. Cross-reference Home Assistant (if you run it)

Home Assistant's default recorder database (`home-assistant_v2.db`) makes it straightforward to check lights, plugs or motion sensors around your target timestamp:

```sql
SELECT datetime(s.last_updated_ts, 'unixepoch', 'localtime') AS ts,
       m.entity_id,
       s.state
FROM states s
JOIN states_meta m ON s.metadata_id = m.metadata_id
WHERE s.last_updated_ts BETWEEN strftime('%s', '2026-12-14 15:45:00')
                            AND strftime('%s', '2026-12-14 18:30:00')
  AND m.entity_id LIKE 'light.%'
ORDER BY s.last_updated_ts;
```

## Was it worth it?

Objectively, checking under the mattress for five minutes would have been faster than SSHing into a Mac mini, writing SQL against PowerLog archives and conducting a house-wide BLE radio survey.

On the other hand, I now know far more about what macOS quietly logs in `/var/db/powerlog` and `bluetoothd`, I got my AirPod back without buying a replacement, and I am moderately impressed that four-day-old system logs were enough to narrow a dead piece of plastic down to the right room.
