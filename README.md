# Chat

Real-time messaging for Frappe sites. The app adds rooms, direct messages, guest access from the website portal, and a desk sidebar experience backed by Socket.IO and REST APIs.

## What it does

- **Rooms** — Open, private, guest, and direct (1:1) rooms; members managed per room.
- **Messages** — Send text and attachments; typing indicators and realtime updates.
- **Guests** — Visitors on portal pages can start a conversation after filling a short profile form (see **Chat Settings** for operators).
- **Desk** — Staff use the chat panel from the desk UI with the same room list and messaging surface.
- **Settings** — **Chat Settings** controls operators, availability window, and related options. **Chat User Settings** stores per-user preferences (sounds, notifications).
- **Unread counts** — Per-user read cursors (**Chat User Room Read**) drive numeric badges in the room list and the desk shortcut total; opening a thread marks messages read on the server.
- **Caller ID** — **Chat Profile → Phone / Caller ID** (guests) and **User → Mobile no. / Phone** (desk users) surface on the room list and chat header for direct and guest rooms.

Core DocTypes include **Chat Room**, **Chat Message**, **Chat Profile** (guest identity), **Chat User Room Read** (read cursor per user per room), **Chat Settings**, and **Chat User Settings**.

## Requirements

- A **bench** site with **Frappe** installed (the framework supplies the Python environment; this app does not declare extra PyPI packages).
- **Socket.IO** enabled so realtime events work (standard bench configuration).
- Assets built for your Frappe major version (see below).

The codebase detects Frappe v13 vs newer asset paths and loads the bundled `chat.bundle.js` / `chat.bundle.css` when appropriate.

## Install

From your bench directory:

```bash
bench get-app https://github.com/martinawatsica10/chat.git
bench --site yoursite.com install-app chat
bench build --app chat
bench --site yoursite.com migrate
```

From a local clone:

```bash
bench get-app /path/to/chat
bench --site yoursite.com install-app chat
bench build --app chat
bench --site yoursite.com migrate
```

## Releases

Version **2.0.0** is the current line (`chat/__init__.py` → `__version__`). Changelog-style notes and GitHub releases: **[github.com/martinawatsica10/chat/releases](https://github.com/martinawatsica10/chat/releases)** (for example **[v2.0.0](https://github.com/martinawatsica10/chat/releases/tag/v2.0.0)**).

## Configure

1. Open **Chat Settings** in Desk and assign **Chat operators** (users who handle guest conversations).
2. Set optional **start** and **end** times if chat should show as offline outside business hours.
3. Ensure **System Settings** allows guest uploads if guests should send attachments (the app can toggle this programmatically when needed).

## Use

- **Website**: Guests see the welcome flow, then the chat space for their room.
- **Desk**: Authenticated users open chat from the desk shell (message entry point) and manage rooms like any other desk tool.

## Tests

End-to-end UI tests live under `cypress/` for use against a bench site with this app installed.

## License

MIT — see `license.txt`.

## Troubleshooting

### `Module Frappe Chat not found` (migrate / uninstall)

Older databases still store the Desk module name **Frappe Chat** while this app now uses **Chat**. That breaks controller import when Frappe deletes DocTypes.

Run:

```bash
bench --site yoursite.com migrate
```

That applies the patch `rename_frappe_chat_module_to_chat`, which updates `tabDocType.module` and fixes `tabModule Def` using SQL (Frappe does not allow `rename_doc` on standard modules). Then retry **uninstall** or use the app normally.

### Uninstall stopped halfway

After a failed `bench uninstall-app chat`, run **`migrate`** as above, then:

```bash
bench --site yoursite.com uninstall-app chat
```

If `install-app` says *already installed* but the app is broken, fix the DB with **migrate** first; only as a last resort edit `sites/yoursite/site_config.json` (`installed_apps`) with the site stopped, then clean up orphaned rows via Desk support or SQL (advanced).

### Desk chat icon missing after a Frappe upgrade

The desk shortcut is injected by the bundled script `chat/public/js/chat.bundle.js`. It looks for Frappe’s top strip nodes (for example `.standard-items-sections`, `.sidebar-notification`, `.navbar-search-bar`) and inserts chat beside the notifications control. If the framework renames those classes or moves the markup, the icon can disappear until the selectors are updated.

1. Open **`chat/public/js/chat.bundle.js`** and adjust **`findDeskChatMountTarget()`** so it resolves the correct element on your Frappe version (compare with `frappe/public/js/frappe/ui/sidebar/sidebar.js` and `sidebar.html` in the framework).
2. Rebuild assets: **`bench build --app chat`**
3. Hard-refresh the browser. If the toolbar still fails to mount, the **floating chat bubble** stays available on desk as a fallback (`syncDeskBubbleVisibility`).

### Desk shows `Invalid namespace` / WebSocket errors on Socket.IO (chat messages only after refresh)

The realtime server validates the Socket.IO path (`/{site name}`) against the browser host. If you open Desk by **IP** (for example `http://192.168.137.117:8001`) while the site folder is **`gi.frap`**, older Frappe builds compared the namespace to the IP and rejected the connection. That is fixed in this bench’s **`apps/frappe/realtime/middlewares/authenticate.js`** by allowing **`common_site_config.json` → `default_site`** to match the client namespace and by sending **`X-Frappe-Site-Name`** on socket auth API calls.

After updating that file, **restart the Node realtime process** (for example `bench restart` or your process supervisor for `socketio`).

The Chat app also **polls for new messages every few seconds** while the socket is disconnected, so conversations still update without a full page reload (slightly delayed vs realtime).

### Browser console noise (fonts, source maps, `/undefined`, preload)

| Symptom | Cause | What we changed / what to do |
|--------|--------|------------------------------|
| **FontAwesome “glyf: Glyph bbox was incorrect”** (Firefox) | Font Awesome 4.7’s **woff2** has glyphs that strict validators adjust. Harmless but noisy. | In **Frappe**, `@font-face` now lists **woff before woff2** so most browsers use woff first. Rebuild not required for static CSS; hard-refresh. If you use a downloaded Frappe asset bundle, run **`bench build`** or sync `frappe/public/css/fonts/fontawesome/`. |
| **`*.css.map` source map 404** | Bundles referenced external maps that were not always present under `sites/assets`. | **Frappe** esbuild now emits **inline** source maps for one-shot builds and **linked** maps only in **`yarn run watch`**. Run **`bench build`** (or `bench build --app frappe`) to regenerate. |
| **GET `/undefined` 404** | `encodeURIComponent(undefined)` becomes the string `"undefined"`; links like notification rows with missing `document_name` became `/desk/.../undefined`. | **Frappe** `get_form_link` now returns **`#`** when doctype or name is missing. **Chat** `desk_notifications_feed.js` avoids calling it without a docname; **Chat** `chat_space.js` skips missing `file_url` and sanitizes message content. |
| **Autoplay blocked / `play()` rejected** | Browsers block notification sounds until there is a user gesture. | Expected; chat still works. The app wraps sounds so failures are non-fatal. Users can interact once (e.g. open chat) to unlock audio on some browsers. |
| **`aria-hidden` on a focused modal** | Desk modals vs. overlapping widgets (focus order). | Accessibility warning from the browser; not a data/security issue. Prefer fixing focus management in the modal path if it becomes noisy. |

If you maintain a **fork** of Frappe without these patches, apply the same ideas in your fork or ignore the corresponding console lines.

