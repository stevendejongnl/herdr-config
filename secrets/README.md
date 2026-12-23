# Secrets for Claude

Give Claude Code commands secrets from 1Password, Bitwarden and the logins of glab, gh and tea,
without Claude seeing the values.

Claude sees only names. The value comes from the vault when a command runs, goes into that
command's environment only, and is replaced with `<concealed:NAME>` in anything the command prints.

## Files

| File | What it does |
|---|---|
| `secret-run` | Runs a command with the secrets of the nearest `.env.secrets` / `.env.op` and `global.env`. Also `list`, `check`, `status`, `lock`. |
| `global.env` | Names for every project: `GITLAB_TOKEN` (glab), `GITHUB_TOKEN` (gh), `GITEA_TOKEN` (tea). |
| `secret-hook` | Claude Code `PreToolUse` hook for Bash. Wraps commands that use a secret name in `secret-run`, and blocks direct vault reads. |
| `../mods/secrets/` | Herdr sidebar section: names, vault, test, lock state. Never shows a value. "Edit file" opens the project's file in nvim in a Herdr terminal; without one, "New .env.secrets" opens a new file at the git root. |

## A project's secrets

Put a `.env.secrets` in the project (or a parent folder). It holds references, not values, so it
is safe to commit and to show Claude. Each line picks its vault:

```
GITLAB_TOKEN=op://Work/GitLab/token        # 1Password
HETZNER_API=bw://Hetzner API               # Bitwarden item, password
HETZNER_USER=bw://Hetzner API#username     # a field: username, totp, notes or a custom field
MAIL_PASS=bw://Mail/Fastmail               # item Fastmail in Bitwarden folder Mail
GITLAB_TOKEN=glab://gitlab.com             # the token glab is logged in with for this host
GITHUB_TOKEN=gh://github.com               # the token gh is logged in with for this host
GITEA_TOKEN=tea://gitea                    # the token of tea login "gitea"
```

A `.env.op` (the 1Password `op run` format) is read too. Priority: `.env.secrets`, then `.env.op`,
then `global.env`. When a name's reference fails, the same name from the next file is tried, so a
project whose 1Password item is missing still gets `GITLAB_TOKEN` from glab.

The last fallback is a plain value in the nearest `.env` (for example `GITLAB_TOKEN_NAME=my-token`).
Only names that a secrets file already defines are read from it; other `.env` lines are ignored.
Use it for values that are not secret. `secret-run check` prints the source that gave each value,
and the panel shows it as `fallback: <source>` when the first reference failed.

## Use

Claude writes the name and the hook does the rest:

```
curl -H "PRIVATE-TOKEN: $GITLAB_TOKEN" https://gitlab.com/api/v4/user
```

runs as `secret-run --only GITLAB_TOKEN -- bash -c '...'`. By hand:

```
secret-run list               # names, vaults and references
secret-run check              # ok or failed per name, never a value
secret-run -- make deploy     # run with all the project's secrets
secret-run status             # 1Password values cached, Bitwarden unlocked
secret-run lock               # forget the cached 1Password values now
```

The hook denies `op read`, `op inject`, `op item get --reveal/--fields`, `rbw get`, `rbw code`,
`bw get`, the token commands of glab and gh, and reading the config files of tea, gh and glab,
so Claude cannot print a value straight from where it is stored. Inside `$(...)` these commands
stay allowed, because the value then goes into the command, not to the output. `op run` is
allowed: it conceals values itself.

The hook checks the whole command text, so a heredoc that only mentions a blocked command is
blocked too. It looks for secret files from Claude's working folder, not from a `cd` inside the
command.

## A script that needs a name: `--need`

A script or skill that wants a secret can say so: `secret-run --need NAME=REF -- <command>`
(repeat `--need` for more names). `REF` is the reference to map when the name is missing.

| The name is | `secret-run` does |
|---|---|
| mapped in a project file or `global.env` | runs the command with the value, as usual |
| not mapped and not declined | does not run the command, exits with code 3 and prints `secret-run: NEED NAME REF` |
| declined | runs the command without the value, so the command uses its own way to get it |

On exit code 3, Claude asks the user. After a yes it runs `secret-run add NAME REF`, which adds the
line to `global.env` (commit and push that file), and runs the command again. After a no it runs
`secret-run decline NAME`. The declined names live in `~/.local/state/secret-run/declined.json`
(per computer, not in git). `secret-run declined` lists them, `secret-run forget NAME` removes one,
and `add` removes the name from the list too.

Example (octoquery):

```
secret-run --need OCTOQUERY_DB_USER=op://Employee/Octo\ Query/username \
           --need OCTOQUERY_DB_PASS=op://Employee/Octo\ Query/password -- octoquery.sh ...
```

## Speed

- 1Password: all references of a command resolve in one `op inject` call. A small agent keeps
  the values in memory for 10 minutes, behind a socket in `$XDG_RUNTIME_DIR` that only you can
  open, and stops after 10 idle minutes. The first use takes 1 to 4 seconds (the 1Password app
  approves it); later commands start in about 0.2 seconds. A reference that fails is retried after
  10 minutes, or after `secret-run lock`.
- Bitwarden: `rbw` keeps the vault unlocked in its own agent (8 hours here), so a lookup takes
  milliseconds.
- glab, gh and tea: read from their own login config, in milliseconds.
- 1Password and Bitwarden lookups run in parallel.
- The hook takes under 0.1 seconds and returns at once for a command without `$`.

## Limits

Masking replaces values that are printed exactly as stored. A command that encodes a value
(base64, hex), writes it to a file or sends it over the network gets past it. This stops
accidental leaks into the conversation, not an agent that tries to leak on purpose.

## Install

1. `sudo pacman -S rbw`, then:
   ```
   rbw config set email <your Bitwarden email>
   rbw config set base_url <your Bitwarden or Vaultwarden URL>
   rbw config set pinentry pinentry-gtk
   rbw config set lock_timeout 28800
   rbw login
   ```
   `rbw login` and `rbw unlock` ask for the master password in a pinentry popup.
2. 1Password: the `op` CLI with the 1Password app integration turned on.
3. `ln -s ~/.config/herdr-app/secrets/secret-run ~/.local/bin/secret-run`
4. In each Claude Code account's `settings.json`, under `hooks.PreToolUse`:
   ```json
   { "matcher": "Bash", "hooks": [{ "type": "command", "command": "/home/<you>/.config/herdr-app/secrets/secret-hook", "timeout": 10 }] }
   ```
