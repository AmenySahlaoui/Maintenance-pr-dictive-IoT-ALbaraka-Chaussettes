# Wei Huan Cooling Monitor — AES-GCM integration

The existing alarm sketch at `program/program.ino` keeps its LED and buzzer behavior and can also send the optical fork's binary detected/not-detected state to the dashboard. The dashboard continues to label RPM and temperature as demo data because the current sketch does not measure those values.

## Run the dashboard receiver

Node.js 18 or newer is required; no npm packages are needed. Stop the old `python -m http.server 8000` process first, then open PowerShell in this folder.

Generate a one-time AES-256 key and keep it private:

~~~powershell
$key = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
$env:WEIHUAN_AES_KEY_HEX = $key
$env:DASHBOARD_HOST = "0.0.0.0"
node server.js
~~~

Copy the generated 64-character hex key into `AES_KEY_HEX` in your private `program/secrets.h`, and keep the same value in `$env:WEIHUAN_AES_KEY_HEX` whenever you start the server. Do not post the key or put it in `app.js` or `index.html`.

`DASHBOARD_HOST=0.0.0.0` lets the ESP32 reach the computer over the local network. Use this only on a trusted private Wi-Fi network. The AES-GCM key is shared only by the ESP32 and local server. The web page itself does not receive the key. This encrypts/authenticates telemetry payloads; it does not provide HTTPS for the dashboard UI or user authentication. Anyone with physical access to the ESP32 may be able to extract its firmware key.

## Configure and upload the existing ESP32 sketch

1. In PowerShell, run `Copy-Item .\program\secrets.example.h .\program\secrets.h`. This private file is ignored by Git; configure it before uploading.
2. Set `WIFI_SSID`, `WIFI_PASSWORD`, and `DASHBOARD_URL` in `secrets.h`. Use `http://<COMPUTER_LAN_IP>:8000/api/telemetry/encrypted`; find the computer's IPv4 address with `ipconfig`, and do not use `127.0.0.1` in the ESP32 URL.
3. Paste the same 64-character AES key into `AES_KEY_HEX` in `secrets.h` and `$env:WEIHUAN_AES_KEY_HEX` on the server.
4. Open `program/program.ino` in Arduino IDE and upload it. The original sensor, LED and buzzer behavior is retained. The ESP32 sends encrypted binary sensor readings every two seconds; Serial Monitor response `204` means the server accepted the packet.

The sensor is reported as a binary detected/not-detected state, not RPM. The current hardware has no temperature sensor in this integration, so temperature and RPM remain demo data.

## Encryption details

The ESP32 encrypts JSON using AES-256-GCM with a fresh 12-byte random nonce for every packet. The authentication tag is appended to the ciphertext. The envelope is JSON with `version`, Base64 `nonce`, and Base64 `ciphertext`; the server verifies the GCM tag before accepting telemetry. Repeated nonces are rejected while the receiver is running.

Endpoint: `POST /api/telemetry/encrypted`  
Browser feed: `GET /api/latest` (decrypted values remain on this computer)  
Shared authenticated data: `wei-huan-telemetry-v1`
