# Back up to any git host (SSH)

SSH remotes work in the desktop app. The iOS and Android apps sync over
HTTPS only.

Settings → Sync connects GitHub, or any HTTPS host with a username and a
token ("Other host"). For an SSH remote (GitLab, Gitea, Codeberg, your own
server) or a bare repo on a NAS, wire the remote yourself and Reflect's sync
loop adopts it (Plan 16).

The contract on macOS and Linux: **if
`ssh -o BatchMode=yes -T git@host` works in your terminal, sync works.**
Reflect runs the `ssh` program of your system (`/usr/bin/ssh` on macOS, `ssh`
from `PATH` on Linux), so your `~/.ssh/config`, keys, agent and `known_hosts`
apply. Reflect never stores SSH credentials. `ssh` runs with `BatchMode=yes`:
it never asks for a password or a passphrase, so the key must be in the agent,
in the macOS Keychain (`UseKeychain yes`), or have none. A URL without a user
(`ssh://host/repo`) logs in as the `User` of `~/.ssh/config` or as your local
user, the same as `git`; most hosts need `git@` in the URL.

Reflect does not read the environment of your shell. Set an agent other than
the system one (as 1Password) with `IdentityAgent` in `~/.ssh/config`, not with
`SSH_AUTH_SOCK` in a shell profile. On macOS a `ProxyCommand` gets the short
system `PATH`, so give it the full path of its program.

On Windows, Reflect uses its built-in SSH client: it reads keys from the agent
only, and ignores `~/.ssh/config`.

The managed GitHub sign-in is never sent anywhere but github.com.

## Recipe

```bash
cd /path/to/your/graph
git init -b main                                     # skip if it's already a repo
git remote add origin git@gitlab.com:you/notes.git   # any SSH remote
ssh -T git@gitlab.com   # confirms key auth works and records the host key
```

Then open (or refocus) the graph in Reflect. Settings → Sync shows the
remote, and sync runs the same as for GitHub.

A bare repo on another disk needs no credentials at all:

```bash
git init --bare /Volumes/NAS/notes.git
cd /path/to/your/graph && git remote add origin /Volumes/NAS/notes.git
```

## Restore on another machine

`git clone` the remote, then open the clone as a graph. The index rebuilds
from the files, and the remote is adopted automatically.

## When it fails

Failures surface in Settings → Sync (and the sidebar dot) and retry on
focus. Sync never wedges.

- **"Permission denied (publickey)"**: `ssh-add` your key, run the `ssh -T`
  command that the error names, then refocus Reflect.
- **"Host key verification failed"**: connect once with the `ssh` command
  that the error names, so the key lands in `~/.ssh/known_hosts`. Reflect
  never bypasses host-key verification.
- **"Remote host identification has changed"**: confirm the new key with the
  owner of the host, then remove the old one with the `ssh-keygen` command
  that `ssh` prints in the error.
- **HTTPS remote without a sign-in**: add one in Settings → Sync, or switch
  to the SSH URL with `git remote set-url origin git@host:owner/repo.git`.

**"Stop syncing"** drops the graph's `origin` (history stays). For a
hand-wired remote, the way back is the same `git remote add origin …`.

A hand-wired remote has no host API to check repository visibility, so
keeping the backup private is your responsibility. **Notes marked
`private: true` are included in the backup.**
