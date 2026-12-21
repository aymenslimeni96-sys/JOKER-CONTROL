import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { Client, GatewayIntentBits, PermissionFlagsBits } from "discord.js";
import { loadConfig } from "./config.js";
import { openDatabase, createStore } from "./db.js";
import { SECURITY_MODULES, createSecurityMonitor } from "./modules.js";
import { createActionService, actionSchema, DEFAULT_GUILD_SETTINGS } from "./actions.js";
import { createAssistant } from "./assistant.js";
import { attachCommunityHandlers } from "./community.js";
import { createFileCenter } from "./file-center.js";
import { deliverDueMessages } from "./scheduler.js";

const config = loadConfig();
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dataDir = resolve(root, config.DATA_DIR);
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const store = createStore(openDatabase(dataDir));
const fileCenter = createFileCenter({ store, dataDir, maxFileBytes: config.MAX_UPLOAD_BYTES });
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildWebhooks,
    GatewayIntentBits.GuildInvites
  ]
});

const monitor = createSecurityMonitor({ client, store });
const actions = createActionService({ client, store, monitor, fileCenter });
const assistant = createAssistant(config);
const app = express();
const pendingConfirmations = new Map();
const actionBuckets = new Map();
const SESSION_COOKIE = "joker_sid";
const STATE_COOKIE = "joker_oauth_state";
const ADMINISTRATOR = 8n;
const MANAGE_GUILD = 32n;
const isProduction = process.env.NODE_ENV === "production";

app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
app.use(express.json({ limit: "32kb", strict: true }));
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
    const origin = req.get("origin");
    if (!origin || origin !== config.APP_ORIGIN) return res.status(403).json({ error: "Request origin was not allowed." });
  }
  next();
});

function hmac(value) {
  return createHmac("sha256", config.SESSION_SECRET).update(value).digest("hex");
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(a ?? "");
  const right = Buffer.from(b ?? "");
  return left.length === right.length && timingSafeEqual(left, right);
}

function cookieMap(req) {
  return Object.fromEntries((req.headers.cookie ?? "").split(";").map((part) => {
    const separator = part.indexOf("=");
    return separator < 0 ? ["", ""] : [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
  }).filter(([key]) => key));
}

function setCookie(res, name, value, options = {}) {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax",
    ...(isProduction ? ["Secure"] : []),
    ...(options.maxAge ? [`Max-Age=${options.maxAge}`] : [])
  ];
  if (options.path) attributes[1] = `Path=${options.path}`;
  res.append("Set-Cookie", attributes.join("; "));
}

function clearCookie(res, name, path = "/") {
  res.append("Set-Cookie", `${name}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0${isProduction ? "; Secure" : ""}`);
}

function signedSessionId(req) {
  const raw = cookieMap(req)[SESSION_COOKIE] ?? "";
  const separator = raw.lastIndexOf(".");
  if (separator <= 0) return null;
  const id = raw.slice(0, separator);
  return constantTimeEqual(raw.slice(separator + 1), hmac(id)) ? id : null;
}

async function exchangeToken(body) {
  const response = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.DISCORD_CLIENT_ID, client_secret: config.DISCORD_CLIENT_SECRET, ...body }),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error("Discord OAuth exchange failed.");
  return response.json();
}

async function refreshSession(session) {
  if (session.expires_at > Date.now() + 60_000) return session;
  if (!session.refresh_token) throw new Error("Discord sign-in expired. Please sign in again.");
  const token = await exchangeToken({ grant_type: "refresh_token", refresh_token: session.refresh_token });
  store.updateSessionTokens(session.id, token.access_token, token.refresh_token ?? session.refresh_token, Date.now() + token.expires_in * 1000);
  return store.getSession(session.id);
}

async function getSession(req) {
  const id = signedSessionId(req);
  if (!id) return null;
  const session = store.getSession(id);
  if (!session) return null;
  if (session.session_expires_at <= Date.now()) {
    store.deleteSession(id);
    return null;
  }
  return refreshSession(session);
}

