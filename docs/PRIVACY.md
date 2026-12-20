# Privacy policy: MyVault

*Draft for the owner to review and edit before it is published as the store privacy-policy URL.*

MyVault is a zero-knowledge password manager. This describes the browser extension and the desktop
app. Both talk only to the MyVault sync server the app or extension was built for, which is run by
the operator named in the store listing.

## What stays on your device

Your master password and your vault key never leave your device, and are never written to disk by
the extension. The extension keeps the vault key in the browser's memory (and in memory-only
`storage.session`, so a restarted background worker does not force a new sign-in). They are cleared
when you lock, sign out or close the browser.

## What the sync server receives

- your **account email**;
- a **key derived from your master password** (not the password itself) used to sign you in;
- your vault items, **encrypted on your device** before they are sent. The server cannot read
  them. It also stores their version numbers and timestamps.

## What nobody receives

No analytics, telemetry, advertising identifiers or crash reports are collected. Nothing is sent to
the extension's author or to any third party, and your data is not sold or used for anything other
than keeping your own vault in sync.

## Updates

The desktop app checks GitHub for a newer version when it starts (you can turn this off in
Settings). That request reveals your device's IP address and the app version to GitHub, and nothing
from your vault. Browsers update the extension themselves.

## Websites

The extension reads the form fields of the page you are on, only to find login, card and code
fields to fill. Page contents are not sent anywhere. A password reaches a page only when you
choose to fill it.

## Your data

You can export your vault from the desktop app (Settings). The app has no way yet to delete an
account from the sync server; to have yours removed, contact the operator (below).

## Contact

Open an issue at https://github.com/meutshuk/myvault/issues.
