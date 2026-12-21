import { ChannelType, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { z } from "zod";
import { SECURITY_MODULES, validateModuleSettings } from "./modules.js";

const text = z.string().trim().min(1).max(2000);
const id = z.string().regex(/^\d{17,20}$/);
const name = z.string().trim().min(1).max(100);
const permissionNames = [
  "ViewChannel", "SendMessages", "ReadMessageHistory", "ManageMessages", "EmbedLinks",
  "AttachFiles", "AddReactions", "Connect", "Speak", "UseApplicationCommands"
];
const permissionList = z.array(z.enum(permissionNames)).max(permissionNames.length);
const schemas = [
  z.object({ type: z.literal("close_all_text_channels") }).strict(),
  z.object({ type: z.literal("reopen_all_text_channels") }).strict(),
  z.object({ type: z.literal("kick"), memberId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("ban"), memberId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("unban"), userId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("timeout"), memberId: id, durationMinutes: z.number().int().min(1).max(40320), reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("dm"), memberId: id, message: text }).strict(),
  z.object({ type: z.literal("announcement"), channelId: id, message: text }).strict(),
  z.object({ type: z.literal("create_channel"), channelName: name, channelType: z.enum(["text", "voice", "category"]), topic: z.string().max(1024).optional() })
    .strict().refine((action) => !action.topic || action.channelType === "text", "Only text channels can have a topic."),
  z.object({ type: z.literal("rename_channel"), channelId: id, channelName: name }).strict(),
  z.object({ type: z.literal("delete_channel"), channelId: id }).strict(),
  z.object({ type: z.literal("create_role"), roleName: name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), permissions: permissionList.default([]) }).strict(),
  z.object({ type: z.literal("edit_role"), roleId: id, roleName: name.optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), permissions: permissionList.optional() })
    .strict().refine((action) => action.roleName !== undefined || action.color !== undefined || action.permissions !== undefined, "At least one role field must change."),
  z.object({ type: z.literal("assign_role"), memberId: id, roleId: id }).strict(),
  z.object({ type: z.literal("remove_role"), memberId: id, roleId: id }).strict(),
  z.object({
    type: z.literal("channel_permissions"), channelId: id, targetId: id,
    targetType: z.enum(["role", "member"]), allow: permissionList, deny: permissionList
  }).strict().refine((action) => action.allow.length > 0 || action.deny.length > 0, "Select at least one permission to change."),
  z.object({ type: z.literal("stats") }).strict(),
  z.object({ type: z.literal("search_members"), query: z.string().trim().min(2).max(100) }).strict(),
  z.object({ type: z.literal("security_scan") }).strict(),
  z.object({ type: z.literal("recent_actions") }).strict(),
  z.object({
    type: z.literal("module_setting"), moduleId: z.string().min(2), enabled: z.boolean(),
    threshold: z.object({
      count: z.number().int().min(1).max(100).optional(),
      windowSeconds: z.number().int().min(1).max(3600).optional(),
      minAccountAgeDays: z.number().int().min(0).max(3650).optional(),
      maxMentions: z.number().int().min(1).max(100).optional(),
      alertChannelId: z.string().regex(/^\d{17,20}$/).or(z.literal("")).optional()
    }).strict().optional(),
    mitigation: z.enum(["alert", "delete_message", "timeout"]).optional()
  }).strict(),
  z.object({ type: z.literal("backup_create") }).strict(),
  z.object({ type: z.literal("backup_recover") }).strict()
];
export const actionSchema = z.discriminatedUnion("type", schemas);

const MUTATING = new Set([
  "close_all_text_channels", "reopen_all_text_channels", "kick", "ban", "unban", "timeout",
  "dm", "announcement", "create_channel", "rename_channel", "delete_channel", "create_role",
  "edit_role", "assign_role", "remove_role", "channel_permissions", "module_setting",
  "backup_create", "backup_recover"
]);
const TEXT_CHANNEL_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia]);
const DEFAULT_REASON = "JOKER CONTROL dashboard action";

