# Chat

Real-time messaging for [Frappe](https://frappeframework.com/) sites. The app adds rooms, direct messages, guest access from the website portal, and a desk sidebar experience backed by Socket.IO and REST APIs.

## What it does

- **Rooms** — Open, private, guest, and direct (1:1) rooms; members managed per room.
- **Messages** — Send text and attachments; typing indicators and realtime updates.
- **Guests** — Visitors on portal pages can start a conversation after filling a short profile form (see **Chat Settings** for operators).
- **Desk** — Staff use the chat panel from the desk UI with the same room list and messaging surface.
- **Settings** — **Chat Settings** controls operators, availability window, and related options. **Chat User Settings** stores per-user preferences (sounds, notifications).

Core DocTypes include **Chat Room**, **Chat Message**, **Chat Profile** (guest identity), **Chat Settings**, and **Chat User Settings**.

## Requirements

- A [bench](https://github.com/frappe/bench) site with **Frappe** installed (the framework supplies the Python environment; this app does not declare extra PyPI packages).
- **Socket.IO** enabled so realtime events work (standard bench configuration).
- Assets built for your Frappe major version (see below).

The codebase detects Frappe v13 vs newer asset paths and loads the bundled `chat.bundle.js` / `chat.bundle.css` when appropriate.

## Install

From your bench directory, using your copy of this repository:

```bash
# Replace URL with your Git remote if different
bench get-app https://github.com/martinawatsica10/chat.git
bench --site yoursite.com install-app chat
bench build --app chat
bench --site yoursite.com migrate
```

For a local path instead of a remote:

```bash
bench get-app /path/to/chat
bench --site yoursite.com install-app chat
bench build --app chat
bench --site yoursite.com migrate
```

## Configure

1. Open **Chat Settings** in Desk and assign **Chat operators** (users who handle guest conversations).
2. Set optional **start** and **end** times if chat should show as offline outside business hours.
3. Ensure **System Settings** allows guest uploads if guests should send attachments (the app can toggle this programmatically when needed).

## Use

- **Website**: Guests see the welcome flow, then the chat space for their room.
- **Desk**: Authenticated users open chat from the desk shell (message entry point) and manage rooms like any other desk tool.

## Tests

End-to-end UI tests live under `cypress/` and target a bench site with this app installed (`cypress.json` / `.github/workflows` remain for CI reference).

## License

MIT — see `license.txt`.
