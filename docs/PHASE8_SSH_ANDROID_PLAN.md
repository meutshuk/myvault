# Phase 8: SSH on Android

Plan of record for the SSH tab on the phone. Phase 7 (`docs/PHASE7_MOBILE_PLAN.md`) shipped
the vault, autofill and locking. The Rust SSH core (russh, TOFU host keys, keys held in
Rust) already compiles for Android and its commands are registered there; this phase adds
the phone UI and the keyboard handling a terminal needs on a touch screen.

## What does not change

No new trust boundary. SSH still starts on the phone and goes straight to the host; the
backend never proxies it. `ssh_connect` still takes only a host item id. Keys, passphrases
and terminal bytes stay between Rust and the terminal view, and nothing is logged. A
changed host key is still a hard block with no override. Locking the vault ends every
session, and so does the new background lock (`docs/SECURITY_MODEL.md`, "Locking").

## Decisions

- **One fourth tab, "SSH"**, between Vault and Generator, as in the Stitch screens. It
  lists `ssh_host` items and the open sessions. Adding or editing a host stays in the
  vault editors (7.5); the SSH tab only connects.
- **Sessions live above the tabs.** `useSessions` moves up to `MobileShell`, so switching
  tabs does not drop a connection. Android may still stop the app in the background; the
  background lock then ends the session on purpose.
- **The terminal is the desktop `TerminalView`** (xterm.js), sized for a phone: 13 px,
  fitted to the visible area, refitted when the on-screen keyboard opens or closes
  (`visualViewport`).
- **An extra-keys row** above the keyboard: Esc, Tab, Ctrl, Alt, the four arrows and the
  symbols a phone keyboard hides (`| ~ / - _`). Ctrl and Alt are one-shot toggles that
  turn the next typed key into its control code. The mapping is a pure function with tests.
- **Paste** from the clipboard goes through the terminal's own paste path (xterm
  bracketed paste), a button in the row. **Copy out of a terminal is not built**: xterm.js
  has no touch selection, and clipboard writes must stay in Rust, so it would need a new
  command. Left for later if wanted.
- **Soft-keyboard typing needs its own path** (`softKeyboard.ts`). Found on the emulator:
  xterm.js alone doubled and dropped letters with Gboard (`ls /tmp` became `ls /tmmpmpp`).
  Plain `insertText` is now sent directly; composition is left to xterm.
- **No new Rust or Kotlin.** If the commands turn out not to work on the emulator, that is
  fixed in this phase, not worked around in JS.

## Tasks (1 task = 1 commit, tests in the same commit)

| Task | Branch | Status |
| --- | --- | --- |
| 8.0 this plan | `docs/phase8-ssh-plan` | built |
| 8.1 SSH tab: hosts, sessions, connect, host-key dialog | `feature/android-ssh-tab` | built |
| 8.2 phone terminal: extra keys, paste, soft-keyboard input | `feature/android-ssh-terminal` | built |
| 8.3 emulator check against a local sshd, docs, review | (with 8.2) | done |

Each branch is cut from the one before it until the owner merges them.

## Verification

Per task: Vitest, lint, typecheck, and the Rust and Android clippy runs if Rust changes.
Emulator: a throwaway `sshd` on the Mac (high port, key login, throwaway user key made for
the test), an `ssh_host` item for it, connect from the phone, type commands, use the extra
keys (Ctrl+C, Tab completion, arrows), check the unknown-host prompt and that a changed key
blocks, then lock and confirm the session ended.

## What was checked (8.3)

On the emulator against a throwaway `sshd` (127.0.0.1:2222, key login, a key generated
inside the app): the unknown-key prompt showed the server's real fingerprint; connect and
sign-in by key; typing, Ctrl+C and the Up arrow with the on-screen keys; a screen-off lock
ended the session on the server; a replaced host key blocked with nothing sent. Not checked:
a docked (non-floating) keyboard, where the page should shrink (the activity already adds
the keyboard inset), swipe and predictive typing, Tab completion and symbols by tapping,
and paste. Real-phone typing is the main open risk.

## Not in this phase

Port forwarding, SFTP, a session list that survives the app being killed, tmux
integration, and hardware-keyboard shortcut tuning.
