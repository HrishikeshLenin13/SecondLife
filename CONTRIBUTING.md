# Contributing to SecondLife

SecondLife is in public beta. Small, reproducible contributions are more useful than large speculative changes.

1. Read the architecture and current limitations.
2. Run `npm run check` before committing.
3. For pairing or transport changes, add tests and run the optional browser integration test.
4. Explain what changed, which operating systems and browsers were actually tested, and any remaining limitations.

Use the Device compatibility report template in GitHub Issues. A useful device report includes host OS, host browser/version, receiver OS, receiver browser/version, connection type, visible error messages and reproduction steps. Remove invitations, tokens, private addresses, screenshots containing private content, and sensitive network details before posting a report.

The project does not support silent capture, unattended remote administration, remote shell execution or hidden input injection. Each future hardware adapter must have explicit consent, visible status, and a local way to disconnect.