async function getUserGuilds(session) {
  const response = await fetch("https://discord.com/api/v10/users/@me/guilds?limit=200", {
    headers: { Authorization: `Bearer ${session.access_token}` },
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("Could not verify the signed-in user's Discord server permissions.");
  return response.json();
}

async function requireGuild(session, guildId) {
  if (!/^\d{17,20}$/.test(guildId ?? "")) throw new Error("Select a valid Discord server.");
  const accessList = await getUserGuilds(session);
  const access = accessList.find((item) => item.id === guildId);
  if (!access || (!access.owner && (BigInt(access.permissions) & (ADMINISTRATOR | MANAGE_GUILD)) === 0n)) {
    throw new Error("You need Manage Server or Administrator permission in this server.");
  }
  const guild = client.guilds.cache.get(guildId) ?? await optionalDiscordResource(client.guilds.fetch(guildId));
  if (!guild) throw new Error("INFINOX has not joined this server.");
  await guild.members.fetchMe();
  return { guild, access };
}

function requireAuth(req, res, next) {
  getSession(req).then((session) => {
    if (!session) return res.status(401).json({ error: "Please sign in with Discord." });
    req.session = session;
    next();
  }).catch((error) => res.status(401).json({ error: error.message }));
}

function requireCsrf(req, res, next) {
  if (!constantTimeEqual(req.get("x-csrf-token"), req.session.csrf_token)) {
    return res.status(403).json({ error: "The security token expired. Refresh the page and try again." });
  }
  next();
}

function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip}:${req.session?.id ?? "anonymous"}:${req.path}`;
    const bucket = (actionBuckets.get(key) ?? []).filter((entry) => now - entry < windowMs);
    if (bucket.length >= limit) return res.status(429).json({ error: "Rate limit reached. Try again shortly." });
    bucket.push(now);
    actionBuckets.set(key, bucket);
    if (actionBuckets.size > 10_000) {
      for (const [bucketKey, entries] of actionBuckets) {
        const fresh = entries.filter((entry) => now - entry < windowMs);
        if (fresh.length) actionBuckets.set(bucketKey, fresh);
        else actionBuckets.delete(bucketKey);
      }
      while (actionBuckets.size > 10_000) actionBuckets.delete(actionBuckets.keys().next().value);
    }
    next();
  };
}

app.use("/api", rateLimit(120, 60_000));

async function optionalDiscordResource(promise) {
  try {
    return await promise;
  } catch (error) {
    if (error.status === 404 || [10003, 10007, 10011].includes(error.code)) return null;
    throw error;
  }
}

async function guildForRequest(req) {
  const { guild } = await requireGuild(req.session, req.body.guildId ?? req.query.guildId);
  return guild;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

app.get("/api/health", (_req, res) => res.json({
  ok: true, gatewayReady: client.isReady(),
  bot: client.user ? { id: client.user.id, username: client.user.username } : null,
  modulesConfigured: SECURITY_MODULES.length
}));

app.get("/api/auth/login", rateLimit(10, 60_000), (_req, res) => {
  const state = randomBytes(24).toString("hex");
  setCookie(res, STATE_COOKIE, state, { maxAge: 600, path: "/api/auth" });
  const query = new URLSearchParams({
    client_id: config.DISCORD_CLIENT_ID,
    response_type: "code",
    redirect_uri: config.DISCORD_REDIRECT_URI,
    scope: "identify guilds",
    state: state
  });
  res.redirect(`https://discord.com/oauth2/authorize?${query}`);
});

app.get("/api/auth/callback", rateLimit(20, 60_000), async (req, res) => {
  const stateCookie = cookieMap(req)[STATE_COOKIE];
  clearCookie(res, STATE_COOKIE, "/api/auth");
  try {
    if (!req.query.code || !stateCookie || !constantTimeEqual(req.query.state, stateCookie)) {
      return res.redirect(`${config.APP_ORIGIN}/?auth=failed`);
    }
    const token = await exchangeToken({
      grant_type: "authorization_code", code: String(req.query.code), redirect_uri: config.DISCORD_REDIRECT_URI
    });
    const profileResponse = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10_000)
    });
    if (!profileResponse.ok) throw new Error("Discord profile verification failed.");
    const profile = await profileResponse.json();
    const id = randomBytes(32).toString("hex");
    const csrfToken = randomBytes(32).toString("hex");
    store.saveSession({
      id, userId: profile.id, username: profile.global_name || profile.username,
      accessToken: token.access_token, refreshToken: token.refresh_token,
      expiresAt: Date.now() + token.expires_in * 1000,
      sessionExpiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      csrfToken
    });
    setCookie(res, SESSION_COOKIE, `${id}.${hmac(id)}`, { maxAge: 7 * 24 * 60 * 60 });
    return res.redirect(config.APP_ORIGIN);
  } catch (error) {
    console.error("OAuth callback failed:", error.message);
    return res.redirect(`${config.APP_ORIGIN}/?auth=failed`);
  }
});

