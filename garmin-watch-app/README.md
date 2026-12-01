# GarminWhoosh — Garmin Connect IQ Watch App

A lightweight Monkey C watch app for Garmin watches and Edge devices (including **Forerunner 245 Music**, Forerunner 255/265/955/965, Fenix 6/7/8, Epix, Venu 2/3, and Edge 530–1050) that lets you immediately trigger a **MyWhoosh → Garmin Connect** sync straight from your wrist.

## How It Works

1. Press **START** (or tap the screen) in the **GarminWhoosh** watch app.
2. Your watch sends a `POST` request via Bluetooth / Garmin Connect Mobile to your Supabase `sync-worker` Edge Function with your personal `x-watch-token`.
3. `sync-worker` checks MyWhoosh for new rides, patches the `.fit` file with your configured Garmin device headers, and uploads it straight to Garmin Connect.
4. Your watch vibrates and shows `Synced 1 new ride(s)!` or `Up to date (0 new)`.

## Build & Sideload to Your Garmin Watch

1. Install the free **Garmin Connect IQ SDK Manager** from https://developer.garmin.com/connect-iq/sdk/ and install the latest SDK + your watch's device files (e.g. `fr245m`).
2. Open `garmin-watch-app/` in VS Code with the official **Monkey C** extension (`garmin.monkey-c`), or build from the terminal:
   ```bash
   monkeyc -d fr245m -f monkey.jungle -o GarminWhoosh.prg -y /path/to/developer_key.der
   ```
   *(You can generate a free developer key inside VS Code via **Monkey C: Generate a Developer Key**.)*
3. **Sideload via USB**:
   - Plug your Garmin watch into your PC.
   - Copy `GarminWhoosh.prg` into `GARMIN/APPS/` on the watch.
4. **Add your Watch Sync Token**:
   - Copy your personal **Watch Sync Token** from the **GarminWhoosh Dashboard → Connections & Sync → Garmin Watch App**.
   - Paste it into **Watch Sync Token** inside the Garmin Connect IQ Mobile app settings (or in `properties.xml` before compiling if sideloading locally without the Connect IQ Store!).
