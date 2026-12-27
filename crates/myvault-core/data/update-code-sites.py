#!/usr/bin/env python3
"""Rewrites code-sites.txt: the sites that accept one-time codes from an authenticator app.

Usage: git clone --depth 1 https://github.com/2factorauth/twofactorauth /some/folder
       python3 update-code-sites.py /some/folder
"""

import json
import re
import subprocess
import sys
from pathlib import Path

# The list names services, such as mail.google.com, but not where people sign in to them.
SIGN_IN_SITES = {"google.com", "live.com", "microsoft.com"}
DOMAIN = re.compile(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+")

source = Path(sys.argv[1])
commit = sys.argv[2] if len(sys.argv) > 2 else subprocess.check_output(
    ["git", "-C", source, "rev-parse", "HEAD"], text=True
).strip()

sites = set(SIGN_IN_SITES)
for path in (source / "entries").glob("**/*.json"):
    for entry in json.loads(path.read_text()).values():
        if "totp" in (entry.get("tfa") or []):
            sites.update([entry["domain"], *(entry.get("additional-domains") or [])])
sites = sorted(site for site in sites if DOMAIN.fullmatch(site))

notice = (source / "LICENSE.md").read_text()
assert "MIT License" in notice, "the licence of the list has changed: check it before using it"
# The whole notice goes along, because the list is built into the app.
header = [
    "Sites that accept one-time codes from an authenticator app. Made by update-code-sites.py",
    f"from https://github.com/2factorauth/twofactorauth at {commit}.",
    "",
    *notice.strip().splitlines(),
]
lines = [f"# {line}".rstrip() for line in header] + sites
Path(__file__).with_name("code-sites.txt").write_text("\n".join(lines) + "\n")
print(len(sites), "sites")