app.get("/api/auth/me", requireAuth, (req, res) => res.json({
  user: { id: req.session.user_id, username: req.session.username },
  csrfToken: req.session.csrf_token
}));

app.post("/api/auth/logout", requireAuth, requireCsrf, (req, res) => {
  store.deleteSession(req.session.id);
  clearCookie(res, SESSION_COOKIE);
  res.json({ ok: true });
});

app.get("/api/guilds", requireAuth, rateLimit(30, 60_000), async (req, res) => {
  if (!client.isReady()) return res.status(503).json({ error: "The Discord bot is still connecting. Refresh the dashboard in a few seconds." });
  const externalGuilds = await getUserGuilds(req.session);
  const allowed = externalGuilds.filter((item) => {
    const permissions = BigInt(item.permissions);
    return item.owner || (permissions & (ADMINISTRATOR | MANAGE_GUILD)) !== 0n;
  });
  const joined = await Promise.all(allowed.map(async (item) => {
    const guild = client.guilds.cache.has(item.id);
    return { ...item, botPresent: Boolean(guild) };
  }));
  res.json(joined.map(({ id, name, icon, botPresent }) => ({ id, name, icon, botPresent })));
});

app.get("/api/guild/:guildId/overview", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const moduleStatuses = monitor.getAllStatus(guild);
  res.json({
    guild: {
      id: guild.id, name: guild.name, icon: guild.iconURL({ size: 96 }), memberCount: guild.memberCount,
      ownerId: guild.ownerId, createdAt: guild.createdAt.toISOString()
    },
    bot: { connected: client.isReady(), username: client.user?.username ?? null, id: client.user?.id ?? null },
    stats: { members: guild.memberCount, channels: guild.channels.cache.size, roles: guild.roles.cache.size },
    modules: moduleStatuses,
    events: store.listEvents(guild.id, 30),
    actions: store.listActions(guild.id, 30),
    backups: store.listBackups(guild.id)
  });
});

app.get("/api/guild/:guildId/members", requireAuth, rateLimit(40, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const query = String(req.query.q ?? "").trim();
  if (query.length < 2) return res.json([]);
  const found = await guild.members.fetch({ query, limit: 20 });
  res.json([...found.values()].map((member) => ({
    id: member.id, username: member.user.username, displayName: member.displayName, bot: member.user.bot,
    administrator: member.permissions.has(PermissionFlagsBits.Administrator),
    accountCreatedAt: member.user.createdAt.toISOString(),
    joinedAt: member.joinedAt?.toISOString() ?? null,
    timeoutUntil: member.communicationDisabledUntil?.toISOString() ?? null,
    roles: member.roles.cache.filter((role) => role.id !== guild.id).map((role) => ({ id: role.id, name: role.name }))
  })));
});

app.get("/api/guild/:guildId/resources", requireAuth, async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  res.json({
    channels: [...guild.channels.cache.values()].map((item) => ({
      id: item.id, name: item.name, type: item.type, parentId: item.parentId
    })),
    roles: [...guild.roles.cache.values()].map((item) => ({
      id: item.id, name: item.name, position: item.position, color: item.hexColor,
      administrator: item.permissions.has(PermissionFlagsBits.Administrator),
      managed: item.managed, permissions: item.permissions.toArray()
    }))
  });
});

app.get("/api/guild/:guildId/settings/:setting", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  if (!Object.hasOwn(DEFAULT_GUILD_SETTINGS, req.params.setting)) return res.status(404).json({ error: "Unknown server setting." });
  res.json({
    setting: req.params.setting,
    value: store.getGuildSetting(guild.id, req.params.setting) ?? DEFAULT_GUILD_SETTINGS[req.params.setting]
  });
});

