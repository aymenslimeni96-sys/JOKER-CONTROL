# JOKER CONTROL

JOKER CONTROL is a self-hosted Discord security dashboard built with Express, Discord.js 14, React/Vite, and SQLite. Discord operations run on the server and use a strict allowlist; dashboard requests are authenticated with Discord OAuth, permission-checked, previewed, confirmed, executed, and written to the audit database.

## Requirements

- Node.js 22.13 or newer (uses the built-in `node:sqlite` module)
- A Discord application and bot
- HTTPS and a strong `SESSION_SECRET` for production deployments
- An optional OpenAI-compatible chat-completions provider for free-form AI intent parsing

## Discord application setup

1. Create a Discord application and add a bot user.
2. Under **Bot → Privileged Gateway Intents**, enable **Server Members Intent** and **Message Content Intent**. The app also requests Guilds, Guild Moderation, Guild Webhooks, and Guild Invites intents.
3. Add an OAuth2 redirect URI that exactly matches `DISCORD_REDIRECT_URI`.
4. Invite the bot to each server with the `bot` OAuth scope. Grant only the permissions the features you intend to use require:
   - View Channels, Read Message History, Send Messages
   - View Audit Log
   - Manage Channels, Manage Roles, Manage Messages
   - Kick Members, Ban Members, Moderate Members
   - The bot does not need Administrator or Manage Server. Webhook management is not required for monitoring.
5. Keep the bot above the roles and members it must manage. The application rejects moderation against server owners and administrator accounts and enforces both operator and bot role hierarchy.

The application requests `identify` and `guilds` OAuth scopes. A signed-in operator must have **Manage Server** or **Administrator** permission in a server. The bot must already be a member of that server.

## Configure and run locally

```sh
npm install
cp .env.example .env
```

Set `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and `SESSION_SECRET` in `.env`. For a local Vite development server, keep `APP_ORIGIN=http://localhost:5173` and set `DISCORD_REDIRECT_URI=http://localhost:3000/api/auth/callback`. Generate a secret with `openssl rand -hex 32`.

Run the API/bot and frontend in separate terminals:

```sh
npm run server
npm run dev
```

Open `http://localhost:5173`. For a production build, set `APP_ORIGIN` and `DISCORD_REDIRECT_URI` to the public HTTPS origin, then run:

```sh
npm run build
npm start
```

The Express server serves the built dashboard and API from the same origin. SQLite data is stored in `.data/joker-control.sqlite` by default; set `DATA_DIR` to a protected persistent directory for deployments. Back up this directory securely.

## Optional AI provider

Set `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL` to enable provider-backed English/Arabic intent parsing. `AI_BASE_URL` should be the provider's chat-completions endpoint. Provider output is accepted only when it validates against the application's Zod allowlist; the model cannot execute code or make Discord API calls. The built-in parser works without a provider for common commands (server statistics/security scan, channel lockdown, basic member moderation, announcements/DMs, and module toggles). Unsupported or incomplete requests are returned as clarification prompts, never treated as successful actions.

## Security modules and operational status

The dashboard includes Anti-Nuke, Anti-Raid, Anti-Spam, Anti-Bot, Anti-Scam, Anti-Phishing, Anti-Webhook, Anti-Alt, Anti-Mass-Ban, Anti-Mass-Kick, Channel Guard, Role Guard, Permission Guard, Anti-Invite, Anti-Mention, and Backup & Recovery. Modules are **off by default**. Enable and configure each module in Security Modules. Detection thresholds include event count/window, minimum account age, and mention limits. Alerts are stored in SQLite and can optionally be sent to a configured alert channel. Message modules can be set to alert, delete the triggering message, or apply a 10-minute timeout; other modules are alert-only to avoid unsafe automatic moderation.

“Operational” means the bot gateway is connected, the module is enabled, its events are registered, its required Gateway Intents are active, and the bot has permissions required by the selected mitigation. Gateway intents must also be enabled in the Discord Developer Portal. Detection heuristics are not a guarantee against abuse; review alerts and test thresholds before relying on them.

Backup snapshots store channel and role metadata in SQLite. Recovery only recreates missing channels and non-administrator roles; it does not overwrite existing configuration, restore deleted object IDs, or recreate permission overwrites. Create periodic external backups of the SQLite database as well.

## Tests and build

```sh
npm test
npm run build
```
