# Capability protocol

The host creates an expiring session on loopback with a capability name. A single peer redeems its invitation and both devices display the same verification code. The host approves before the broker accepts signaling. Each endpoint polls with its own in-memory bearer credential and acknowledges the last processed signaling cursor. Unacknowledged messages remain queued if a response is lost. SDP offers originate at the sending endpoint. Answers and ICE candidates complete the direct WebRTC connection.

| Capability | Offerer | Payload |
| --- | --- | --- |
| display | Host | Selected display video track |
| display-compat | Host | Latest approved JPEG frame via local HTTPS (loopback HTTP for tests) |
| speakers | Host | Audio track from the chosen browser tab |
| camera | Device | Camera video track |
| microphone | Device | Microphone audio track |
| controls | Device | Ordered channel named secondlife-midi-v1 |
| files | Device | Ordered bidirectional channel named secondlife-files-v1 |

A control message contains one three-byte MIDI message encoded as JSON. The host accepts note on/off for notes 36–43 or control changes for CC 16–17. Device tilt is converted to CC 16 at the source. The host user selects the MIDI output.

File offers contain a name and size. Acceptance enables 16 KiB binary chunks and a shorter final chunk. End-of-transfer is valid only when the announced size matches received bytes. The recipient explicitly saves the assembled file. The beta limits each transfer to 64 MiB.

The optional macOS helper owns one virtual display for its process lifetime. The browser captures that display through the ordinary system picker. Closing the helper releases the display.

Each new capability needs a broker entry, a sender and receiver implementation, permission handling, session teardown, and an integration check covering its normal entry point. HTTP mode is limited to trusted local networks. Use trusted HTTPS for authenticated transport.

Compatibility display uses a separate authenticated frame endpoint. The host accepts only bounded JPEG frames after approval and the receiver requests newer versions. Frames are never stored to disk and the session clears the last frame on close. A remote receiver requires HTTPS.
