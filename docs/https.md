# Trusted HTTPS on your local network

Camera and microphone access in modern browsers requires a secure context. SecondLife also requires HTTPS for compatibility display when the receiver is on another device. A localhost-only test can use HTTP.

Use an existing certificate and private key trusted by both devices. The certificate must include the host name used on the computer (localhost) and the local IP address used for the receiver link. The IP can change when you join another Wi-Fi network.

## Local certificate setup

For development on devices you personally own and administer, one option is [mkcert](https://github.com/FiloSottile/mkcert). Follow its official installation instructions. If you choose to establish your own local certificate authority, understand that trusting it enables certificates issued by that authority to be trusted on that device. Keep its signing key private.

1. Run SecondLife in Wi-Fi mode once and note the receiver IP address in the terminal. Stop SecondLife.
2. In a private directory outside the repository, follow mkcert's local certificate authority setup. Generate a certificate with the relevant addresses, for example:

   ```bash
   mkcert -cert-file secondlife-cert.pem -key-file secondlife-key.pem localhost 127.0.0.1 192.168.1.25
   ```

   Replace the example private LAN IP with your host's actual address.

3. Follow the operating system's documented certificate installation options for your own receiver device. For mkcert, the **public root certificate** is rootCA.pem at the location printed by mkcert -CAROOT. Never copy rootCA-key.pem or secondlife-key.pem to the receiving device. Verify that the public certificate is yours before trusting it. Apple documents [certificate trust controls](https://support.apple.com/en-us/102390). Device management policies may prevent installing user certificates.
4. Start SecondLife with the certificate and key. From a source checkout:

   ```bash
   npm start -- --lan --open --tls-cert /path/to/secondlife-cert.pem --tls-key /path/to/secondlife-key.pem
   ```

   From an extracted macOS or Linux archive, run `./node bin/secondlife.mjs` instead of `npm start --`. On Windows, use `node.exe bin/secondlife.mjs` from the extracted directory.

5. Open the HTTPS host page and scan the invitation. Both browsers must verify the certificate normally. Do not bypass certificate warnings.

When you no longer need your local authority, remove its public certificate from the relevant trust stores using your operating system's certificate management controls. Keep signing keys and private keys outside the repository, and never attach them to an issue.

## Common problems

- Certificate name mismatch: the exact IP in the receiver URL must be listed in the certificate. Generate a new certificate if the address changed.
- Untrusted issuer: verify the issuer and use the platform's documented trust controls, or use a certificate already trusted by both devices.
- Connection timed out: make sure the devices are on the same private network and the host firewall permits the chosen service port. Guest networks may isolate devices.
- Safari display connection never starts: try the compatibility display capability with trusted HTTPS.
- Browser camera permission denied: use the browser's normal site permission controls and initiate capture again from the paired device.
