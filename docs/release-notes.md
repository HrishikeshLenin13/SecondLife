## Changes in beta 14

Tap **Listen** on the receiving device to start audible playback for shared tab audio or microphone sessions.

## Changes in beta 13

Send a web app and a specific test instruction to a paired phone. The tester can open the target, record a verdict and add a note. Download the report as JSON on the host or read it from an MCP client.

## Changes in beta 12

- Use Desk briefing on a spare phone to see unanswered questions, blocked tasks and progress. On supported browsers, turn on spoken updates or ask for a briefing using an on-device voice.
- Follow a local command with `secondlife track --title "Unit tests" -- npm test`. Runs with the same title get independent cards and report the real exit status.
- Answer questions on the phone from the host or an MCP client and recover the same dashboard after a temporary network interruption.
- Desktop archives include the optional MCP adapter. The host and tracker continue to use built-in Node modules.

## Changes in beta 11

- Pair a spare device as a task dashboard. Update cards from the host form, local build scripts or the optional MCP adapter in the source checkout.
- Each paired dashboard holds eight recent tasks. Disconnecting clears its cards.

## Changes in beta 10

- Desk board turns a phone or tablet into a shared sketchpad. Ink appears on both devices as you draw. Either device can export the board as PNG or undo its own strokes.
- Send notes, code snippets and web links in the same session. Copy or open a note on the paired device. The board clears when the session ends.

## Changes in beta 9

- A new icon, compact host console and simpler phone controls.
- Balanced screen sharing starts at up to 720p and 30 fps. Change quality while sharing, including Full HD for small text.
- Direct display sessions attempt to recover their connection after an interruption. The receiver can refresh playback with the current approval.
- Compatibility display retries stalled HTTP frame requests and reuses its drawing surface across frames.

## Changes in beta 8

- Open the screen recording settings pane from the Mac host after a display capture error. The user grants permission in System Settings.
- Show the paired phone whether it is waiting for screen sharing or tab audio. Audio-only capture errors explain how to start a display session.

## Changes in beta 7

- The main display button requests an entire monitor. Select a display thumbnail in the browser picker to mirror tab changes and app switches.
- The host identifies the actual capture surface when the browser reports it. It also provides Mac permission guidance when the browser returns no sources.

## Changes in beta 6

- Start the host with an existing Node.js installation using the source-only npm archive. This route uses no SecondLife native launcher or virtual monitor helper.
- Choose a browser tab directly in desktop Chrome. The browser asks which source to share.
- Keep the receiver paired after capture errors and show focused guidance for permission, source availability, and an inactive host tab.
- Apply display quality preferences after selection. If the source rejects the requested dimensions or frame rate, keep sharing at the browser's native settings.

## Changes in beta 5

- Keep the host and pairing session running if the optional virtual monitor is missing, blocked, or stops. The host page shows when the monitor is ready and when to choose an existing screen.
- Keep same-computer pairing available when network interfaces cannot be listed.
- Offer a fresh compatibility invitation after a direct display connection fails on localhost or trusted HTTPS. A receiver must pair again, and the host approves sharing again.
- Show recovery steps when a browser loses contact with the host.
- Exercise ordinary HTTP display pairing through a non-loopback receiver address in Chromium. The Apple Silicon package check also creates a display invitation after a missing helper or a terminated helper.

## Changes in beta 4

- The receiver selector distinguishes another Wi-Fi device from a test on the same computer.
- The host disables capabilities that require HTTPS when an HTTP Wi-Fi receiver is selected, with regular display sharing remaining available.
- Create a local invitation and open the receiver in another tab with a single link.
- The browser integration test covers both address choices and the availability of secure-only capabilities.

## Changes in beta 3

- Direct connection negotiation times out with actionable guidance after 30 seconds instead of leaving the device waiting indefinitely.
- Compatibility display stops and clears a frozen stream if it has no fresh frames for more than ten seconds.
- Trusted HTTPS round-trip and negotiation timeout regression tests.

## Changes in beta 2

- Lost signaling responses are retried until the browser acknowledges them.
- Re-pair repeatedly without consuming inactive session slots.
- A dedicated HTTPS display compatibility mode for browsers that cannot connect using WebRTC.
- Select a display quality preset, front or rear camera, and whether to keep the paired display awake.
- On Apple Silicon macOS, the extended-monitor launcher now starts the host and the virtual monitor together. Closing the host also releases the monitor.
- Release packaging covers ARM64 and x64 builds for macOS, Windows and Linux.

Chromium integration covers the six primary capabilities, Firefox checks direct WebRTC display playback, and macOS WebKit checks the compatibility display path. Release CI builds and checks the archives before publishing them. The Intel Mac build supports existing displays; its virtual-monitor helper failed the requested-resolution smoke test and is excluded. Physical devices and unsigned launcher behavior still require field validation.

## Installation

Extract the ZIP matching your operating system and CPU architecture and launch Start on Wi-Fi. On Apple Silicon macOS, Start extended monitor launches the host and the virtual display together.

Open the host page, choose a device function and scan the displayed QR code with a device on the same trusted network. Approve the matching code on the host. Camera/microphone and compatibility display over Wi-Fi require a certificate trusted by both devices. See the README for HTTPS setup.

No mandatory account or cloud relay is required. The packages are unsigned beta distributions. The included SHA-256 file lets you check the archive integrity.
