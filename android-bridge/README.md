# Drony Phantom 4 bridge

The Android app receives the original Phantom 4 primary RGB camera and flight state over the controller's USB connection. It sends a reduced-size copy of the decoded camera preview and the latest aircraft readings over authenticated HTTPS to a Windows x64 Drony station. The computer performs inference. The companion runs in the foreground and stops publication when you leave it. It has no aircraft command endpoints.

## Fly with the controller and local FPV

Select Drony Bridge as the USB accessory app. Android gives the controller connection to one app. Use DJI GO 4 in a separate session. Manual flight, gimbal tilt and the physical return-home button use the Phantom 4 controller. The phone decodes the primary feed locally. Station pairing, Wi-Fi and publishing are optional for this view. [DJI USB accessory FAQ](https://developer.dji.com/mobile-sdk/documentation/faq/index.html) · [Remote controller guide](https://developer.dji.com/mobile-sdk/documentation/introduction/component-guide-remotecontroller.html)

The preview uses either landscape orientation and fits the whole decoded frame. Tap the picture to hide or restore the HUD. An interrupted feed restores the HUD and covers the old frame. Relative altitude is measured from takeoff. Distance is horizontal distance to the aircraft’s recorded home point and requires a current GPS fix. The flight and battery readings expire independently. Registration, pairing and publishing are under **Settings**. [DJI decoder reference](https://developer.dji.com/api-reference/android-api/Components/CodecManager/DJICodecManager.html) · [Flight state reference](https://developer.dji.com/api-reference/android-api/Components/FlightController/DJIFlightController_DJIFlightControllerCurrentState.html)

**Return home** is available during supported manual flight modes with fresh flight state, a recorded home point and usable coordinates. **Cancel return** appears when the aircraft reports go-home mode. Both require confirmation and send a single local flight-controller command. An acknowledgement reports SDK acceptance. The flight-mode readout shows the aircraft’s reported mode. [DJI flight-controller commands](https://developer.dji.com/api-reference/android-api/Components/FlightController/DJIFlightController.html)

## Use the prepared station

1. Connect the phone and computer to the same private Wi-Fi network. Import the pairing once. The phone discovers the paired PC over UDP 5444 and verifies its certificate over HTTPS, including after either device changes address. Use a 5 GHz ground network when available. The GL300C uses the USB data cable to the phone and Lightbridge to the aircraft.
2. Start `start-dji-field.bat` from the Drony checkout. Open **http://localhost:5173** on the computer. The console starts the local database, media receiver, backend, and dashboard. Keep the console open during monitoring. Ctrl+C stops the station.
3. Transfer `android-bridge/app/build/outputs/apk/debug/app-debug.apk` and **only** `backend/.dji/phone.json` to the Realme phone privately. Install the APK. The pairing file contains publisher credentials. Keep the station private key and database password on the computer.
4. Create a DJI **Android Mobile SDK** application for the exact package **org.drony.bridge**. Open Drony Bridge on the phone, open **Settings → DJI app key**, enter your app key, and register once while online. The app also accepts a manifest key through the Gradle build. DJI documents cached registration for subsequent offline starts. [DJI Android quick start](https://developer.dji.com/mobile-sdk/documentation/quick-start/index.html) · [SDK registration](https://developer.dji.com/mobile-sdk/documentation/introduction/sdk-guide-sdkmanager.html)
5. Open **Settings → Import station pairing file** and select `phone.json`. For the first bench check, remove the propellers. Power on the linked controller and aircraft. Connect the controller's mobile-device USB port to the phone using a data cable and give Drony Bridge ownership of the accessory. If DJI GO 4 opens automatically, clear its USB default. [DJI USB accessory FAQ](https://developer.dji.com/mobile-sdk/documentation/faq/index.html)
6. Wait for **Phantom 4 connected** and a changing camera preview on the phone. Tap **Settings → Start publishing**. The app reports receiver acknowledgement for video separately from telemetry delivery. In Drony select **Phantom 4** on Live. Field startup selects it by default.
7. With cellular data and the router WAN disabled, restart the app and station. Confirm video, flight state, battery and a manual fire-page snapshot. Check GPS outside with a valid fix. Unplug and reconnect USB, then interrupt Wi-Fi. Verify stale status and recovery. Compare battery and GPS against DJI GO 4 in a separate session.

The operator dashboard shows unavailable fields explicitly. GPS is displayed as aircraft coordinates, altitude is relative to takeoff, speed is horizontal ground speed, and climb is positive upwards. The Live and Fire previews continue during analysis pause. Stopping the detector ends the Python preview. The Android station link continues independently.

## Provision another Windows x64 station

Use Node 24, the existing Drony Python environment and model files, Android Studio with SDK platform 34 for Android builds, and Git for Windows OpenSSL or an `OPENSSL_BIN` path. Run these commands **in the repository root** while online. On an already provisioned station, use the field launcher directly.

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
npm.cmd ci --prefix backend/field --ignore-scripts
python -m pip install -r backend/ML/requirements.txt
Push-Location backend
node node_modules/prisma/build/index.js generate --config=database/prisma7.config.ts
Pop-Location
npm.cmd run build --prefix frontend
& .\backend\scripts\installReceiver.ps1
node backend/scripts/pairBridge.js <private-IPv4-address-of-this-PC>
```

The receiver installer verifies the Windows x64 MediaMTX v1.15.5 archive against its release SHA-256. The pairing command creates a dedicated station certificate valid for one year, independent video and telemetry credentials, a receiver configuration and the phone import file. To replace an expired certificate, stop the station, move the existing `backend/.dji` directory to a private backup, generate a new pairing, and import the new phone file. This directory is separate from field History.

If Wi-Fi blocks broadcast, enter the current PC IPv4 address under **Settings → Station address hint**. Networks with client isolation prevent direct streaming. Allow UDP **5444** for discovery on trusted LANs. Current phone and station versions use TCP **5443** for both telemetry and video. Bridge sends JPEG frames over a streaming HTTPS request. Live displays the newest received frame directly, while the detector consumes a separate copy. Bridge Settings shows whether station verification used Wi-Fi discovery or the fallback address. The detector reads the preview from a loopback MJPEG endpoint. The pilot sees the original local DJI video. TCP **1935** remains available for legacy RTMP publishers. If Windows Firewall blocks the phone, limit inbound access on those ports to your private field LAN. Use a trusted, encrypted Wi-Fi network because RTMP itself uses plaintext. The telemetry client trusts the certificate from the pairing file and checks the paired certificate identity independently of its IP address. Operator HTTP endpoints, RTSP, the receiver API, and the portable database listen on loopback.

The default field launcher owns a private PostgreSQL cluster at `127.0.0.1:55432` under `backend/.field-data/postgres` and runs the repository migrations there. Field snapshots are isolated in `backend/.field-data/snapshots`. The store retains the latest 50 images, including archived images, and database retention follows Drony's existing policy. Cloudinary uploads and online weather/place lookup are suppressed in field mode. The flood map's external tiles require connectivity. A local browser font fallback is available. Back up the field data and password while the station is stopped.

For a separately managed local PostgreSQL database, use `backend/.env.field.local` with `DATABASE_URL` for your migrated local database. Use Drony's standard launcher for the normal file/webcam setup. Stop the normal Drony instance before using the field launcher because they share dashboard and detector ports.

## Build the Android app

Open `android-bridge` as a separate Android Studio project. The wrapper pins Gradle 8.13 and the app declares DJI Mobile SDK 4.18. The debug APK supports ARMv7 and ARM64. To embed the DJI key in the manifest, add `DJI_APP_KEY=your-key` to the ignored `android-bridge/local.properties` alongside Android Studio's SDK path, or set `DJI_APP_KEY` in the build environment. Keep keys out of version control.

```powershell
cd android-bridge
.\gradlew.bat assembleDebug
```

The APK is under `app/build/outputs/apk/debug/`. Keep Android's date/time correct for HTTPS certificate validation. The phone's SDK registration and real aircraft/firmware compatibility require a physical bench test. [DJI V4.18 sample](https://github.com/dji-sdk/Mobile-SDK-Android/tree/v4.18) · [VideoFeeder](https://developer.dji.com/api-reference/android-api/BaseClasses/DJIVideoFeeder.html) · [LiveStreamManager](https://developer.dji.com/api-reference/android-api/Components/LiveStreamManager/DJILiveStreamManager.html)

## Diagnose and test

| Symptom | Check |
|---|---|
| Registration fails | Verify the key's Android package, first-run internet access, and permissions. If needed, embed the key in the manifest and rebuild. |
| No aircraft or black phone preview | Check the linked aircraft model, the USB data cable, Android accessory app selection, and that the phone stays in the foreground. |
| Phone preview works but Drony shows waiting | Verify the paired IP, private LAN, firewall, media receiver console, and primary stream. DJI publisher code `-3` indicates missing H.264 SPS/PPS. Note the aircraft and controller firmware and test DJI's tagged live-stream sample on this exact phone. |
| Telemetry works but video stalls | Check RTMP independently. With the HTTPS receiver, “Preview received” means the station accepted a camera frame. Legacy RTMP uses the receiver byte counter. Drony uses the last decoded frame for its own camera status. |
| Camera works but a reading is unavailable | Flight and battery state expire independently after three seconds. Coordinates require a usable DJI GPS signal. |
| Field launcher reports a port conflict | Stop the previous field or ordinary station normally and retry. Local service ports are 5001, 5002, 5173, 8554, 9997 and 55432. |

An isolated transport test uses the repository's severe-fire clip, an HTTP test sink and temporary receiver ports. From the repository root run:

```powershell
python -B backend/ML/tests/bridge_smoke.py backend/.dji-tools/mediamtx.exe <path-to-ffmpeg.exe>
```

For field qualification, measure a visible clock through the complete camera-to-browser path. Record preview latency, time to verdict, handset temperature, and recovery after USB/Wi-Fi interruption over at least 20 minutes. The replay test does not measure the Lightbridge or Android portion.