app.get("/api/guild/:guildId/files", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const files = fileCenter.list(guild.id);
  res.json({
    files,
    stats: {
      count: files.length,
      bytes: files.reduce((total, file) => total + file.size_bytes, 0),
      downloads: files.reduce((total, file) => total + file.download_count, 0)
    }
  });
});

app.post("/api/guild/:guildId/files", requireAuth, requireCsrf, rateLimit(5, 60_000),
  express.raw({ type: "application/vnd.android.package-archive", limit: config.MAX_UPLOAD_BYTES }), async (req, res) => {
    const { guild } = await requireGuild(req.session, req.params.guildId);
    if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: "Upload an APK using application/vnd.android.package-archive." });
    let filename;
    try {
      filename = decodeURIComponent(String(req.get("x-file-name") ?? "").slice(0, 512));
    } catch {
      return res.status(400).json({ error: "The uploaded filename was malformed." });
    }
    const uploaded = await fileCenter.upload({ guildId: guild.id, actorId: req.session.user_id, filename, content: req.body });
    store.logAction({
      guildId: guild.id, actorId: req.session.user_id, action: "file_upload",
      target: uploaded.filename, outcome: "success",
      detail: { fileId: uploaded.id, sizeBytes: uploaded.sizeBytes }
    });
    res.status(201).json(uploaded);
  });

app.post("/api/guild/:guildId/files/:fileId/link", requireAuth, requireCsrf, rateLimit(20, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const link = await fileCenter.createLink({
    guildId: guild.id, fileId: req.params.fileId, sessionId: req.session.id
  });
  store.logAction({
    guildId: guild.id, actorId: req.session.user_id, action: "file_download_link",
    target: req.params.fileId, outcome: "success", detail: { expiresAt: link.expiresAt }
  });
  res.json({ url: `/api/files/download/${link.token}`, expiresAt: link.expiresAt });
});

app.get("/api/files/download/:token", requireAuth, rateLimit(30, 60_000), async (req, res) => {
  const file = fileCenter.resolveDownload(req.params.token, req.session.id);
  if (!file) return res.status(404).json({ error: "Download link is invalid, expired, or belongs to another session." });
  await requireGuild(req.session, file.guildId);
  res.download(file.path, file.filename, (error) => {
    if (error) {
      console.error("APK download failed:", error.message);
      if (!res.headersSent) res.status(404).json({ error: "The requested file is unavailable." });
      return;
    }
    fileCenter.recordDownload(file.fileId);
  });
});

app.get("/api/guild/:guildId/scheduled", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  res.json(store.listScheduledMessages(guild.id));
});

app.get("/api/guild/:guildId/custom-commands", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  res.json(store.listCustomCommands(guild.id));
});

app.post("/api/assistant/interpret", requireAuth, requireCsrf, rateLimit(20, 60_000), async (req, res) => {
  await guildForRequest(req);
  const result = await assistant.interpret(req.body.text, req.body.history);
  if (result.status === "ready") {
    const parsedAction = actionSchema.safeParse(result.action);
    if (!parsedAction.success) return res.status(422).json({ status: "clarify", question: "Please clarify the requested action and exact target." });
    return res.json({ ...result, action: parsedAction.data });
  }
  res.json(result);
});

app.post("/api/actions/preview", requireAuth, requireCsrf, rateLimit(20, 60_000), async (req, res) => {
  const guild = await guildForRequest(req);
  let preview;
  try {
    preview = await actions.preview(guild, req.session.user_id, req.body.action);
  } catch (error) {
    store.logAction({
      guildId: guild.id, actorId: req.session.user_id, action: String(req.body.action?.type ?? "unknown"),
      target: "Action preview", outcome: "failed", detail: { error: error.message.slice(0, 300) }
    });
    throw error;
  }
  for (const [key, value] of pendingConfirmations) {
    if (value.expiresAt < Date.now()) pendingConfirmations.delete(key);
  }
  const confirmationId = randomBytes(24).toString("hex");
  pendingConfirmations.set(`${req.session.id}:${confirmationId}`, {
    guildId: guild.id, action: stableStringify(preview.action), summary: preview.summary,
    expiresAt: Date.now() + 180_000
  });
  res.json({ ...preview, confirmationId });
});

