# Running my fork locally

Created: 2026-12-13
Modified: 2026-12-13

## One-time setup

```sh
# 1. Vite+ toolchain (provides `vp` and the pinned Node version)
curl -fsSL https://vite.plus | bash        # then open a new terminal

# 2. Upstream remote, so the fork can pull T3 Code updates
cd "~/Desktop/MIT/💻 Personal Coding Projects/t3code"
git remote add upstream https://github.com/pingdotgg/t3code.git

# 3. Install
vp i
```

`origin` is already my fork (`cole-ruehle/t3code`).

## Run it

```sh
vp run dev            # server + web
vp run dev:desktop    # Electron app instead
```

- Open the **pairing URL** printed by the dev runner. The bare `localhost` URL won't sign in a new browser.
- Read the actual ports from the `[dev-runner]` output.
- Dev state lives in `~/.t3/dev`, separate from my real install at `~/.t3/userdata`. Never point dev at `userdata`.
- Use the **Replay (dev)** provider to click around without spending model tokens.
- Phone: `vp run dev --share` exposes the server over Tailscale and prints a pairing URL.

## Day-to-day

```sh
git fetch upstream && git merge upstream/main     # sync weekly, before each phase branch
git switch -c feature/<slug>                      # one branch per slice (see slices/README.md)
vp test run <files>                               # focused tests
vp run check <paths>                              # format, lint, types (use this, not plain `vp check`)
vp run check:changed                              # before pushing
```

## For the Slack phase

- Make a free **test Slack workspace** so I don't experiment on work Slack.
- Create the app from the manifest that T3 Code will generate, then paste the `xapp` and `xoxp` tokens in Automations → Sources → Slack.