function requiredPermissions(action) {
  if (action.type === "stats" || action.type === "recent_actions") return PermissionFlagsBits.ManageGuild;
  if (action.type === "search_members") return PermissionFlagsBits.ManageGuild;
  if (action.type === "security_scan") return PermissionFlagsBits.ManageGuild;
  if (["kick", "ban", "unban", "timeout"].includes(action.type)) {
    return action.type === "kick" ? PermissionFlagsBits.KickMembers : action.type === "timeout" ? PermissionFlagsBits.ModerateMembers : PermissionFlagsBits.BanMembers;
  }
  if (action.type === "close_all_text_channels" || action.type === "reopen_all_text_channels" || ["create_channel", "rename_channel", "delete_channel", "channel_permissions"].includes(action.type)) return PermissionFlagsBits.ManageChannels;
  if (["create_role", "edit_role", "assign_role", "remove_role"].includes(action.type)) return PermissionFlagsBits.ManageRoles;
  if (action.type === "announcement") return PermissionFlagsBits.ManageGuild;
  if (action.type === "module_setting" || action.type.startsWith("backup_")) return PermissionFlagsBits.ManageGuild;
  return PermissionFlagsBits.ManageGuild;
}

function requiredBotPermission(action) {
  if (action.type === "security_scan") return PermissionFlagsBits.ViewAuditLog;
  if (action.type === "announcement") return PermissionFlagsBits.SendMessages;
  if (action.type === "dm") return null;
  if (["stats", "search_members", "recent_actions", "dm", "module_setting", "backup_create"].includes(action.type)) return PermissionFlagsBits.ViewChannel;
  return requiredPermissions(action);
}

function hasPermission(member, permission) {
  return Boolean(member?.permissions?.has(PermissionFlagsBits.Administrator) || member?.permissions?.has(permission));
}

async function getActor(guild, userId, permission, botPermission) {
  const [actor, bot] = await Promise.all([
    guild.members.fetch(userId),
    guild.members.fetch(guild.client.user.id)
  ]);
  if (!hasPermission(actor, permission)) throw new Error("Your Discord account lacks the permission required for this action.");
  if (botPermission !== null && !hasPermission(bot, botPermission ?? permission)) throw new Error("The bot lacks the Discord permission required for this action.");
  return { actor, bot };
}

async function fetchOptional(promise) {
  try {
    return await promise;
  } catch (error) {
    if (error.status === 404 || [10003, 10007, 10011].includes(error.code)) return null;
    throw error;
  }
}