app.post("/api/actions/execute", requireAuth, requireCsrf, rateLimit(10, 60_000), async (req, res) => {
  const guild = await guildForRequest(req);
  const confirmationKey = `${req.session.id}:${req.body.confirmationId}`;
  const confirmation = pendingConfirmations.get(confirmationKey);
  pendingConfirmations.delete(confirmationKey);
  if (!confirmation || confirmation.expiresAt < Date.now() || confirmation.guildId !== guild.id ||
      confirmation.action !== stableStringify(req.body.action)) {
    return res.status(403).json({ error: "Confirmation is missing, expired, or does not match the reviewed action. Preview it again." });
  }
  try {
    const refreshedPreview = await actions.preview(guild, req.session.user_id, req.body.action);
    if (refreshedPreview.summary !== confirmation.summary) {
      store.logAction({
        guildId: guild.id, actorId: req.session.user_id, action: String(req.body.action?.type ?? "unknown"),
        target: refreshedPreview.summary, outcome: "failed",
        detail: { error: "Server state changed after the reviewed preview." }
      });
      return res.status(409).json({ error: "Server state changed after your review. Preview the updated action before confirming." });
    }
    const result = await actions.execute(guild, req.session.user_id, req.body.action);
    res.json(result);
  } catch (error) {
    store.logAction({
      guildId: guild.id, actorId: req.session.user_id, action: String(req.body.action?.type ?? "unknown"),
      target: "Action execution", outcome: "failed", detail: { error: error.message.slice(0, 300) }
    });
    throw error;
  }
});

app.get("/api/guild/:guildId/operations/:operationId", requireAuth, rateLimit(120, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const operation = actions.getOperation(req.params.operationId, guild.id, req.session.user_id);
  if (!operation) return res.status(404).json({ error: "Operation not found or no longer available." });
  res.json(operation);
});

app.get("/api/guild/:guildId/activity", requireAuth, rateLimit(60, 60_000), async (req, res) => {
  const { guild } = await requireGuild(req.session, req.params.guildId);
  const limit = Number(req.query.limit ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ error: "Activity page size must be from 1 to 100." });
  const cursor = (value) => {
    if (value === undefined) return Number.MAX_SAFE_INTEGER;
    if (!/^\d+$/.test(String(value))) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  };
  const eventBefore = cursor(req.query.eventBefore);
  const actionBefore = cursor(req.query.actionBefore);
  if (eventBefore === null || actionBefore === null) return res.status(400).json({ error: "Invalid activity cursor." });
  const events = store.listEvents(guild.id, limit, eventBefore);
  const actions = store.listActions(guild.id, limit, actionBefore);
  res.json({
    events, actions,
    hasMoreEvents: events.length === limit,
    hasMoreActions: actions.length === limit
  });
});

app.use("/assets", express.static(resolve(root, "dist/assets"), { fallthrough: true, maxAge: "1h" }));
app.get("/{*splat}", (req, res, next) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API route not found." });
  res.sendFile(resolve(root, "dist/index.html"), (error) => error && next(error));
});

app.use((error, _req, res, _next) => {
  console.error("Request failed:", error.message);
  if (res.headersSent) return;
  res.status(error.status ?? 400).json({ error: error.message || "Request failed." });
});

client.once("ready", () => console.log(`INFINOX connected as ${client.user.tag}`));
client.on("error", (error) => console.error("Discord client error:", error.message));
attachCommunityHandlers(client, store);
await client.login(config.DISCORD_BOT_TOKEN);
app.listen(config.PORT, () => console.log(`INFINOX server listening on :${config.PORT}`));
const schedulerTimer = setInterval(() => {
  deliverDueMessages({ client, store }).catch((error) => console.error("Scheduled message worker failed:", error.message));
}, 15_000);
schedulerTimer.unref();
deliverDueMessages({ client, store }).catch((error) => console.error("Scheduled message worker failed:", error.message));
