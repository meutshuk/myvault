# Phase 9: Deleting an account (0.3.0)

Status: **proposed, waiting for the owner's approval.** Nothing here is built.

A person can delete their account and everything the sync server holds for it, from the app
or, without the app, from a web page. Google Play requires both for an app that lets people
create an account.

## What gets deleted

The `users` row and everything that hangs off it: items, attachments, devices (names, IP
addresses, refresh tokens), the wrapped Vault Key, the hint and the recovery data, plus the
`registration_tokens` rows for that email, which have no foreign key. It is one transaction,
with explicit deletes for each table, so it does not rely on the database cascading (the
SQLite used in tests does not enforce it by default).

Encrypted database backups keep the data until they are rotated out. `deploy/backup.sh`
keeps the newest 14 files by default, about 14 days when run daily; copies sent elsewhere
with `BACKUP_UPLOAD_CMD` follow that place's own retention. The privacy policy will say so.

## Decisions

- **In the app: immediate.** The person types their master password, which proves who they
  are. There is no undo, so the dialog says what is lost and offers an export first
  (desktop) or says to export on the desktop (phone).
- **On the web: after 7 days.** The page must work for someone who lost the app or the
  master password, so it can only prove control of the mailbox. A stolen mailbox must not
  destroy a vault at once, so the deletion is scheduled, the owner is emailed a cancel link,
  and it runs after 7 days. The account works normally until then.
- **The web page never asks for the master password.** The server is untrusted, and a page it
  serves could keep what is typed.
- **Other devices keep their local copy.** The server rejects their next sync, but they are
  not wiped: otherwise a hostile server could erase vaults by claiming an account is gone.
  The person signs out on each to clear it. The extension already removes the account when
  the server rejects its session, and that stays as it is.
- **The email address can be used again** for a new, empty account.

## Server

| Route | Who | Does |
|---|---|---|
| `POST /api/v1/auth/delete` | signed in, plus `current_auth_key` | Deletes the account now. 204, or 401 for a wrong key |
| `GET /delete-account` | anyone | Page naming MyVault, what is deleted and kept, and an email form |
| `POST /api/v1/auth/delete/request` | anyone, by email | Always 202. Emails a one-hour link if the account exists |
| `GET /delete-account/confirm`, `/cancel` | emailed link | Shows a button only, because mail scanners open links |
| `POST /api/v1/auth/delete/confirm`, `/cancel` | emailed token | Schedules the deletion, or cancels it |

- Tokens are random, 256-bit, stored as hashes, single use. The routes share the `auth`
  rate limit. The link carries the token in the URL fragment, so it stays out of access logs.
- One migration: `users.deletion_due_at`, and a table for the deletion tokens.
- A task in the API checks hourly, and at start, for accounts that are due. It is safe to
  run twice, so more than one API process is fine.
- Notices by email: scheduled (with the cancel link) and deleted.
- Web deletion needs working email. Without SMTP the request answers 503, like sign-up.

## Apps

- **Rust:** `account_delete(password)` checks the password locally, sends the derived key, and
  only after the server's 204 runs the same local wipe as signing out: lock, end SSH
  sessions, clear SQLite. It also forgets the remembered email, and on Android the
  fingerprint unlock key. If the server cannot be reached, nothing changes on the device.
- **React:** one "Delete account" section in the shared `AccountPanel`, so desktop and
  Android both get it.
- **Extension:** a link in its settings to the web page. No deletion inside the extension.

## Invariants

No existing one changes. The master password stays in Rust, and the server only ever sees the
derived key, as it does when changing the password.

## Tasks (one commit each, with tests)

1. Server: immediate deletion.
2. Server: migration, web request, confirm, cancel, the due-account task and the pages.
3. Rust: `account_delete` against the fake server: success, wrong password, offline.
4. React: the section and dialog, on desktop and mobile.
5. Extension: the link.
6. Docs: security model, database schema, privacy policy, Play guide, changelog.

Tests that matter most: another account's data is untouched; no row for the account is left in
any table; an unknown email gets the same answer; a used, expired or cancelled token does
nothing; opening a link without pressing the button does nothing.

## Rollout

Deploy the server first, then release the apps: against an old server the app reports that
deletion is not available and changes nothing. The Play "data deletion" link is
`https://sync.utsh.uk/delete-account`.
