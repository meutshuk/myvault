# Privacy policy: MyVault

MyVault is a zero-knowledge password manager. This describes the browser extension, the desktop
app and the Android app. They talk to the MyVault sync server they were built for, which is run by
the operator named in the store listing. The two exceptions, the leak check and the update check, are
described below.

## What stays on your device

Your master password and your vault key never leave your device, and are never written to disk by
the extension. The extension keeps the vault key in the browser's memory (and in memory-only
`storage.session`, so a restarted background worker does not force a new sign-in). They are cleared
when you lock, sign out or close the browser.

## What the sync server receives

- your **account email**;
- a **key derived from your master password** (not the password itself) used to sign you in;
- your vault items, **encrypted on your device** before they are sent. The server cannot read
  them. It also stores each item's type (such as login or card), version number, size and
  timestamps;
- the **name and IP address of each device** you sign in on, and when it was last used, so you can
  see your devices and sign one out;
- your **password hint**, if you set one. It is not encrypted, because the server emails it to you
  when you ask for it, so never put the password itself in it.

The server sends sign-up codes, hints and security notices through an email provider, which
handles your email address and the text of those messages.

## What nobody receives

No analytics, telemetry, advertising identifiers or crash reports are collected. Apart from
the email provider above, and the leak check and the update check below, nothing is sent to third
parties. Your data is not sold or used for anything other than keeping your own vault in sync.

## Leak check

The desktop and Android apps can ask [Have I Been Pwned](https://haveibeenpwned.com) whether one of
your passwords is in a known leak. This is **off until you turn it on**, and you can turn it off again
at any time. For each password it sends the first 5 characters of a scrambled copy (a SHA-1 hash),
never the password, the website or your account. The service can see your device's IP address and that
MyVault is asking. The answers are stored encrypted on your device and deleted when you turn the check
off or sign out. The other password checks run on your device and send nothing.

## Updates

The desktop app checks GitHub for a newer version when it starts (you can turn this off in
Settings). That request reveals your device's IP address and the app version to GitHub, and nothing
from your vault. Browsers update the extension themselves.

## Websites

The extension reads the form fields of the page you are on, only to find login, card and code
fields to fill. Page contents are not sent anywhere. A password reaches a page only when you
choose to fill it.

## Your data

You can export your vault from the app (Settings, Import and export).

You can delete your account in the desktop and Android apps (Settings, Account and devices, Delete
account), which removes everything the sync server holds for it at once. Without the app, use
https://sync.utsh.uk/delete-account: we email you a link to confirm, and the account is deleted 7
days later unless you cancel. Encrypted server backups keep a copy for about 14 days. Devices you
signed in on keep their own encrypted copy until you sign out on them.

## Contact

Open an issue at https://github.com/meutshuk/myvault/issues.

## Android app

- **Autofill.** If you turn it on, MyVault is Android's autofill service. It sees the fields of
  the app or website you are filling only to find a matching login. It puts a secret into a form
  only after you unlock the vault and pick a login. Nothing it sees is sent anywhere.
- **Fingerprint or face unlock.** This uses Android's Keystore and a strong biometric. Your
  fingerprint or face never reaches MyVault, and nothing about it leaves the phone. The master
  password is required again after a restart, after 7 days, after 5 failed attempts, and when
  fingerprints change.
- **On the phone.** The vault is stored encrypted. Android backup is off, and screenshots and the
  recent-apps preview are blocked.
- **SSH.** A connection goes from your phone straight to the host you saved. The sync server
  never sees it.
- **Permissions.** The app asks for internet access only. It has no updater, so it makes no
  update checks. It collects no analytics, advertising identifiers or crash reports.
