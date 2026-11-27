# Testing the display prototype

## Automated checks

Run `npm run check` for syntax, pairing/state-machine, HTTP, and mocked peer signaling tests. The optional `npm run test:browser` test uses two real Chromium browser sessions and a synthetic canvas stream. A passing browser test confirms media delivery in that one environment, not compatibility with external physical devices.

## Manual compatibility kit

Perform these checks on devices you own, on a trusted private network:

| Case | Expected result |
| --- | --- |
| Host and receiver on loopback | Invitation requests approval; stream begins only after approving and selecting a screen. |
| Receiver on a second device | Pair locally, approve matching code, display selected screen in fullscreen. |
| Reject a pairing | No video appears. A fresh invitation is needed. |
| Stop screen capture from browser UI | Both devices end the session. |
| End session from receiver | Host stops all captured tracks and returns to standby. |
| Refresh the host | Capture ends; the previous invitation/session is not resumed. |
| Wi-Fi isolation / network interruption | Clear connection error, no external relay. |
| Rotate phone or tablet | Receiver remains usable; video retains its aspect ratio. |

Record the exact devices, browser versions, and pass/fail results. Do not infer support from an untested device.

## First-release validation

- Automated Node checks: run in CI and locally.
- Browser integration: provided, must run on a host with Playwright Chromium installed.
- Real-device screen selection, playback and measured performance: pending.
