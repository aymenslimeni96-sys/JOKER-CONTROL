import { AuditLogEvent, Events, PermissionFlagsBits } from "discord.js";
import { z } from "zod";

const thresholdSchema = z.object({
  count: z.number().int().min(1).max(100).default(5),
  windowSeconds: z.number().int().min(1).max(3600).default(10),
  minAccountAgeDays: z.number().int().min(0).max(3650).default(7),
  maxMentions: z.number().int().min(1).max(100).default(5),
  alertChannelId: z.string().regex(/^\d{17,20}$/).or(z.literal("")).default("")
}).strict();

export const SECURITY_MODULES = [
  { id: "anti_nuke", name: "Anti-Nuke", description: "Detects bursts of destructive moderation and server-structure changes.", events: [Events.GuildAuditLogEntryCreate], intents: ["GuildModeration"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "anti_raid", name: "Anti-Raid", description: "Detects unusual member-join bursts.", events: [Events.GuildMemberAdd], intents: ["GuildMembers"], permissions: [] },
  { id: "anti_spam", name: "Anti-Spam", description: "Detects repeated messages and high-frequency posting.", events: [Events.MessageCreate], intents: ["GuildMessages", "MessageContent"], permissions: [] },
  { id: "anti_bot", name: "Anti-Bot", description: "Flags newly added bot accounts for administrator review.", events: [Events.GuildMemberAdd], intents: ["GuildMembers"], permissions: [] },
  { id: "anti_scam", name: "Anti-Scam", description: "Flags suspicious messages and scam-oriented links.", events: [Events.MessageCreate], intents: ["GuildMessages", "MessageContent"], permissions: [] },
  { id: "anti_phishing", name: "Anti-Phishing", description: "Flags credential-theft language and deceptive links.", events: [Events.MessageCreate], intents: ["GuildMessages", "MessageContent"], permissions: [] },
  { id: "anti_webhook", name: "Anti-Webhook", description: "Monitors webhook create, update, and delete audit events.", events: [Events.GuildAuditLogEntryCreate], intents: ["GuildModeration", "GuildWebhooks"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "anti_alt", name: "Anti-Alt", description: "Flags new accounts joining below the configured age threshold.", events: [Events.GuildMemberAdd], intents: ["GuildMembers"], permissions: [] },
  { id: "anti_mass_ban", name: "Anti-Mass-Ban", description: "Detects bursts of member bans in the audit log.", events: [Events.GuildAuditLogEntryCreate], intents: ["GuildModeration"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "anti_mass_kick", name: "Anti-Mass-Kick", description: "Detects bursts of member removals in the audit log.", events: [Events.GuildAuditLogEntryCreate], intents: ["GuildModeration"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "channel_guard", name: "Channel Guard", description: "Audits channel creation, deletion, and configuration changes.", events: [Events.ChannelCreate, Events.ChannelDelete, Events.ChannelUpdate], intents: ["Guilds"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "role_guard", name: "Role Guard", description: "Audits role creation, deletion, and configuration changes.", events: [Events.GuildRoleCreate, Events.GuildRoleDelete, Events.GuildRoleUpdate], intents: ["Guilds"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "permission_guard", name: "Permission Guard", description: "Flags risky channel or role permission changes.", events: [Events.ChannelUpdate, Events.GuildRoleUpdate], intents: ["Guilds"], permissions: [PermissionFlagsBits.ViewAuditLog] },
  { id: "anti_invite", name: "Anti-Invite", description: "Detects Discord invites in messages and invite-creation events.", events: [Events.MessageCreate, Events.InviteCreate], intents: ["GuildMessages", "MessageContent", "GuildInvites"], permissions: [] },
  { id: "anti_mention", name: "Anti-Mention", description: "Detects excessive user or role mentions.", events: [Events.MessageCreate], intents: ["GuildMessages", "MessageContent"], permissions: [] },
  { id: "backup_recovery", name: "Backup & Recovery", description: "Stores restorable snapshots of channels and roles.", events: [Events.GuildCreate, Events.ChannelCreate, Events.ChannelUpdate, Events.ChannelDelete, Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete], intents: ["Guilds"], permissions: [] }
];

export const moduleById = new Map(SECURITY_MODULES.map((module) => [module.id, module]));
const permissionLabels = new Map([
  [PermissionFlagsBits.ViewAuditLog, "View Audit Log"],
  [PermissionFlagsBits.ManageMessages, "Manage Messages"],
  [PermissionFlagsBits.ModerateMembers, "Moderate Members"],
  [PermissionFlagsBits.KickMembers, "Kick Members"],
  [PermissionFlagsBits.BanMembers, "Ban Members"],
  [PermissionFlagsBits.ManageChannels, "Manage Channels"],
  [PermissionFlagsBits.ManageRoles, "Manage Roles"],
  [PermissionFlagsBits.ManageGuild, "Manage Server"],
  [PermissionFlagsBits.ViewChannel, "View Channels"],
  [PermissionFlagsBits.SendMessages, "Send Messages"]
]);

export function defaultThresholdCount(moduleId) {
  return ["anti_raid", "anti_spam", "anti_nuke", "anti_mass_ban", "anti_mass_kick"].includes(moduleId) ? 5 : 1;
}

export function validateModuleSettings(input, moduleId) {
  const normalized = { ...input, threshold: { count: defaultThresholdCount(moduleId), ...input.threshold } };
  const parsed = z.object({
    enabled: z.boolean(),
    threshold: thresholdSchema,
    action: z.enum(["alert", "delete_message", "timeout"])
  }).strict().safeParse(normalized);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
  }
  return parsed;
}

function moduleOptions(row, moduleId = row?.module_id) {
  const defaultCount = defaultThresholdCount(moduleId);
  return {
    enabled: Boolean(row?.enabled),
    threshold: thresholdSchema.parse({ count: defaultCount, ...(row ? JSON.parse(row.threshold_json) : {}) }),
    action: row?.action ?? "alert"
  };
}

function createWindowCounter() {
  const buckets = new Map();
  let calls = 0;
  return (key, windowMs, now = Date.now()) => {
    calls += 1;
    const bucket = buckets.get(key) ?? { times: [], windowMs };
    const list = bucket.times.filter((time) => now - time <= windowMs);
    list.push(now);
    bucket.times = list;
    bucket.windowMs = windowMs;
    buckets.delete(key);
    buckets.set(key, bucket);
    if (calls % 1000 === 0 || buckets.size > 10_000) {
      for (const [bucketKey, entry] of buckets) {
        if (entry.times.every((time) => now - time > entry.windowMs)) buckets.delete(bucketKey);
      }
      while (buckets.size > 10_000) buckets.delete(buckets.keys().next().value);
    }
    return list.length;
  };
}

function reachedThreshold(count, threshold) {
  return threshold === 1 ? count >= 1 : count === threshold;
}

const scamPattern = /\b(free nitro|claim your reward|verify your account|steam gift|crypto giveaway|wallet connect)\b|نيترو مجاني|هدية مجانية|اربح الآن|اربح الان|مبروك لقد ربحت/i;
const phishingPattern = /\b(password|seed phrase|recovery phrase|login|verify|2fa|wallet)\b|كلمة المرور|تحقق من حسابك|عبارة الاسترداد|محفظتك/i;
const discordInvitePattern = /(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)[\w-]+/i;
const urlPattern = /https?:\/\/[^\s<]+/gi;

export function createSecurityMonitor({ client, store }) {
  const count = createWindowCounter();
  const registered = new Set();
  const handlers = new Map();
  const readyAt = Date.now();

  async function notify(guild, module, options, summary, detail, severity = "warning") {
    store.logEvent({ guildId: guild.id, moduleId: module.id, severity, summary, detail });
    const channelId = options.threshold.alertChannelId || store.getGuildSetting?.(guild.id, "notifications")?.alertChannelId;
    if (!channelId) return;
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isTextBased() || !channel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages)) return;
    await channel.send({ content: `**${module.name} alert** — ${summary}` }).catch((error) => {
      console.error(`Alert delivery failed for ${module.id}:`, error.message);
    });
  }

  async function mitigate(message, options) {
    if (options.action === "delete_message" && message.deletable) {
      await message.delete().catch((error) => {
        store.logEvent({ guildId: message.guild.id, moduleId: "mitigation", severity: "error", summary: "Message deletion mitigation failed", detail: { messageId: message.id, error: error.message } });
      });
    } else if (options.action === "timeout" && message.member?.moderatable) {
      await message.member.timeout(10 * 60 * 1000, "INFINOX automated security threshold").catch((error) => {
        store.logEvent({ guildId: message.guild.id, moduleId: "mitigation", severity: "error", summary: "Timeout mitigation failed", detail: { userId: message.author.id, error: error.message } });
      });
    }
  }

  async function detect(guild, moduleId, summary, detail, message = null, severity = "warning") {
    const module = moduleById.get(moduleId);
    if (!module || !guild) return;
    const options = moduleOptions(store.getSetting(guild.id, moduleId), moduleId);
    if (!options.enabled) return;
    await notify(guild, module, options, summary, detail, severity);
    if (message) await mitigate(message, options);
  }

  const onMessage = async (message) => {
    if (!message.guild || message.author.bot) return;
    const { guild, author, content } = message;
    const perUser = `${guild.id}:${author.id}`;
    const sample = content.slice(0, 120);
    const spamSettings = moduleOptions(store.getSetting(guild.id, "anti_spam"), "anti_spam");
    const recent = spamSettings.enabled ? count(`spam:${perUser}`, spamSettings.threshold.windowSeconds * 1000) : 0;
    const repeated = spamSettings.enabled ? count(`repeat:${perUser}:${content.slice(0, 80)}`, spamSettings.threshold.windowSeconds * 1000) : 0;
    if (spamSettings.enabled && (reachedThreshold(recent, spamSettings.threshold.count) || reachedThreshold(repeated, spamSettings.threshold.count))) {
      await detect(guild, "anti_spam", `Repeated or rapid messages from ${author.tag}`, { userId: author.id, excerpt: sample }, message);
    }
    const scamSettings = moduleOptions(store.getSetting(guild.id, "anti_scam"), "anti_scam");
    if (scamSettings.enabled && scamPattern.test(content) && reachedThreshold(count(`scam:${perUser}`, scamSettings.threshold.windowSeconds * 1000), scamSettings.threshold.count)) {
      await detect(guild, "anti_scam", `Scam-like message from ${author.tag}`, { userId: author.id, excerpt: sample }, message);
    }
    const phishingSettings = moduleOptions(store.getSetting(guild.id, "anti_phishing"), "anti_phishing");
    if (phishingSettings.enabled && phishingPattern.test(content) && urlPattern.test(content)) {
      urlPattern.lastIndex = 0;
      if (reachedThreshold(count(`phishing:${perUser}`, phishingSettings.threshold.windowSeconds * 1000), phishingSettings.threshold.count)) {
        await detect(guild, "anti_phishing", `Credential-themed link from ${author.tag}`, { userId: author.id, excerpt: sample }, message);
      }
    }
    urlPattern.lastIndex = 0;
    const inviteSettings = moduleOptions(store.getSetting(guild.id, "anti_invite"), "anti_invite");
    if (inviteSettings.enabled && discordInvitePattern.test(content) && reachedThreshold(count(`invite:${perUser}`, inviteSettings.threshold.windowSeconds * 1000), inviteSettings.threshold.count)) {
      await detect(guild, "anti_invite", `Discord invite posted by ${author.tag}`, { userId: author.id, excerpt: sample }, message);
    }
    const mentions = message.mentions.users.size + message.mentions.roles.size;
    const settings = moduleOptions(store.getSetting(guild.id, "anti_mention"), "anti_mention");
    if (settings.enabled && mentions >= settings.threshold.maxMentions &&
        reachedThreshold(count(`mentions:${perUser}`, settings.threshold.windowSeconds * 1000), settings.threshold.count)) {
      await detect(guild, "anti_mention", `${mentions} mentions from ${author.tag}`, { userId: author.id, mentions }, message);
    }
  };

  const onMemberAdd = async (member) => {
    const guild = member.guild;
    const raidSettings = moduleOptions(store.getSetting(guild.id, "anti_raid"), "anti_raid");
    const joins = raidSettings.enabled ? count(`joins:${guild.id}`, raidSettings.threshold.windowSeconds * 1000) : 0;
    if (raidSettings.enabled && reachedThreshold(joins, raidSettings.threshold.count)) {
      await detect(guild, "anti_raid", `${joins} members joined within ${raidSettings.threshold.windowSeconds} seconds`, { userId: member.id, joins });
    }
    if (member.user.bot) {
      const botSettings = moduleOptions(store.getSetting(guild.id, "anti_bot"), "anti_bot");
      if (botSettings.enabled && reachedThreshold(count(`bots:${guild.id}`, botSettings.threshold.windowSeconds * 1000), botSettings.threshold.count)) {
        await detect(guild, "anti_bot", `Bot account joined: ${member.user.tag}`, { userId: member.id, accountCreatedAt: member.user.createdAt.toISOString() });
      }
    }
    const altSettings = moduleOptions(store.getSetting(guild.id, "anti_alt"), "anti_alt");
    const ageDays = (Date.now() - member.user.createdTimestamp) / 86_400_000;
    if (altSettings.enabled && ageDays < altSettings.threshold.minAccountAgeDays) {
      const youngAccounts = count(`alts:${guild.id}`, altSettings.threshold.windowSeconds * 1000);
      if (reachedThreshold(youngAccounts, altSettings.threshold.count)) {
        await detect(guild, "anti_alt", `New account joined (${Math.floor(ageDays)} days old)`, {
          userId: member.id, ageDays: Math.floor(ageDays), youngAccounts
        });
      }
    }
  };

  const onInviteCreate = async (invite) => {
    if (!invite.guild) return;
    await detect(invite.guild, "anti_invite", `A Discord invite was created${invite.inviter ? ` by ${invite.inviter.tag}` : ""}`, {
      inviteCode: invite.code, channelId: invite.channelId, inviterId: invite.inviterId
    });
  };

  const auditModules = {
    [AuditLogEvent.MemberBanAdd]: ["anti_mass_ban", "anti_nuke"],
    [AuditLogEvent.MemberKick]: ["anti_mass_kick", "anti_nuke"],
    [AuditLogEvent.MemberRoleUpdate]: ["anti_nuke"],
    [AuditLogEvent.ChannelCreate]: ["anti_nuke"],
    [AuditLogEvent.ChannelDelete]: ["anti_nuke"],
    [AuditLogEvent.ChannelUpdate]: ["anti_nuke"],
    [AuditLogEvent.RoleCreate]: ["anti_nuke"],
    [AuditLogEvent.RoleDelete]: ["anti_nuke"],
    [AuditLogEvent.RoleUpdate]: ["anti_nuke"],
    [AuditLogEvent.WebhookCreate]: ["anti_webhook", "anti_nuke"],
    [AuditLogEvent.WebhookUpdate]: ["anti_webhook", "anti_nuke"],
    [AuditLogEvent.WebhookDelete]: ["anti_webhook", "anti_nuke"]
  };
  const auditEventNames = new Map([
    [AuditLogEvent.MemberBanAdd, "Member ban"],
    [AuditLogEvent.MemberKick, "Member kick"],
    [AuditLogEvent.MemberRoleUpdate, "Member role update"],
    [AuditLogEvent.ChannelCreate, "Channel create"],
    [AuditLogEvent.ChannelDelete, "Channel delete"],
    [AuditLogEvent.ChannelUpdate, "Channel update"],
    [AuditLogEvent.RoleCreate, "Role create"],
    [AuditLogEvent.RoleDelete, "Role delete"],
    [AuditLogEvent.RoleUpdate, "Role update"],
    [AuditLogEvent.WebhookCreate, "Webhook create"],
    [AuditLogEvent.WebhookUpdate, "Webhook update"],
    [AuditLogEvent.WebhookDelete, "Webhook delete"]
  ]);
  const onAudit = async (entry, guild) => {
    if (!guild) return;
    const moduleIds = auditModules[entry.action] ?? [];
    for (const moduleId of moduleIds) {
      const settings = moduleOptions(store.getSetting(guild.id, moduleId), moduleId);
      if (!settings.enabled) continue;
      const actorId = entry.executorId ?? "unknown";
      const threshold = settings.threshold.count;
      const burst = count(`${moduleId}:${guild.id}:${actorId}`, settings.threshold.windowSeconds * 1000);
      if (settings.enabled && reachedThreshold(burst, threshold)) {
        await detect(guild, moduleId, `${auditEventNames.get(entry.action) ?? "Audit event"} by ${entry.executor?.tag ?? actorId}`, {
          actorId, targetId: entry.targetId, auditAction: entry.action, burst
        });
      }
    }
    if ([AuditLogEvent.ChannelUpdate, AuditLogEvent.RoleUpdate].includes(entry.action)) {
      const permissionsChanged = entry.changes?.some((change) => change.key === "permissions" || change.key === "permission_overwrites");
      if (permissionsChanged) {
        const settings = moduleOptions(store.getSetting(guild.id, "permission_guard"), "permission_guard");
        if (!settings.enabled) return;
        const permissionBurst = count(`permission_guard:${guild.id}:${entry.executorId ?? "unknown"}`, settings.threshold.windowSeconds * 1000);
        if (!settings.enabled || !reachedThreshold(permissionBurst, settings.threshold.count)) return;
        await detect(guild, "permission_guard", `Permission configuration changed by ${entry.executor?.tag ?? "unknown"}`, {
          actorId: entry.executorId, targetId: entry.targetId
        });
      }
    }
  };

  const genericEventMap = [
    [Events.ChannelCreate, "channel_guard"],
    [Events.ChannelDelete, "channel_guard"],
    [Events.ChannelUpdate, "channel_guard"],
    [Events.GuildRoleCreate, "role_guard"],
    [Events.GuildRoleDelete, "role_guard"],
    [Events.GuildRoleUpdate, "role_guard"]
  ];
  const onBackupEvent = async (item) => {
    if (!item.guild) return;
    const options = moduleOptions(store.getSetting(item.guild.id, "backup_recovery"), "backup_recovery");
    if (options.enabled && reachedThreshold(count(`backup_recovery:${item.guild.id}`, options.threshold.windowSeconds * 1000), options.threshold.count)) {
      await detect(item.guild, "backup_recovery", `Server structure changed: ${item.name ?? item.id}`, {
        objectId: item.id, objectType: item.constructor.name
      });
    }
  };
  const onGuildCreate = async (guild) => {
    await detect(guild, "backup_recovery", "Bot joined a server; review backup and recovery settings.", { guildId: guild.id }, null, "info");
  };
  const guarded = (event, handler) => (...args) => Promise.resolve(handler(...args)).catch((error) => {
    console.error(`Discord event ${event} failed:`, error.message);
  });
  const messageHandler = guarded(Events.MessageCreate, onMessage);
  const memberHandler = guarded(Events.GuildMemberAdd, onMemberAdd);
  const auditHandler = guarded(Events.GuildAuditLogEntryCreate, onAudit);
  const inviteHandler = guarded(Events.InviteCreate, onInviteCreate);
  client.on(Events.MessageCreate, messageHandler);
  client.on(Events.GuildMemberAdd, memberHandler);
  client.on(Events.GuildAuditLogEntryCreate, auditHandler);
  client.on(Events.InviteCreate, inviteHandler);
  for (const [event, moduleId] of genericEventMap) {
    const handler = (item) => {
      if (!item.guild) return;
      if (moduleId === "channel_guard" || moduleId === "role_guard") {
        const options = moduleOptions(store.getSetting(item.guild.id, moduleId), moduleId);
        const key = `${moduleId}:${item.guild.id}`;
        if (options.enabled && reachedThreshold(count(key, options.threshold.windowSeconds * 1000), options.threshold.count)) {
          void detect(item.guild, moduleId, `${moduleId === "channel_guard" ? "Channel" : "Role"} ${item.name ?? "configuration"} event`, {
            objectId: item.id, event
          }).catch((error) => console.error(`Security event ${event} failed:`, error.message));
        }
      }
    };
    const guardedHandler = guarded(event, handler);
    client.on(event, guardedHandler);
    handlers.set(event, guardedHandler);
  }
  const guildCreateHandler = guarded(Events.GuildCreate, onGuildCreate);
  client.on(Events.GuildCreate, guildCreateHandler);
  const backupHandlers = [];
  for (const [event] of genericEventMap) {
    const handler = guarded(event, onBackupEvent);
    backupHandlers.push([event, handler]);
    client.on(event, handler);
  }
  registered.add(Events.MessageCreate);
  registered.add(Events.GuildMemberAdd);
  registered.add(Events.GuildAuditLogEntryCreate);
  registered.add(Events.InviteCreate);
  genericEventMap.forEach(([event]) => registered.add(event));
  registered.add(Events.GuildCreate);

  async function takeSnapshot(guild, actorId = client.user?.id ?? "system") {
    const channels = [...guild.channels.cache.values()].map((channel) => ({
      id: channel.id, name: channel.name, type: channel.type, parentId: channel.parentId,
      position: channel.position, topic: channel.topic ?? null, nsfw: channel.nsfw ?? false,
      bitrate: channel.bitrate ?? null, userLimit: channel.userLimit ?? null,
      permissionOverwrites: channel.permissionOverwrites?.cache.map((overwrite) => ({
        id: overwrite.id, type: overwrite.type, allow: overwrite.allow.bitfield.toString(), deny: overwrite.deny.bitfield.toString()
      })) ?? []
    }));
    const roles = [...guild.roles.cache.values()].filter((role) => role.id !== guild.id).map((role) => ({
      id: role.id, name: role.name, color: role.color, hoist: role.hoist, mentionable: role.mentionable,
      permissions: role.permissions.bitfield.toString(), position: role.position
    }));
    const snapshot = { version: 1, guildId: guild.id, capturedAt: new Date().toISOString(), channels, roles };
    store.saveBackup(guild.id, actorId, snapshot);
    return snapshot;
  }

  return {
    takeSnapshot,
    getStatus(guild, moduleId) {
      const module = moduleById.get(moduleId);
      const options = moduleOptions(store.getSetting(guild.id, moduleId), moduleId);
      const missingIntents = module.intents.filter((intent) => !client.options.intents.has(intent));
      const botPermissions = guild.members.me?.permissions;
      const required = [...module.permissions];
      if (["anti_spam", "anti_scam", "anti_phishing", "anti_invite", "anti_mention"].includes(module.id)) {
        if (options.action === "delete_message") required.push(PermissionFlagsBits.ManageMessages);
        if (options.action === "timeout") required.push(PermissionFlagsBits.ModerateMembers);
      }
      const missingPermissions = required.filter((permission) => !botPermissions?.has(permission));
      const notifications = store.getGuildSetting?.(guild.id, "notifications");
      const alertChannelId = options.threshold.alertChannelId || notifications?.alertChannelId || "";
      const alertChannel = options.enabled && alertChannelId
        ? guild.channels.cache.get(alertChannelId)
        : null;
      const missingAlertPermission = Boolean(options.enabled && alertChannelId &&
        (!alertChannel?.isTextBased() || !alertChannel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages)));
      return {
        ...module, permissions: required.map((permission) => permissionLabels.get(permission) ?? permission.toString()),
        ...options,
        operational: client.isReady() && options.enabled && missingIntents.length === 0 && missingPermissions.length === 0 && !missingAlertPermission && module.events.every((event) => registered.has(event)),
        gatewayReady: client.isReady(), missingIntents,
        missingPermissions: [
          ...missingPermissions.map((permission) => permissionLabels.get(permission) ?? permission.toString()),
          ...(missingAlertPermission ? ["Send Messages in alert channel"] : [])
        ],
        eventsRegistered: module.events.every((event) => registered.has(event)),
        checkedAt: new Date(readyAt).toISOString()
      };
    },
    getAllStatus(guild) { return SECURITY_MODULES.map((module) => this.getStatus(guild, module.id)); },
    registeredEvents: [...registered],
    close() {
      for (const [event, handler] of handlers) client.off(event, handler);
      client.off(Events.MessageCreate, messageHandler);
      client.off(Events.GuildMemberAdd, memberHandler);
      client.off(Events.GuildAuditLogEntryCreate, auditHandler);
      client.off(Events.InviteCreate, inviteHandler);
      client.off(Events.GuildCreate, guildCreateHandler);
      for (const [event, handler] of backupHandlers) client.off(event, handler);
    }
  };
}