async function resolveMember(guild, userId, actor, bot, { protectPrivileged = false, checkHierarchy = false } = {}) {
  if (protectPrivileged && userId === guild.ownerId) throw new Error("The server owner is protected from moderation actions.");
  const target = await fetchOptional(guild.members.fetch(userId));
  if (!target) throw new Error("The selected member is not in this server.");
  if (protectPrivileged && target.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Administrator accounts are protected from moderation actions.");
  if (checkHierarchy && (target.id === actor.id || target.id === bot.id)) throw new Error("You cannot use this action on yourself or the bot.");
  if (checkHierarchy && actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
    throw new Error("Your highest role must be above the selected member's highest role.");
  }
  if (checkHierarchy && bot.roles.highest.comparePositionTo(target.roles.highest) <= 0) throw new Error("The bot's highest role must be above the selected member's highest role.");
  return target;
}

function summarize(action, target = {}) {
  const summaries = {
    close_all_text_channels: `Close sending for @everyone in all text channels (${target.channelCount ?? "all"} channels; original permissions will be saved).`,
    reopen_all_text_channels: `Restore the saved @everyone text-channel permissions (${target.channelCount ?? "saved"} channels).`,
    kick: `Kick ${target.member ?? action.memberId}.`,
    ban: `Ban ${target.member ?? action.memberId}.`,
    unban: `Unban Discord user ${action.userId}.`,
    timeout: `Timeout ${target.member ?? action.memberId} for ${action.durationMinutes} minutes.`,
    dm: `Send a private message to ${target.member ?? action.memberId}.`,
    announcement: `Send an announcement to #${target.channel ?? action.channelId}.`,
    create_channel: `Create ${action.channelType} channel “${action.channelName}”.`,
    rename_channel: `Rename #${target.channel ?? action.channelId} to “${action.channelName}”.`,
    delete_channel: `Permanently delete #${target.channel ?? action.channelId}.`,
    create_role: `Create role “${action.roleName}” with ${action.permissions?.length ?? 0} permissions.`,
    edit_role: `Edit role “${target.role ?? action.roleId}”.`,
    assign_role: `Assign ${target.role ?? action.roleId} to ${target.member ?? action.memberId}.`,
    remove_role: `Remove ${target.role ?? action.roleId} from ${target.member ?? action.memberId}.`,
    channel_permissions: `Change ${action.targetType} permissions for #${target.channel ?? action.channelId}.`,
    module_setting: `${action.enabled ? "Enable" : "Disable"} ${target.module ?? action.moduleId} with ${target.settings ?? "current settings"}.`,
    backup_create: "Create a database backup of this server's channels and roles.",
    backup_recover: "Safely recreate missing channels and roles from the latest backup; existing items will not be overwritten."
  };
  return summaries[action.type] ?? action.type;
}

export function createActionService({ client, store, monitor }) {
  async function prepare(guild, actorId, input) {
    const parsed = actionSchema.safeParse(input);
    if (!parsed.success) throw new Error(`Invalid action: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
    const action = parsed.data;
    const permission = requiredPermissions(action);
    const { actor, bot } = await getActor(guild, actorId, permission, requiredBotPermission(action));
    const context = { actor, bot, target: {} };

    if (["kick", "ban", "timeout", "dm", "assign_role", "remove_role"].includes(action.type)) {
      context.member = await resolveMember(guild, action.memberId, actor, bot, {
        protectPrivileged: ["kick", "ban", "timeout"].includes(action.type),
        checkHierarchy: ["kick", "ban", "timeout", "assign_role", "remove_role"].includes(action.type)
      });
      context.target.member = `${context.member.user.tag} (${context.member.id})`;
    }
    if (action.type === "announcement" || action.type === "rename_channel" || action.type === "delete_channel" || action.type === "channel_permissions") {
      context.channel = await fetchOptional(guild.channels.fetch(action.channelId));
      if (!context.channel) throw new Error("The selected channel does not exist in this server.");
      context.target.channel = context.channel.name;
    }
    if (action.type === "announcement") {
      if (!context.channel.isTextBased() || !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The bot cannot send messages in the selected channel.");
      }
    }
    if (action.type === "unban") {
      const ban = await fetchOptional(guild.bans.fetch(action.userId));
      if (!ban) throw new Error("That user is not currently banned from this server.");
      context.ban = ban;
    }
    if (["create_channel", "rename_channel", "delete_channel", "channel_permissions", "close_all_text_channels", "reopen_all_text_channels"].includes(action.type) && !hasPermission(bot, PermissionFlagsBits.ManageChannels)) {
      throw new Error("The bot needs Manage Channels permission.");
    }
    if (["create_role", "edit_role", "assign_role", "remove_role"].includes(action.type) && !hasPermission(bot, PermissionFlagsBits.ManageRoles)) {
      throw new Error("The bot needs Manage Roles permission.");
    }
    if (["assign_role", "remove_role"].includes(action.type)) {
      context.role = await guild.roles.fetch(action.roleId);
      if (!context.role || context.role.managed || context.role.id === guild.id) throw new Error("This role cannot be assigned or removed.");
      if (context.role.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Administrator roles are protected from assignment changes.");
      if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(context.role) <= 0) {
        throw new Error("Your highest role must be above the selected role.");
      }
      if (bot.roles.highest.comparePositionTo(context.role) <= 0) throw new Error("The bot's highest role must be above the selected role.");
      context.target.role = context.role.name;
    }
    if (action.type === "edit_role") {
      context.role = await guild.roles.fetch(action.roleId);
      if (!context.role || context.role.managed || context.role.id === guild.id) throw new Error("This role cannot be edited.");
      if (context.role.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Administrator roles are protected from editing.");
      if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(context.role) <= 0) {
        throw new Error("Your highest role must be above the selected role.");
      }
      if (bot.roles.highest.comparePositionTo(context.role) <= 0) throw new Error("The bot's highest role must be above the selected role.");
      context.target.role = context.role.name;
    }
    if (action.type === "channel_permissions") {
      context.overwriteTarget = action.targetType === "role"
        ? await guild.roles.fetch(action.targetId)
        : await guild.members.fetch(action.targetId);
      if (!context.overwriteTarget) throw new Error("The permission target was not found in this server.");
      const allowed = action.allow.map((permissionName) => PermissionFlagsBits[permissionName]);
      const denied = action.deny.map((permissionName) => PermissionFlagsBits[permissionName]);
      if (allowed.some((bit) => denied.includes(bit))) throw new Error("A permission cannot be both allowed and denied.");
    }
    if (action.type === "module_setting") {
      const module = SECURITY_MODULES.find((item) => item.id === action.moduleId);
      if (!module) throw new Error("Unknown security module.");
      context.target.module = module.name;
      const current = store.getSetting(guild.id, action.moduleId);
      const settings = validateModuleSettings({
        enabled: action.enabled,
        threshold: { ...(current ? JSON.parse(current.threshold_json) : {}), ...action.threshold },
        action: action.mitigation ?? current?.action ?? "alert"
      }, action.moduleId);
      if (!settings.success) throw new Error(settings.error);
      if (settings.data.action !== "alert" && !["anti_spam", "anti_scam", "anti_phishing", "anti_invite", "anti_mention"].includes(module.id)) {
        throw new Error("This module supports alert-only mitigation to avoid unsafe automatic moderation.");
      }
      context.moduleSettings = settings.data;
      context.target.settings = `${settings.data.threshold.count} events / ${settings.data.threshold.windowSeconds}s, minimum account age ${settings.data.threshold.minAccountAgeDays} days, max mentions ${settings.data.threshold.maxMentions}, ${settings.data.action}${settings.data.threshold.alertChannelId ? `, alerts to ${settings.data.threshold.alertChannelId}` : ", dashboard alerts only"}`;
      if (settings.data.enabled && settings.data.action === "delete_message" && !hasPermission(bot, PermissionFlagsBits.ManageMessages)) {
        throw new Error("The bot needs Manage Messages for this mitigation.");
      }
      if (settings.data.enabled && settings.data.action === "timeout" && !hasPermission(bot, PermissionFlagsBits.ModerateMembers)) {
        throw new Error("The bot needs Moderate Members for this mitigation.");
      }
      if (settings.data.enabled && settings.data.threshold.alertChannelId) {
        const alertChannel = await fetchOptional(guild.channels.fetch(settings.data.threshold.alertChannelId));
        if (!alertChannel?.isTextBased() || !alertChannel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
          throw new Error("The bot cannot send alerts to the configured channel.");
        }
        context.target.settings = context.target.settings.replace(settings.data.threshold.alertChannelId, `#${alertChannel.name} (${alertChannel.id})`);
      }
    }
    if (action.type === "close_all_text_channels") {
      context.channels = [...guild.channels.cache.values()].filter((channel) => TEXT_CHANNEL_TYPES.has(channel.type));
      if (context.channels.length === 0) throw new Error("No text channels were found.");
      if (context.channels.some((channel) => !channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageChannels))) {
        throw new Error("The bot cannot manage permissions in every text channel.");
      }
      context.target.channelCount = context.channels.length;
    }
    if (action.type === "reopen_all_text_channels" && store.getLockdown(guild.id).length === 0) {
      throw new Error("No saved channel permissions are available to restore.");
    }
    if (action.type === "reopen_all_text_channels") context.target.channelCount = store.getLockdown(guild.id).length;
    if (action.type === "backup_recover" && !store.latestBackup(guild.id)) throw new Error("No backup is available for this server.");
    if (action.type === "backup_recover" &&
        (!hasPermission(bot, PermissionFlagsBits.ManageChannels) || !hasPermission(bot, PermissionFlagsBits.ManageRoles))) {
      throw new Error("The bot needs Manage Channels and Manage Roles to recover a backup.");
    }

    return {
      action, ...context, summary: summarize(action, context.target),
      confirmationRequired: MUTATING.has(action.type)
    };
  }

  async function runAction(prepared) {
    const { action, actor, member, channel, role, guild, bot } = prepared;
    const reason = action.reason?.trim() || DEFAULT_REASON;
    switch (action.type) {
      case "close_all_text_channels": {
        const rows = prepared.channels.map((item) => {
          const overwrite = item.permissionOverwrites.cache.get(guild.id);
          return {
            channelId: item.id,
            allow: (overwrite?.allow ?? new PermissionsBitField()).bitfield.toString(),
            deny: (overwrite?.deny ?? new PermissionsBitField()).bitfield.toString()
          };
        });
        store.saveLockdown(guild.id, rows);
        const changed = [];
        for (const row of rows) {
          const item = await guild.channels.fetch(row.channelId);
          await item.permissionOverwrites.edit(guild.id, { SendMessages: false }, { reason });
          changed.push(item.id);
        }
        return { changed: changed.length, verified: changed.length === rows.length };
      }
      case "reopen_all_text_channels": {
        const rows = store.getLockdown(guild.id);
        const restored = [];
        const missing = [];
        for (const row of rows) {
          const item = await fetchOptional(guild.channels.fetch(row.channel_id));
          if (!item) {
            missing.push(row.channel_id);
            continue;
          }
          const allow = BigInt(row.allow_bits);
          const deny = BigInt(row.deny_bits);
          await item.permissionOverwrites.edit(guild.id, {
            SendMessages: (allow & BigInt(PermissionFlagsBits.SendMessages)) !== 0n ? true
              : (deny & BigInt(PermissionFlagsBits.SendMessages)) !== 0n ? false : null
          }, { reason });
          restored.push(item.id);
        }
        store.clearLockdown(guild.id);
        return { restored: restored.length, skippedMissingChannels: missing, verified: true };
      }
      case "kick":
        await member.kick(reason);
        return { memberId: member.id, verified: !(await fetchOptional(guild.members.fetch(member.id))) };
      case "ban":
        await guild.members.ban(member.id, { reason });
        return { memberId: member.id, verified: Boolean(await guild.bans.fetch(member.id)) };
      case "unban":
        await guild.members.unban(action.userId, reason);
        return { userId: action.userId, verified: !(await fetchOptional(guild.bans.fetch(action.userId))) };
      case "timeout": {
        await member.timeout(action.durationMinutes * 60_000, reason);
        const updated = await guild.members.fetch(member.id);
        const timeoutUntil = updated.communicationDisabledUntil;
        return { memberId: member.id, timeoutUntil: timeoutUntil?.toISOString() ?? null, verified: Boolean(timeoutUntil && timeoutUntil.getTime() > Date.now()) };
      }
      case "dm": {
        const sent = await member.send({ content: action.message, allowedMentions: { parse: [] } });
        return { recipientId: member.id, messageId: sent.id, verified: true };
      }
      case "announcement": {
        const sent = await channel.send({ content: action.message, allowedMentions: { parse: [] } });
        return { channelId: channel.id, messageId: sent.id, verified: true };
      }
      case "create_channel": {
        const type = { text: ChannelType.GuildText, voice: ChannelType.GuildVoice, category: ChannelType.GuildCategory }[action.channelType];
        const created = await guild.channels.create({ name: action.channelName, type, topic: action.topic });
        return { channelId: created.id, name: created.name, verified: true };
      }
      case "rename_channel":
      {
        const updated = await channel.setName(action.channelName, reason);
        return { channelId: channel.id, name: updated.name, verified: updated.name === action.channelName };
      }
      case "delete_channel": {
        const deletedId = channel.id;
        await channel.delete(reason);
        return { channelId: deletedId, verified: !(await fetchOptional(guild.channels.fetch(deletedId))) };
      }
      case "create_role": {
        const created = await guild.roles.create({
          name: action.roleName,
          color: action.color,
          permissions: action.permissions.map((permissionName) => PermissionFlagsBits[permissionName]),
          reason
        });
        return { roleId: created.id, name: created.name, verified: true };
      }
      case "edit_role": {
        const updated = await role.edit({
          ...(action.roleName ? { name: action.roleName } : {}),
          ...(action.color ? { color: action.color } : {}),
          ...(action.permissions ? { permissions: action.permissions.map((permissionName) => PermissionFlagsBits[permissionName]) } : {}),
          reason
        });
        return { roleId: updated.id, name: updated.name, verified: !action.roleName || updated.name === action.roleName };
      }
      case "assign_role": {
        await member.roles.add(role, reason);
        const updated = await guild.members.fetch(member.id);
        return { memberId: member.id, roleId: role.id, verified: updated.roles.cache.has(role.id) };
      }
      case "remove_role": {
        await member.roles.remove(role, reason);
        const updated = await guild.members.fetch(member.id);
        return { memberId: member.id, roleId: role.id, verified: !updated.roles.cache.has(role.id) };
      }
      case "channel_permissions": {
        const overwrite = await channel.permissionOverwrites.edit(prepared.overwriteTarget, {
          ...Object.fromEntries(action.allow.map((permissionName) => [permissionName, true])),
          ...Object.fromEntries(action.deny.map((permissionName) => [permissionName, false]))
        }, { reason });
        return { channelId: channel.id, targetId: action.targetId, overwriteId: overwrite.id, verified: true };
      }
      case "stats":
        return {
          members: guild.memberCount, channels: guild.channels.cache.size, roles: guild.roles.cache.size,
          createdAt: guild.createdAt.toISOString(), ownerId: guild.ownerId, verified: true
        };
      case "search_members": {
        const found = await guild.members.fetch({ query: action.query, limit: 10 });
        return { members: [...found.values()].map((item) => ({ id: item.id, tag: item.user.tag, bot: item.user.bot })), verified: true };
      }
      case "security_scan":
        return {
          modules: monitor.getAllStatus(guild).map(({ id: moduleId, name: moduleName, operational, enabled, missingIntents, missingPermissions }) =>
            ({ id: moduleId, name: moduleName, enabled, operational, missingIntents, missingPermissions })),
          adminRoles: [...guild.roles.cache.values()].filter((item) => item.permissions.has(PermissionFlagsBits.Administrator)).map((item) => item.name),
          verified: true
        };
      case "recent_actions":
        return { events: store.listEvents(guild.id, 20), actions: store.listActions(guild.id, 20), verified: true };
      case "module_setting": {
        store.saveSetting({ guildId: guild.id, moduleId: action.moduleId, ...prepared.moduleSettings });
        const saved = store.getSetting(guild.id, action.moduleId);
        const verified = Boolean(saved && Boolean(saved.enabled) === action.enabled &&
          JSON.stringify(JSON.parse(saved.threshold_json)) === JSON.stringify(prepared.moduleSettings.threshold) &&
          saved.action === prepared.moduleSettings.action);
        return { moduleId: action.moduleId, enabled: action.enabled, verified };
      }
      case "backup_create": {
        const snapshot = await monitor.takeSnapshot(guild, actor.id);
        return { capturedAt: snapshot.capturedAt, channels: snapshot.channels.length, roles: snapshot.roles.length, verified: true };
      }
      case "backup_recover": {
        const backup = store.latestBackup(guild.id);
        const currentChannelNames = new Set(guild.channels.cache.map((item) => `${item.type}:${item.name}`));
        const currentRoleNames = new Set(guild.roles.cache.map((item) => item.name));
        const recreated = { channels: [], roles: [] };
        for (const channelData of backup.snapshot.channels) {
          if (currentChannelNames.has(`${channelData.type}:${channelData.name}`)) continue;
          if (!TEXT_CHANNEL_TYPES.has(channelData.type) && ![ChannelType.GuildCategory, ChannelType.GuildVoice].includes(channelData.type)) continue;
          const created = await guild.channels.create({
            name: channelData.name,
            type: channelData.type,
            ...(channelData.topic ? { topic: channelData.topic } : {}),
            reason: `Restore from backup ${backup.id}`
          });
          recreated.channels.push(created.name);
        }
        for (const roleData of backup.snapshot.roles) {
          if (currentRoleNames.has(roleData.name)) continue;
          const permissions = new PermissionsBitField(BigInt(roleData.permissions));
          if (permissions.has(PermissionFlagsBits.Administrator)) continue;
          const created = await guild.roles.create({
            name: roleData.name, color: roleData.color, hoist: roleData.hoist, mentionable: roleData.mentionable,
            permissions: permissions, reason: `Restore from backup ${backup.id}`
          });
          recreated.roles.push(created.name);
        }
        return { backupId: backup.id, recreated, note: "Only missing channels and non-administrator roles are recreated. Existing configuration and IDs are not overwritten.", verified: true };
      }
      default:
        throw new Error("Unsupported action.");
    }
  }

  return {
    async preview(guild, actorId, input) {
      const prepared = await prepare(guild, actorId, input);
      return {
        action: prepared.action, summary: prepared.summary,
        confirmationRequired: prepared.confirmationRequired,
        target: prepared.target
      };
    },
    async execute(guild, actorId, input) {
      const prepared = await prepare(guild, actorId, input);
      prepared.guild = guild;
      const result = await runAction(prepared);
      store.logAction({
        guildId: guild.id, actorId, action: input.type,
        target: prepared.summary, outcome: result.verified ? "success" : "unverified",
        detail: result
      });
      if (!result.verified) throw new Error("Discord returned without confirming the requested change.");
      return { result, summary: prepared.summary };
    },
    requiredPermissions
  };
}
