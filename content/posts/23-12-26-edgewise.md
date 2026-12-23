---
title: "Edgewise: building a modern open-source logic analyzer in Rust"
date: 2026-12-23T13:00:00+00:00
draft: false
description: "Why I built Edgewise, an MIT-licensed logic analyzer with a Rust core, 60 fps glide-zoom canvas, WebAssembly viewer, native USB drivers, and protocol verification."
summary: "Saleae Logic 2 is a pleasure to use but locked to Saleae hardware, while PulseView supports almost everything but feels dated on deep captures. I built Edgewise — an MIT-licensed logic analyzer with a Rust core, native USB drivers, a zero-upload WebAssembly viewer, and built-in diff, timing contract, and pipeline tracing tools."
keywords:
  - Rust
  - Electron
  - WebAssembly
  - logic analyzer
  - embedded systems
  - hardware debugging
  - sigrok
  - PulseView
  - FPGA
---

<img src="/images/23-12-26-edgewise/logo.svg" alt="Edgewise logo" width="72" height="72">

[Try the Web Viewer](https://edgewiselogic.dev/viewer/) · [Website](https://edgewiselogic.dev/) · [GitHub](https://github.com/mtharrison/edgewise) · [Releases](https://github.com/mtharrison/edgewise/releases)

If you do embedded work, you have probably run into the same logic analyzer trade-off I kept hitting.

On one side is Saleae Logic 2. It is fast, polished, and genuinely pleasant to sit in front of while debugging a stubborn I²C bus. The catch is that it only works with Saleae hardware.

On the other side is PulseView and the sigrok project behind it. sigrok is a huge achievement — it supports an extraordinary range of cheap and mid-range hardware, open `fx2lafw` firmware, and more than 130 protocol decoders. Edgewise directly builds on parts of that ecosystem. But PulseView's Qt software canvas shows its age, deep captures bog down, and getting a `$5` FX2 board working on Windows still means pointing people at Zadig.

If you also inspect RTL simulation dumps (`.fst`, `.vcd`, `.ghw`), you end up juggling GTKWave as a third tool with its own shortcuts and mental model.

I built **Edgewise** to sit in the middle: an MIT-licensed, hardware-agnostic logic analyzer built around a Rust core, an Electron/React desktop UI, and a standalone CLI for CI and bench testing.

## Architecture: Rust core, 60 fps canvas, and WebAssembly in the browser

The performance problem in a logic analyzer is mostly about zooming. When a capture holds millions of samples across dozens of channels, naively walking raw sample arrays on every frame stalls the UI thread.

In Edgewise, sample storage lives in `crates/logic-core`: up to 64 digital channels plus synchronized `f32` analog tracks, indexed by per-chunk **32-ary mipmap summary trees**. When the renderer draws a frame, it asks Rust for per-pixel buckets at the current zoom level rather than pulling raw samples across IPC. That feeds a 60 fps canvas with smooth van Wijk & Nuij camera glides — so pressing `⌘` (or `Ctrl`) and clicking a burst dives from a full mixed-signal overview straight into decoded frames without judder.

<img src="/images/23-12-26-edgewise/hero-glide.gif" alt="Edgewise 60 fps glide-zoom diving from a full mixed-signal capture into decoded UART, I2C, SPI, and PWM frames with synchronized analog tracks">

On the desktop, `crates/logic-node` exposes `logic-core` to Electron via N-API, while the React renderer stays focused on drawing waveforms and chrome (with Dark, Light, and System themes).

Because the engine is pure Rust, the exact same core compiles to WebAssembly for the read-only [**Edgewise Web Viewer**](https://edgewiselogic.dev/viewer/). You can drop in `.sr` (PulseView/sigrok), `.csv` (Saleae, DSView, KingstVIS, oscilloscopes), `.vcd`, `.fst`, or `.ghw` files straight in the browser — or poke around the preloaded mixed-signal demo — with zero uploads, zero servers, and nothing leaving your machine. If you are working on NDA firmware or proprietary hardware, that matters.

## Plug-and-play hardware (without Zadig)

I wanted plugging in a cheap logic analyzer to feel as straightforward as plugging in a Logic 2:

- **FX2 clones (`fx2lafw`):** Native `nusb 0.2` USB driver using WinUSB `RAW_IO` on bulk IN endpoints and a dedicated USB reader thread for drop-free streaming. The open `fx2lafw` firmware is bundled (with its GPL-2.0-or-later license and source tarball), so bare `$5` boards work with no manual firmware download. On Windows, an optional, allow-listed `libwdi` helper (`crates/edgewise-winusb`) handles WinUSB driver setup from the NSIS installer or an in-app banner — no Zadig required.
- **Saleae Logic 8 (2nd gen, `21a9:1004`):** Driven natively up to 25 MS/s across all 8 digital channels. Edgewise does not bundle Saleae's FX2 firmware or FPGA bitstreams (Spartan-6 or ECP5); on first capture it asks before copying them locally from an existing Saleae Logic 2 install.
- **Raspberry Pi Pico:** Native USB CDC serial drivers (via MPL-2.0 `serialport`) for both `sigrok-pico` and `gusmanb/logicanalyzer` V6.0+ firmware.
- **Sipeed SLogic:** Native `nusb` drivers for the **SLogic Combo 8** (up to 160 MS/s) and **SLogic16U3** (up to 800 MS/s over USB 3.0), with configurable `0.0–6.0 V` voltage threshold DAC support in both the UI and CLI.
- **`sigrok-cli` fallback:** If you already have `sigrok-cli` installed, Edgewise also lists and captures from other `libsigrok` boards — DreamSourceLab DSLogic, Kingst LA series, OpenBench Logic Sniffer, and the rest. FX2 boards appear both natively and via `sigrok-cli` so you can compare the two paths.

A couple of practical caveats if you are testing early builds: on Linux you still need a one-time udev rule for non-root USB access (the `.deb` installs it automatically in releases newer than beta 4; AppImage and CLI users add `60-edgewise.rules` once). On macOS builds are signed and notarized, while Windows installers are not code-signed yet so SmartScreen will prompt before running.

## Decoders without licensing compromises

One reason open-source logic analyzers tend to converge on GPL is sigrok's decoder library. `libsigrokdecode` is great, and throwing away 130+ community protocol decoders would make no sense — but I also wanted `crates/logic-core` to stay cleanly MIT-licensed.

Edgewise splits decoding into three layers:

1. **9 native Rust decoders** built directly into `logic-core` for instant search and trigger-relative CSV/JSON export: **UART** (auto-baud, 5–9 bits, parity, inverted, ASCII/Hex/Split Terminal), **I²C** (7-bit, repeated start, ACK/NACK), **SPI** (3/4-wire, modes 0–3, dual MOSI/MISO rows), **CAN 2.0A / 2.0B** (11-bit and 29-bit IDs, bit-destuffing, live CRC-15, stuff-error flags), **1-Wire** (Standard and Overdrive), **I²S Stereo Audio**, **Parallel Bus** (2–16 bit, clocked or async), **WS2812 / NeoPixel** (GRB/RGB/GRBW/RGBW with live inline RGB swatches on both waveform pills and the table), and **PWM**.
2. **MIT-safe sigrok Python decoder host (`resources/sigrok-host`):** Runs the 130+ `sigrokdecode` API v3 decoders — including `OUTPUT_PYTHON` stacked frame chains — from your existing sigrok or PulseView install in an out-of-process Python 3 worker over NDJSON IPC, passing 64-channel `<QQ`/`BigInt` transitions with preemptive cancellation. Decoders are not bundled, and zero GPL code links into `logic-core`.
3. **Live-reload custom JS decoders and scripts:** Write quick raw or stacked decoders and user-triggered automation scripts in JavaScript, executed inside an isolated blank `node:vm` realm with JSON-only boundary crossing.

<img src="/images/23-12-26-edgewise/decoders-ws2812-can.png" alt="Multi-protocol VCD capture decoded natively in Rust showing WS2812 live RGB swatches, CAN 2.0A/2.0B frames with CRC-15 verification, 1-Wire Overdrive ROM commands, SPI, and PWM">

Saving captures stays backward-compatible too: Edgewise writes standard `.sr` archives with its workspace state (markers, colors, decoders, layout — scrubbed of secrets and local paths) stored in an optional `edgewise.json` entry inside the zip, so PulseView and `sigrok-cli` still open the files cleanly.

## Going beyond a waveform viewer

Most of the time I spend staring at a logic capture is not spent scrolling past pretty square waves — it is spent trying to answer concrete questions: *what protocol is on D0–D3?*, *what changed after the last firmware commit?*, *is CS-to-CLK setup actually safe?*, or *where did those 5 ms go between UART RX and the motor PWM?*

So a lot of the work in Edgewise went into verification workflows that sit directly on top of the Rust engine.

### Signal Intelligence (`⌘⇧A`) and everyday inspection

Pressing `⌘⇧A` (or clicking **Auto**) profiles every channel in Rust in milliseconds, identifying UART (with auto-baud and ASCII/Hex detection), I²C, SPI, CAN 2.0, 1-Wire, WS2812, and PWM/Clock with confidence scores. Decoded traffic syncs across a **Live Serial Terminal**, deterministic **Burst Segmentation** (`Auto`, `Idle gap`, or `Delimiter` mode with `{` / `}` stepping), and a Wireshark-style **Packet Inspector**.

For noisy benches, a non-destructive **glitch filter** suppresses narrow runt spikes (`< 2` to `< 20` samples) across channels and decoders without touching raw capture memory, and the **Issues** tab automatically indexes protocol errors, I²C NACKs, CAN CRC/stuff errors, glitches, and clock dropouts. There is also a `⌘K` command palette and `⌘⇧C` to copy a structured Markdown diagnostic digest straight into a bug report, PR, or AI debugging session.

### Cross-Capture Diff with Ghost Overlay

In the **Diff** tab, you can pin the current capture — or load any `.sr`, `.vcd`, `.fst`, or `.ghw` file — as a Golden Reference without replacing your active trace. Edgewise aligns captures by Trigger, First Edge, or Marker `A` (even across different sample rates), draws the reference as a translucent **Ghost Overlay** behind the live waveforms, and runs a **Myers Protocol Diff** on decoded streams with collapsed unchanged runs, timing deltas (`Δµs`), and automatic regression flags like `ACK → NACK`.

<img src="/images/23-12-26-edgewise/capture-diff.png" alt="Cross-Capture Diff showing translucent ghost waveform overlays on I2C SCL and SDA alongside a Myers protocol diff highlighting an ACK to NACK regression">

### Declarative Timing Contracts

Datasheets are full of setup, hold, handshake, and pulse-width bounds that are tedious to eyeball one edge at a time. The **Contracts** tab lets you declare rules with `min`/`max` bounds, edge polarity, optional qualifier gating (for example, `CS ↓ → CLK ↑` while `CS` is low), and full-capture or marker-pair scoping — or click **Auto-Suggest** to seed rules from active decoders.

One detail I care about is the **quantization guardrail**: if your sample rate (`±1 sample`) is too coarse to make a tight margin trustworthy, Edgewise flags it directly instead of pretending the measurement is exact. You get min/p5/median/p95/max stats, a latency histogram, click-to-glide violations, and live pass/fail brackets on the waveform.

<img src="/images/23-12-26-edgewise/timing-contracts.png" alt="Declarative Timing Contracts showing a failing 50 ns SPI CS-to-CLK setup bracket on the waveform, a sample-rate quantization warning, margin statistics, and a latency histogram">

### Multi-Bus Pipeline Tracer

When debugging a real board, latency rarely lives inside a single bus. The **Pipeline** tab chains 2–5 stages across decoded protocols (UART bursts, I²C `S..Sr..P` transactions, SPI, CAN, 1-Wire, I²S, Parallel, WS2812), GPIO edges, and PWM duty-cycle shifts using **Strict FIFO** or **Nearest-Preceding** matching. It reports per-hop and end-to-end percentiles (`p50`/`p95`/`p99`), catches stalled or clipped hops, and draws **causal latency arcs** directly across channels with the slowest hop marked (`★`).

<img src="/images/23-12-26-edgewise/bus-pipeline.png" alt="Multi-Bus Pipeline Tracer rendering causal latency arcs across UART, I2C, SPI, and PWM with per-hop deltas, bottleneck highlighting, and complete versus stalled chains">

### RTL simulation and the standalone CLI

Using `wellen`, Edgewise opens `.fst`, `.vcd`, and `.ghw` dumps from Verilator, Icarus Verilog, GHDL, and cocotb natively, complete with a lazy `$scope` **Signal Picker**, beveled multi-bit **bus diamonds**, and 4-state `X`/`Z` overlays. Because a simulation file can be pinned as a Golden Reference in the Diff tab, you can compare real hardware captures directly against RTL simulation in one window.

Finally, `crates/edgewise-cli` wraps `logic-core` with zero Electron or Node.js runtime dependency so firmware and FPGA repos can run checks in CI or on a bench machine: `devices`, `capture`, `decode`, `check` (evaluating `.edgewise/contracts.json` with `--strict`), `diff`, and `report`, emitting JSON, CSV, JUnit XML, or Markdown. The repo's `hil/` directory uses the same engine with a `$4` Raspberry Pi Pico running signal-generator firmware to verify sustained streaming, payloads, and timing contracts across real analyzers.

## Trying it out

If you just want to see how it feels on one of your own captures, drop a `.sr`, `.csv`, `.vcd`, `.fst`, or `.ghw` file into the [**Edgewise Web Viewer**](https://edgewiselogic.dev/viewer/) — nothing is uploaded and nothing needs installing.

For live USB capture and the full desktop app, prebuilt installers for macOS (Apple Silicon and Intel `.dmg`), Linux (`AppImage` / `.deb`), Windows (`.exe`), and standalone CLI archives are on [GitHub Releases](https://github.com/mtharrison/edgewise/releases) (`v1.0.0-beta.5` as I write this). The source is MIT-licensed at [github.com/mtharrison/edgewise](https://github.com/mtharrison/edgewise).
