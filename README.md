<div align="center">

<img src="public/icon.svg" width="76" height="76" alt="SecondLife icon">

# SecondLife

[![CI](https://github.com/HrishikeshLenin13/SecondLife/actions/workflows/ci.yml/badge.svg)](https://github.com/HrishikeshLenin13/SecondLife/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/HrishikeshLenin13/SecondLife?include_prereleases)](https://github.com/HrishikeshLenin13/SecondLife/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Put a spare phone or tablet to work on your desk.**

Use a spare device as a display, camera, microphone, speaker, or MIDI control surface. Use Desk board to sketch together, move links and code snippets between devices, and export your drawing. You can also transfer files. No required cloud account, subscription, or server-side video relay.

[Quick start](#quick-start) · [How it works](#how-it-works) · [Roadmap](#roadmap) · [Contributing](#contributing)

</div>

## What you can do

| Capability | How it works | Current validation |
| --- | --- | --- |
| Display | Share a screen or window to a browser | Chromium and Firefox integration |
| Compatibility display | Send the latest JPEG frame via the local host | WebKit integration, HTTPS required over Wi-Fi |
| Extended monitor | Create a native virtual monitor on Apple Silicon macOS | Monitor lifecycle CI |
| Camera and microphone | Send a chosen device camera or microphone to the host | Chromium with emulated devices, trusted HTTPS over Wi-Fi |
| Speaker | Play shared browser tab audio on the receiver | Chromium integration |
| Control surface | Send MIDI pads, sliders and optional tilt | Chromium message delivery; physical MIDI unverified |
| Desk board | Draw together with touch, pen or mouse, undo your strokes, export PNG, and send notes or links | Browser pairing and two-way board tests |
| File sharing | Offer, accept, and download a file | Chromium byte-for-byte transfer |

Physical devices still need field verification. The release ZIPs are unsigned. See [compatibility testing](docs/testing.md).

## Put a build on your spare screen

From a checkout, run `npm start -- --lan --open` on your computer. Choose **Task dashboard · builds and progress**, create an invitation, scan it on your phone, and approve the matching code. Enter a task name and click **Post update**. Reuse the title to update that card. Each dashboard holds the eight most recently updated tasks in memory until disconnect or expiry. Use a trusted local network, since an HTTP dashboard sends its card text over HTTP.

To post from an MCP client on the host computer, run `npm ci --prefix integrations/mcp` once. Register this stdio server in your client's MCP settings, replacing the example path with the absolute path to your checkout:

```json
{
  "mcpServers": {
    "secondlife": {
      "command": "node",
      "args": ["/absolute/path/to/SecondLife/integrations/mcp/server.mjs"]
    }
  }
}
```

Ask the client to “post a running task called Unit tests to SecondLife, run my tests, and update that card with the result.” The adapter publishes the title, state, optional detail and percentage supplied by the client. With multiple approved dashboards, pass the session ID printed on the host. Local scripts can also POST the same JSON to `/api/host/dashboard` with the matching Origin and JSON content type. The host accepts updates from local processes while a dashboard is approved. For a custom port or trusted HTTPS, set `SECONDLIFE_ORIGIN` in the adapter environment.

## Try Desk board

Select **Desk board · sketch, notes & links** under **Device function**, create an invitation and approve your phone. Draw on the phone while watching the computer, or paste a URL or a code snippet on either device. Each device can undo its own strokes and save the shared sketch as a PNG. Select **Copy** or **Open link** to use a note.

The board uses a direct, ordered WebRTC data channel. Drawings and notes live in the paired pages for the session. Save your drawing and copy any notes before disconnecting. Each participant has room for 96 strokes and their 12 most recent notes, up to 4,000 characters per note. If clipboard access is unavailable on HTTP Wi-Fi, **Copy** selects the note for manual copying.

## Quick start

If Node.js 20 or newer and npm are already installed, start Wi-Fi sharing from Terminal with the source-only release. It uses your existing Node installation and opens the host page. Leave Terminal open during sharing.

```sh
npm exec --yes --package=https://github.com/HrishikeshLenin13/SecondLife/releases/download/v0.2.0-beta.11/secondlife-0.2.0-beta.11.tgz -- secondlife --lan --open
```

After pairing, click **Share entire screen**, select **Entire Screen** in the browser picker, click the display thumbnail and confirm **Share**. The receiver follows visible changes on that display, including switching tabs or apps. In Chrome, **Choose browser tab** shares a single webpage. If capture fails, the host keeps the receiver paired and shows the browser's reason beside the picker button. Screen capture requires your approval for each new capture.

Download a [beta build](https://github.com/HrishikeshLenin13/SecondLife/releases), extract the ZIP, and launch **Start on Wi-Fi** (Linux: `start-on-wifi.sh`). Each ZIP includes Node. On Apple Silicon macOS, **Start extended monitor** launches the host and creates a virtual screen together. Close the launcher or press Ctrl+C to release the monitor. The beta archives are unsigned. If macOS blocks the optional `secondlife-display` helper, dismiss the dialog with **Done**. In beta 5, the host stays open. Pair normally and choose an existing screen or window. On an older build, open **Start on Wi-Fi.command** to start that mode.

With Node.js and Git installed, you can launch directly from GitHub:

```bash
npx --yes github:HrishikeshLenin13/SecondLife --lan
```

**Source checkout requirements:** Node.js 20+ and a desktop browser that supports screen capture and WebRTC. The receiving browser needs WebRTC. No application dependencies or build step.

```bash
# After downloading or cloning this repository:
cd secondlife
npm start
```

Open the host URL printed in your terminal. To try a spare device on the same trusted Wi-Fi, stop the server and run:

```bash
npm start -- --lan
```

1. Open the host page on your computer, using the localhost URL printed in the terminal.
2. Choose Another device on Wi-Fi, keep View a computer display selected, and create a one-time invitation. Scan the QR code with your spare device or copy its link through a channel you trust.
3. Open the link and request a connection. Check that both devices display the same six-digit code, then approve on the host.
4. Click **Share entire screen** on the host and select a window, browser tab, or monitor in the browser's display picker. The receiver can enter fullscreen. Balanced starts at up to 720p and 30 fps. You can change quality while sharing. Use **Refresh video** on the receiver to restart direct display playback with the current pairing. On supported browsers, you can also keep the receiver screen awake.
5. Click **Stop sharing** whenever you want to end the stream.

For a same-computer test, choose This computer (test), create an invitation, and click Open receiver in another tab.

## Compatibility display for Safari and other browsers

When the regular display mode cannot connect, choose **View display (compatibility, HTTPS)** before pairing. This mode delivers JPEG frames through the local host, scaled to fit 1280 × 720, with up to approximately eight updates per second. It is intended for reading documents and dashboards, and has no audio. On a spare device over Wi-Fi it requires trusted HTTPS. A localhost receiver can test it without TLS.

## Extend a Mac desktop

With the Apple Silicon macOS release download, launch **Start extended monitor**. The Intel Mac runner produced an unusable 1×1 virtual monitor, so the Intel archive currently supports existing-display sharing only. For source development on a Mac with Go 1.27.1 or later, start the host normally and open a second terminal in the repository.

```bash
npm run display:mac
```

Move a window onto the **SecondLife** monitor using macOS Displays settings, then choose that monitor in the host screen picker. Keep the helper running while you work. Ctrl+C removes the monitor. For a smaller display, pass `-- -width 1280 -height 720`. The first run downloads the pinned Go dependencies.

This experimental adapter uses private CoreGraphics interfaces through [virtualdisplay](https://github.com/go-macos/virtualdisplay). OS updates can affect compatibility. Use `npm run display:mac -- -smoke` to check creation and cleanup on your Mac.

## Use a spare camera or microphone

Choose **Send device camera to computer** or **Send device microphone to computer** before creating an invitation. For Wi-Fi capture the receiving device must trust the host HTTPS certificate. Approve the device, then choose the front or rear camera and tap **Start camera**, or tap **Start microphone** on that device. Grant the requested browser permission. Video appears on the host. Use the host player volume control to hear audio. Disconnect on either device to stop capture.

For a conferencing app, select **Clean camera output** on the host, capture that browser window in OBS, then start OBS Virtual Camera and choose it in your conferencing app. Escape leaves clean output. See the [OBS Virtual Camera guide](https://obsproject.com/kb/virtual-camera-guide). Camera and microphone pairing are separate sessions.

## Use a phone as a control surface

Choose **Use device as MIDI control surface**. After pairing, the device has eight pads and two continuous sliders. The host displays incoming messages immediately. Click **Connect MIDI output** and select an existing port to route the messages to a DAW or editing application. On macOS you can enable an IAC bus in Audio MIDI Setup. Pads send notes 36–43 on channel 1. Sliders send CC 16 and CC 17. On compatible phones, **Use tilt** maps orientation to CC 16 after permission. Sensor support can require trusted HTTPS.

## Play tab audio on a spare device

Choose **Play computer tab audio on device**, pair, and click **Choose tab audio**. Select a browser tab and turn on audio sharing in the browser picker. The receiver can unmute its player to listen. The adapter sends the audio track only. Availability depends on the host browser and selected source.

## Share a file

Select **Share files between devices**, pair, then choose a file on either device. The other person sees its name and size, accepts it and selects **Save**. The ordered WebRTC channel carries up to 64 MiB per file. Only the selected file is shared.

## How it works

- A small Node server handles local device pairing and exchanges signaling messages.
- Invitations are single-use, random, and expire after ten minutes. Host approval is mandatory.
- WebRTC transports the selected media directly between paired browsers; no external STUN/TURN or relay is configured.
- The sending device chooses when its display, camera or microphone becomes available. Each invitation grants a single capability.
- No npm runtime dependencies. Compatibility mode retains only the latest display frame in host memory.

## Status and limitations

The browser host shares a selected window or display. The optional macOS helper creates an additional display. Windows and Linux hosts can share existing displays.

- The host must be on localhost (or configured with valid HTTPS). Modern Chromium-based desktop browsers are the initial target.
- Different browsers and local-network configurations may behave differently. Wi-Fi client isolation can prevent direct connections. The UI does not claim measured latency before real-device tests.
- A LAN HTTP session uses encrypted WebRTC media, but HTTP signaling and software delivery are not protected from network interception. Only use HTTP on a trusted private network for development. Never expose the prototype to the public internet. For HTTPS, supply a certificate and key that are already trusted by both devices:

```bash
npm start -- --lan --tls-cert /path/to/certificate.pem --tls-key /path/to/private-key.pem
```

Do not share the private key or bypass browser certificate warnings.

For certificate setup and troubleshooting, see [trusted HTTPS](docs/https.md).

See [architecture](docs/architecture.md) and [compatibility testing](docs/testing.md).

## Development

```bash
npm run check
```

Optional, actual WebRTC browser integration test (with a generated, non-sensitive test display):

```bash
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
npm run test:browser
```

On Linux, use `npx playwright install chromium --with-deps` if additional system libraries are needed. The synthetic source verifies the streaming path, not the OS permission picker or physical-device performance.

## Roadmap

- [x] Dependency-free HTTP signaling and pairing broker.
- [x] Host/receiver interface and WebRTC display implementation.
- [x] Host-controlled session approval and termination.
- [ ] Confirm playback and pairing across real phones, tablets and desktop operating systems.
- [x] Package the host application for desktop distribution.
- [x] Add an experimental macOS virtual display helper with a lifecycle smoke test.
- [x] Implement browser camera, microphone, audio and MIDI control surface modes.
- [ ] Define an open capability protocol and SDK after testing multiple adapters.

## Contributing

We welcome reproducible [device compatibility reports](https://github.com/HrishikeshLenin13/SecondLife/issues/new/choose), fixes, documentation and tested platform adapters. Read [CONTRIBUTING.md](CONTRIBUTING.md). Please don't claim unsupported devices or performance figures.

MIT licensed.

Local QR encoding uses the MIT-licensed [Project Nayuki QR Code generator](https://github.com/nayuki/QR-Code-generator). Its license is included alongside the bundled module.
