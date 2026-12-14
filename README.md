# Predictive Maintenance — IoT Cooling Monitor

An IoT predictive-maintenance project for a **Wei Huan knitting machine**. The ESP32 detects an object or material with an MH optical fork, controls status LEDs and a buzzer, and sends encrypted telemetry to a local Node.js dashboard.

## Project overview

The dashboard provides:

- Live ESP32 connection status
- Binary optical-fork detection state
- Rule-based anomaly scoring
- Warning and critical alerts
- Machine status and recommended actions
- Historical demo data and CSV export
- Simulated fan-speed and temperature scenarios

The current ESP32 firmware sends only the binary `detected` state. Temperature and RPM are **demo data** unless corresponding hardware and firmware support are added.

## Repository structure

```text
.
├── program/
│   ├── program.ino             # ESP32 firmware
│   └── secrets.example.h       # Wi-Fi, server and AES key template
└── dashboard/
    ├── index.html              # Web dashboard interface
    ├── app.js                  # Simulation, analysis and chart logic
    ├── style.css               # Dashboard styles
    ├── server.js               # Static server and encrypted telemetry API
    ├── config.json             # Dashboard thresholds
    └── README.md               # Dashboard-specific instructions
```

## Hardware

- ESP32-WROOM
- MH infrared/optical fork sensor
- Red LED
- Green LED
- Active or passive buzzer
- Wi-Fi network

### Default pin mapping

| Component | ESP32 GPIO |
| --- | --- |
| MH optical-fork `DO` | 4 |
| Red LED | 23 |
| Green LED | 2 |
| Buzzer | 22 |

The firmware assumes `LOW` means the optical fork has detected an object. Change `NIVEAU_DETECTION` in `program/program.ino` if the sensor module has an inverted logic level.

## Requirements

### ESP32 firmware

- Arduino IDE
- ESP32 board package
- The pinned components listed above

### Dashboard

- Node.js 18 or newer
- A modern web browser
- A computer and ESP32 on the same local network

No npm dependencies are required by the dashboard.

## Quick start

### 1. Configure the ESP32

Copy the secrets template:

```bash
cp program/secrets.example.h program/secrets.h
```

Edit `program/secrets.h` and set:

- `WIFI_SSID`
- `WIFI_PASSWORD`
- `DASHBOARD_URL`
- `DEVICE_ID`
- `AES_KEY_HEX`

The dashboard URL should use the computer's LAN address, for example:

```text
http://192.168.1.100:8000/api/telemetry/encrypted
```

Do not use `127.0.0.1` for the ESP32 because that address refers to the ESP32 itself.

### 2. Start the dashboard

Generate a unique 32-byte AES key:

```bash
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copy the 64-character result into `AES_KEY_HEX` in `program/secrets.h`, then start the server:

```powershell
$env:WEIHUAN_AES_KEY_HEX = "<YOUR_64_CHARACTER_HEX_KEY>"
$env:DASHBOARD_HOST = "0.0.0.0"
node dashboard/server.js
```

On macOS or Linux:

```bash
export WEIHUAN_AES_KEY_HEX="<YOUR_64_CHARACTER_HEX_KEY>"
export DASHBOARD_HOST="0.0.0.0"
node dashboard/server.js
```

Open `http://localhost:8000/` in a browser.

To allow only local-network access, keep `DASHBOARD_HOST=0.0.0.0` in mind: use this server only on a trusted private network.

### 3. Upload and run

1. Open `program/program.ino` in Arduino IDE.
2. Select the ESP32 board and serial port.
3. Upload the firmware.
4. Open the Serial Monitor at `115200` baud.
5. Confirm that the ESP32 connects to Wi-Fi.
6. A successful encrypted request returns HTTP `204` from the dashboard.

Every two seconds, the firmware sends an encrypted payload containing the device ID and optical-fork state.

## Telemetry security

Telemetry is protected with **AES-256-GCM**:

- A fresh 12-byte nonce is generated for every packet.
- The 16-byte authentication tag authenticates the encrypted payload.
- The Node.js server verifies the tag before updating dashboard data.
- Repeated nonces are rejected for five minutes while the server is running.
- The shared key is used only by the ESP32 and local server.

`DASHBOARD_URL`, `WIFI_PASSWORD`, `AES_KEY_HEX`, and `WEIHUAN_AES_KEY_HEX` must remain private. `program/secrets.h` is ignored by Git.

This design does not provide HTTPS for the browser UI or ESP32 authentication. It is intended for a trusted local-network demonstration.

## Dashboard configuration

Dashboard thresholds are stored in `dashboard/config.json`:

```json
{
  "nominalRpm": 2400,
  "ambient": 28,
  "baseTemp": 42,
  "warnT": 55,
  "critT": 70,
  "warnRpm": 1800,
  "critRpm": 300
}
```

The settings page also exposes key thresholds during runtime. Because RPM and temperature are simulated, alert behavior in the current implementation should be treated as demonstration logic rather than a validated maintenance model.

## API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/telemetry/encrypted` | Receive ESP32 AES-GCM telemetry |
| `GET` | `/api/latest` | Retrieve the latest decrypted telemetry and connection state |
| `GET` | `/` | Serve the dashboard |

The ESP32 currently sends an envelope with `version`, Base64 `nonce`, and Base64 `ciphertext`.

## Troubleshooting

| Problem | Check |
| --- | --- |
| ESP32 cannot connect | Wi-Fi credentials, 2.4 GHz compatibility and router connection |
| Dashboard receives no data | The ESP32 and server share a LAN, and `DASHBOARD_URL` contains the server's LAN IP |
| Server returns `503` | `WEIHUAN_AES_KEY_HEX` is not set or is not 64 hexadecimal characters |
| Server returns `400` | ESP32 and server keys differ, or the packet nonce/envelope is invalid |
| Sensor state is reversed | Swap `NIVEAU_DETECTION` between `HIGH` and `LOW` |
| Dashboard always shows demo data | Confirm HTTP `204` responses and check `/api/latest` |

## Future work

- Add real temperature and fan-RPM sensors
- Train and validate an actual predictive-maintenance model
- Persist telemetry and alert history
- Add HTTPS and authenticated user access
- Add OTA firmware updates and device health monitoring
- Add automated tests and a hardware-in-the-loop setup

## License

No license is currently declared. All source code is available in this repository, but a license should be added before redistributing or deploying the project externally.
