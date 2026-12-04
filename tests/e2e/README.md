# End-to-end test (real headless Chromium)

Runs the real app in Chromium: setup, PIN lock, lockout, auto-lock, ZIP export,
tampered-file rejection, restore with typed confirmation, reload persistence,
and offline operation after the server process is stopped.

Requirements (installed outside the app bundle, test-only):
    npm install --no-save @sparticuz/chromium@131 puppeteer-core@23
Run:
    node tests/e2e/e2e.mjs

The script starts its own static server on 127.0.0.1:8765 and stops it during
the offline step. Downloads are written to ./downloads.
