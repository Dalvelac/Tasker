# Tasker CLI

Use Node.js 22.19 or newer. The executable has no package dependencies. From the repository root, copy it onto your PATH or run `node bin/tasker.mjs help`.

```sh
install -Dm755 bin/tasker.mjs "$HOME/.local/bin/tasker"
tasker add "Review chapter" --priority high
tasker inbox --json
tasker schedule 12 2027-01-08 09:00 09:45
tasker today
tasker list --all --limit 50 --offset 50
tasker search "chapter"
tasker focus 12 --minutes 25
tasker done 12 --revision 1
```

Local commands use `http://127.0.0.1:8788`. Set `TASKER_URL` to the base URL of your deployment, without `/api`. Dates use the machine's time zone. Listings default to 100 active planner summaries and permit up to 500 per call. Add `--all` for inactive records. Task changes read the latest revision and use If-Match. Pass the revision from a previous listing to reject changes since that listing. Supply a unique `--key` when adding from an automated job, reusing it only for identical retries. A connection error after a write may mean the server already committed. Check before repeating a command.

For scripts, `--json` emits one JSON value on stdout and machine-readable errors on stderr. Failures exit nonzero. The terminal focus timer reads the task, runs locally and emits the result on completion or Ctrl+C (exit 130). Browser focus history stays in the browser.

## Authentication

The backend relies on the host's authentication layer. HTTPS is required for credentials and for non-loopback hosts. Redirects are rejected. Keep secrets out of command arguments, configuration exports and shell history.

- For [Cloudflare Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/), configure a Service Auth policy for the appropriate Tasker origin. Supply `TASKER_CF_CLIENT_ID` and `TASKER_CF_CLIENT_SECRET` from your secret manager.
- With a reverse proxy that validates bearer tokens, set `TASKER_TOKEN_FILE` to a private file containing the token. On Unix use mode 600. Tasker itself does not validate arbitrary bearer tokens.

## Shell completion

Use `source <(tasker completion bash)` in Bash. In Zsh run `compinit` before `source <(tasker completion zsh)`. In Fish use `tasker completion fish | source`.
