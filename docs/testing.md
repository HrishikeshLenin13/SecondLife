# Compatibility testing

The Node suite checks pairing, expiry, role permissions, queue limits, HTTP handling, WebRTC signaling and a trusted TLS frame round trip (where OpenSSL is available). CI runs it on Windows, macOS and Ubuntu with Node 20, 22 and 24. The macOS job creates and removes a virtual monitor and checks its active display ID. Packaged builds start from their extracted archives on each release runner.

The Chromium job opens isolated host and device browser sessions. It exercises video playback, stopping, repeat pairing, rejection, camera and microphone media with emulated capture devices, MIDI messages, file acceptance and byte comparison, and tab-audio track selection. The Desk board tests draw across connected pages, undo one participant’s stroke, exchange notes, and inspect the exported PNG. Chromium also exercises touch input and copying over both localhost and HTTP LAN. Use `npm run test:browser` with the documented Playwright version.

## Physical-device acceptance

Use the exact beta ZIP for your host architecture. Note the host and spare device models, OS and browser versions, build version and connection method. For a Mac extended display, move an application window to the new monitor, share it, and verify the original desktop remains usable. Stop sharing and close the helper. Confirm the monitor disappears.

| Function | Observation to record |
| --- | --- |
| Wi-Fi pairing | QR scan, matching code, successful approval, rejected invitation and fresh pairing |
| Display | Source picker, orientation changes, resolution and frame rate during motion |
| Camera and microphone | Permission approval and denial, observed playback, capture indicators disappearing after stop |
| Speakers | Tab audio audible on device and silent after disconnection |
| MIDI and tilt | Selected physical or virtual output receives pad notes and CC values, including note release |
| Files | Matching source and destination bytes, declined offer and interrupted transfer |
| Desk board | Draw on both devices, undo one stroke, open a shared URL, copy a multiline note, and check the saved PNG on the receiving device |
| Task dashboard | Track a command, answer a question, and confirm the phone recovers after losing and regaining Wi-Fi |
| Spoken briefing | Select an on-device voice, hear a briefing, toggle updates and check that disconnect stops speech |
| Network recovery | Interrupt Wi-Fi, confirm capture stops, reconnect with a fresh invitation |
| Long session | Record duration, battery use, reconnect behavior and observed heat or latency |

Report results with `pass`, `fail` or `unavailable` for each tested combination. Omit invitation links and private content.

The receiver interoperability job tests Firefox using WebRTC and WebKit using the compatibility JPEG display mode. Direct WebRTC to WebKit failed to establish ICE connectivity in earlier Linux and macOS CI runs; it remains experimental on that engine. Physical Safari/iOS compatibility still needs a real-device check.


The dashboard tests cover real tracked commands, overlapping titles, failed exits, interrupted polling and the MCP question and reply round trip. The browser fixture supplies local and remote voice profiles and records utterances to test opt-in behavior, question content, task results, and duplicate suppression. Audible output depends on the receiver's installed voices and is part of physical-device acceptance.
