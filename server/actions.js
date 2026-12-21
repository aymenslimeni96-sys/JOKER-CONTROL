import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  AttachmentBuilder, PermissionFlagsBits, PermissionsBitField
} from "discord.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SECURITY_MODULES, validateModuleSettings } from "./modules.js";

const text = z.string().trim().min(1).max(2000);
const id = z.string().regex(/^\d{17,20}$/);
const name = z.string().trim().min(1).max(100);
const optionalId = id.or(z.literal(""));
const httpsUrl = z.string().max(2048).refine((value) => {
  if (!value) return true;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}, "Use a valid HTTPS URL.");
const permissionNames = [
  "ViewChannel", "SendMessages", "ReadMessageHistory", "ManageMessages", "EmbedLinks",
  "AttachFiles", "AddReactions", "Connect", "Speak", "UseApplicationCommands",
  "UseExternalEmojis", "UseExternalStickers", "CreatePublicThreads", "CreatePrivateThreads",
  "SendMessagesInThreads", "UseVAD", "Stream", "PrioritySpeaker"
];
const permissionList = z.array(z.enum(permissionNames)).max(permissionNames.length);
const settingValueSchemas = {
  welcome: z.object({
    enabled: z.boolean(), channelId: optionalId, template: z.string().max(1000),
    imageUrl: httpsUrl, autoRoleId: optionalId
  }).strict(),
  verification: z.object({
    enabled: z.boolean(), channelId: optionalId, roleId: optionalId, prompt: z.string().max(1000)
  }).strict(),
  tickets: z.object({
    enabled: z.boolean(), categoryId: optionalId, supportRoleId: optionalId,
    panelChannelId: optionalId, title: z.string().trim().min(1).max(100),
    description: z.string().max(1000)
  }).strict(),
  suggestions: z.object({
    enabled: z.boolean(), channelId: optionalId, allowAnonymous: z.boolean()
  }).strict(),
  notifications: z.object({ alertChannelId: optionalId }).strict()
};
export const DEFAULT_GUILD_SETTINGS = {
  welcome: { enabled: false, channelId: "", template: "Welcome {user} to {server}!", imageUrl: "", autoRoleId: "" },
  verification: { enabled: false, channelId: "", roleId: "", prompt: "Select verify to receive the member role." },
  tickets: { enabled: false, categoryId: "", supportRoleId: "", panelChannelId: "", title: "Support", description: "Open a private ticket to contact our team." },
  suggestions: { enabled: false, channelId: "", allowAnonymous: false },
  notifications: { alertChannelId: "" }
};
const schemas = [
  z.object({ type: z.literal("close_all_text_channels") }).strict(),
  z.object({ type: z.literal("reopen_all_text_channels") }).strict(),
  z.object({ type: z.literal("kick"), memberId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("ban"), memberId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("unban"), userId: id, reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("timeout"), memberId: id, durationMinutes: z.number().int().min(1).max(40320), reason: z.string().max(500).optional() }).strict(),
  z.object({ type: z.literal("dm"), memberId: id, message: text }).strict(),
  z.object({
    type: z.literal("announcement"), channelId: id, message: text.optional(),
    attachmentFileIds: z.array(z.uuid()).max(5).default([]),
    embed: z.object({
      title: z.string().max(256).optional(), description: z.string().max(4000).optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
    }).strict().optional()
  }).strict().refine((action) => Boolean(action.message || action.embed?.title || action.embed?.description || action.attachmentFileIds?.length), "Add message, embed, or attachments."),
  z.object({ type: z.literal("create_channel"), channelName: name, channelType: z.enum(["text", "voice", "category"]), topic: z.string().max(1024).optional(), parentId: id.optional() })
    .strict().refine((action) => !action.topic || action.channelType === "text", "Only text channels can have a topic."),
  z.object({ type: z.literal("rename_channel"), channelId: id, channelName: name }).strict(),
  z.object({ type: z.literal("delete_channel"), channelId: id }).strict(),
  z.object({ type: z.literal("lock_channel"), channelId: id }).strict(),
  z.object({ type: z.literal("unlock_channel"), channelId: id }).strict(),
  z.object({ type: z.literal("create_role"), roleName: name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), permissions: permissionList.default([]) }).strict(),
  z.object({ type: z.literal("edit_role"), roleId: id, roleName: name.optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), permissions: permissionList.optional() })
    .strict().refine((action) => action.roleName !== undefined || action.color !== undefined || action.permissions !== undefined, "At least one role field must change."),
  z.object({ type: z.literal("assign_role"), memberId: id, roleId: id }).strict(),
  z.object({ type: z.literal("remove_role"), memberId: id, roleId: id }).strict(),
  z.object({
    type: z.literal("bulk_role"), operation: z.enum(["assign", "remove"]), roleId: id,
    scope: z.enum(["selected", "all"]), memberIds: z.array(id).min(1).max(500).optional()
  }).strict().refine((action) => action.scope !== "selected" || Boolean(action.memberIds?.length), "Select at least one member."),
  z.object({ type: z.literal("delete_role"), roleId: id }).strict(),
  z.object({ type: z.literal("remove_timeout"), memberId: id, reason: z.string().max(500).optional() }).strict(),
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
  z.object({ type: z.literal("backup_recover") }).strict(),
  z.object({
    type: z.literal("guild_setting"), setting: z.enum(["welcome", "verification", "tickets", "suggestions", "notifications"]),
    value: z.union(Object.values(settingValueSchemas))
  }).strict(),
  z.object({ type: z.literal("ticket_panel_post") }).strict(),
  z.object({ type: z.literal("verification_panel_post") }).strict(),
  z.object({ type: z.literal("suggestion_submit"), channelId: id, message: text }).strict(),
  z.object({ type: z.literal("delete_file"), fileId: z.uuid() }).strict(),
  z.object({
    type: z.literal("schedule_message"), channelId: id, message: text,
    scheduledAt: z.iso.datetime()
  }).strict(),
  z.object({ type: z.literal("cancel_scheduled_message"), scheduleId: z.number().int().positive() }).strict(),
  z.object({
    type: z.literal("custom_command_save"), commandName: z.string().regex(/^[a-z0-9_-]{2,32}$/),
    channelId: optionalId, response: text
  }).strict(),
  z.object({ type: z.literal("custom_command_delete"), commandName: z.string().regex(/^[a-z0-9_-]{2,32}$/) }).strict()
];
export const actionSchema = z.discriminatedUnion("type", schemas);

const MUTATING = new Set([
  "close_all_text_channels", "reopen_all_text_channels", "kick", "ban", "unban", "timeout",
  "dm", "announcement", "create_channel", "rename_channel", "delete_channel", "lock_channel", "unlock_channel", "create_role",
  "edit_role", "assign_role", "remove_role", "bulk_role", "delete_role", "remove_timeout", "channel_permissions", "module_setting",
  "backup_create", "backup_recover", "guild_setting", "ticket_panel_post", "verification_panel_post",
  "suggestion_submit", "delete_file", "schedule_message", "cancel_scheduled_message",
  "custom_command_save", "custom_command_delete"
]);
const TEXT_CHANNEL_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia]);
const DEFAULT_REASON = "INFINOX dashboard action";

function requiredPermissions(action) {
  if (action.type === "stats" || action.type === "recent_actions") return PermissionFlagsBits.ManageGuild;
  if (action.type === "search_members") return PermissionFlagsBits.ManageGuild;
  if (action.type === "security_scan") return PermissionFlagsBits.ManageGuild;
  if (["kick", "ban", "unban", "timeout", "remove_timeout"].includes(action.type)) {
    return action.type === "kick" ? PermissionFlagsBits.KickMembers
      : ["timeout", "remove_timeout"].includes(action.type) ? PermissionFlagsBits.ModerateMembers : PermissionFlagsBits.BanMembers;
  }
  if (action.type === "close_all_text_channels" || action.type === "reopen_all_text_channels" || ["create_channel", "rename_channel", "delete_channel", "lock_channel", "unlock_channel", "channel_permissions"].includes(action.type)) return PermissionFlagsBits.ManageChannels;
  if (["create_role", "edit_role", "assign_role", "remove_role", "bulk_role", "delete_role"].includes(action.type)) return PermissionFlagsBits.ManageRoles;
  if (action.type === "announcement") return PermissionFlagsBits.ManageGuild;
  if (action.type === "module_setting" || action.type.startsWith("backup_")) return PermissionFlagsBits.ManageGuild;
  if (["guild_setting", "ticket_panel_post", "verification_panel_post", "suggestion_submit", "delete_file",
    "schedule_message", "cancel_scheduled_message", "custom_command_save", "custom_command_delete"].includes(action.type)) {
    return PermissionFlagsBits.ManageGuild;
  }
  return PermissionFlagsBits.ManageGuild;
}

function requiredBotPermission(action) {
  if (action.type === "security_scan") return PermissionFlagsBits.ViewAuditLog;
  if (action.type === "announcement") return PermissionFlagsBits.SendMessages;
  if (action.type === "dm") return null;
  if (["stats", "search_members", "recent_actions", "dm", "module_setting", "backup_create"].includes(action.type)) return PermissionFlagsBits.ViewChannel;
  if (action.type === "guild_setting") return null;
  if (["ticket_panel_post", "verification_panel_post", "suggestion_submit"].includes(action.type)) return PermissionFlagsBits.SendMessages;
  if (["delete_file", "cancel_scheduled_message", "custom_command_save", "custom_command_delete"].includes(action.type)) return null;
  if (action.type === "schedule_message") return PermissionFlagsBits.SendMessages;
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
    remove_timeout: `Remove the timeout from ${target.member ?? action.memberId}.`,
    dm: `Send a private message to ${target.member ?? action.memberId}.`,
    announcement: `Send an announcement to #${target.channel ?? action.channelId}${target.attachments?.length ? ` with attachments: ${target.attachments.join(", ")}` : ""}.`,
    create_channel: `Create ${action.channelType} channel “${action.channelName}”.`,
    rename_channel: `Rename #${target.channel ?? action.channelId} to “${action.channelName}”.`,
    delete_channel: `Permanently delete #${target.channel ?? action.channelId}.`,
    lock_channel: `Lock #${target.channel ?? action.channelId} by denying @everyone message sending.`,
    unlock_channel: `Restore the saved @everyone sending permission for #${target.channel ?? action.channelId}.`,
    create_role: `Create role “${action.roleName}” with ${action.permissions?.length ?? 0} permissions.`,
    edit_role: `Edit role “${target.role ?? action.roleId}”.`,
    assign_role: `Assign ${target.role ?? action.roleId} to ${target.member ?? action.memberId}.`,
    remove_role: `Remove ${target.role ?? action.roleId} from ${target.member ?? action.memberId}.`,
    bulk_role: `${action.operation === "assign" ? "Assign" : "Remove"} ${target.role ?? action.roleId} ${action.scope === "all" ? "for all eligible server members" : "for selected members"} (${target.affectedCount ?? 0} affected; ${target.protectedCount ?? 0} protected or unchanged).`,
    delete_role: `Permanently delete role “${target.role ?? action.roleId}”.`,
    guild_setting: `Save ${action.setting} settings for this server.`,
    ticket_panel_post: `Post the configured ticket panel in #${target.channel ?? "the selected channel"}.`,
    verification_panel_post: `Post the configured verification panel in #${target.channel ?? "the selected channel"}.`,
    suggestion_submit: `Submit a suggestion to #${target.channel ?? action.channelId}.`,
    delete_file: `Permanently delete APK “${target.filename ?? action.fileId}”.`,
    schedule_message: `Schedule a message in #${target.channel ?? action.channelId} for ${new Date(action.scheduledAt).toLocaleString()}.`,
    cancel_scheduled_message: `Cancel scheduled message ${action.scheduleId}.`,
    custom_command_save: `Save the !${action.commandName} text command.`,
    custom_command_delete: `Delete the !${action.commandName} text command.`,
    channel_permissions: `Change ${action.targetType} permissions for #${target.channel ?? action.channelId}.`,
    module_setting: `${action.enabled ? "Enable" : "Disable"} ${target.module ?? action.moduleId} with ${target.settings ?? "current settings"}.`,
    backup_create: "Create a database backup of this server's channels and roles.",
    backup_recover: "Safely recreate missing channels and roles from the latest backup; existing items will not be overwritten."
  };
  return summaries[action.type] ?? action.type;
}

export function createActionService({ client, store, monitor, fileCenter }) {
  const operations = new Map();
  async function prepare(guild, actorId, input) {
    const parsed = actionSchema.safeParse(input);
    if (!parsed.success) throw new Error(`Invalid action: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
    const action = parsed.data;
    const permission = requiredPermissions(action);
    const { actor, bot } = await getActor(guild, actorId, permission, requiredBotPermission(action));
    const context = { actor, bot, target: {} };

    if (["kick", "ban", "timeout", "remove_timeout", "dm", "assign_role", "remove_role"].includes(action.type)) {
      context.member = await resolveMember(guild, action.memberId, actor, bot, {
        protectPrivileged: ["kick", "ban", "timeout", "remove_timeout"].includes(action.type),
        checkHierarchy: ["kick", "ban", "timeout", "remove_timeout", "assign_role", "remove_role"].includes(action.type)
      });
      context.target.member = `${context.member.user.tag} (${context.member.id})`;
    }
    if (action.type === "announcement" || action.type === "rename_channel" || action.type === "delete_channel" ||
      action.type === "lock_channel" || action.type === "unlock_channel" || action.type === "channel_permissions" ||
      action.type === "suggestion_submit") {
      context.channel = await fetchOptional(guild.channels.fetch(action.channelId));
      if (!context.channel) throw new Error("The selected channel does not exist in this server.");
      context.target.channel = context.channel.name;
    }
    if (action.type === "announcement") {
      if (!context.channel.isTextBased() || !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The bot cannot send messages in the selected channel.");
      }
      if (action.embed && !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.EmbedLinks)) {
        throw new Error("The bot needs Embed Links permission to send this announcement.");
      }
      if (action.attachmentFileIds.length && !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.AttachFiles)) {
        throw new Error("The bot needs Attach Files permission to send this announcement.");
      }
      let totalBytes = 0;
      context.attachments = [];
      for (const fileId of action.attachmentFileIds) {
        const file = fileCenter?.find(guild.id, fileId);
        if (!file) throw new Error("An attached APK no longer exists in this server.");
        if (file.size_bytes > 8 * 1024 * 1024 || totalBytes + file.size_bytes > 8 * 1024 * 1024) {
          throw new Error("Attachments must fit within Discord's conservative 8 MB total upload limit.");
        }
        totalBytes += file.size_bytes;
        context.attachments.push(file);
      }
      context.target.attachments = context.attachments.map(({ filename, size_bytes: sizeBytes }) =>
        `${filename} (${(sizeBytes / 1024 / 1024).toFixed(2)} MB)`);
    }
    if (action.type === "suggestion_submit" && (!context.channel.isTextBased() ||
      !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages))) {
      throw new Error("The bot cannot send suggestions to the selected channel.");
    }
    if (action.type === "suggestion_submit") {
      const settings = store.getGuildSetting(guild.id, "suggestions");
      if (!settings?.enabled || settings.channelId !== action.channelId) throw new Error("Suggestions are not enabled for this channel.");
      context.suggestionAnonymous = settings.allowAnonymous;
    }
    if (action.type === "delete_file") {
      context.file = fileCenter?.find(guild.id, action.fileId);
      if (!context.file) throw new Error("The selected APK does not exist in this server.");
      context.target.filename = context.file.filename;
    }
    if (action.type === "schedule_message") {
      const scheduledTime = Date.parse(action.scheduledAt);
      if (scheduledTime < Date.now() + 30_000 || scheduledTime > Date.now() + 365 * 86_400_000) {
        throw new Error("Scheduled delivery must be at least 30 seconds from now and within one year.");
      }
      const targetChannel = await fetchOptional(guild.channels.fetch(action.channelId));
      if (!targetChannel?.isTextBased() || !targetChannel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The bot cannot send scheduled messages to that channel.");
      }
      context.channel = targetChannel;
      context.target.channel = targetChannel.name;
    }
    if (action.type === "cancel_scheduled_message") {
      context.scheduledMessage = store.listScheduledMessages(guild.id).find((row) => row.id === action.scheduleId);
      if (!context.scheduledMessage || context.scheduledMessage.status !== "pending") {
        throw new Error("That scheduled message is unavailable or has already started.");
      }
    }
    if (action.type === "custom_command_save") {
      if (action.channelId) {
        const commandChannel = await fetchOptional(guild.channels.fetch(action.channelId));
        if (!commandChannel?.isTextBased() || !commandChannel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
          throw new Error("The bot cannot send responses to the configured command channel.");
        }
      }
    }
    if (action.type === "custom_command_delete" && !store.getCustomCommand(guild.id, action.commandName)) {
      throw new Error("That custom command does not exist in this server.");
    }
    if (action.type === "guild_setting") {
      const parsedSetting = settingValueSchemas[action.setting].safeParse(action.value);
      if (!parsedSetting.success) throw new Error(`Invalid ${action.setting} settings: ${parsedSetting.error.issues.map((issue) => issue.message).join("; ")}`);
      context.settingValue = parsedSetting.data;
      const value = parsedSetting.data;
      const checkChannel = async (channelId, { embeds = false } = {}) => {
        if (!channelId) return null;
        const configured = await fetchOptional(guild.channels.fetch(channelId));
        if (!configured?.isTextBased() || !configured.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages) ||
          (embeds && !configured.permissionsFor(bot)?.has(PermissionFlagsBits.EmbedLinks))) {
          throw new Error("A configured message channel is missing or the bot lacks the required channel permissions.");
        }
        return configured;
      };
      const checkRole = async (roleId, { assignable = false } = {}) => {
        if (!roleId) return null;
        const configured = await guild.roles.fetch(roleId);
        if (!configured || configured.id === guild.id) throw new Error("A configured role was not found in this server.");
        if (assignable && (configured.managed || configured.permissions.has(PermissionFlagsBits.Administrator))) {
          throw new Error("Managed and administrator roles cannot be assigned by these features.");
        }
        if (assignable && (!hasPermission(bot, PermissionFlagsBits.ManageRoles) ||
          bot.roles.highest.comparePositionTo(configured) <= 0 ||
          (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(configured) <= 0))) {
          throw new Error("The bot and operator must have Manage Roles and be above the configured role.");
        }
        return configured;
      };
      if (action.setting === "welcome") {
        if (value.enabled && !value.channelId) throw new Error("Choose a welcome channel before enabling welcome messages.");
        context.settingChannel = await checkChannel(value.channelId, { embeds: Boolean(value.imageUrl) });
        context.settingRole = await checkRole(value.autoRoleId, { assignable: true });
      } else if (action.setting === "verification") {
        if (value.enabled && (!value.channelId || !value.roleId)) throw new Error("Choose a verification channel and role before enabling verification.");
        context.settingChannel = await checkChannel(value.channelId);
        context.settingRole = await checkRole(value.roleId, { assignable: true });
      } else if (action.setting === "tickets") {
        if (value.enabled && (!value.categoryId || !value.panelChannelId)) throw new Error("Choose a ticket category and panel channel before enabling tickets.");
        const category = value.categoryId ? await fetchOptional(guild.channels.fetch(value.categoryId)) : null;
        if (value.categoryId && category?.type !== ChannelType.GuildCategory) throw new Error("Ticket categories must reference a server category.");
        context.settingChannel = await checkChannel(value.panelChannelId, { embeds: true });
        if (value.supportRoleId && !await checkRole(value.supportRoleId)) throw new Error("The configured support role was not found.");
        if (value.enabled && !hasPermission(bot, PermissionFlagsBits.ManageChannels)) throw new Error("The bot needs Manage Channels to create private ticket channels.");
      } else if (action.setting === "suggestions") {
        if (value.enabled && !value.channelId) throw new Error("Choose a suggestions channel before enabling suggestions.");
        context.settingChannel = await checkChannel(value.channelId, { embeds: true });
      } else if (action.setting === "notifications") {
        context.settingChannel = await checkChannel(value.alertChannelId);
      }
      context.target.settings = action.setting;
    }
    if (["ticket_panel_post", "verification_panel_post"].includes(action.type)) {
      const setting = action.type === "ticket_panel_post" ? "tickets" : "verification";
      const value = store.getGuildSetting(guild.id, setting);
      if (!value?.enabled) throw new Error(`Enable and configure ${setting} before posting its panel.`);
      const channelId = action.type === "ticket_panel_post" ? value.panelChannelId : value.channelId;
      context.channel = await fetchOptional(guild.channels.fetch(channelId));
      if (!context.channel?.isTextBased() || !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The bot cannot post the configured panel channel.");
      }
      if (action.type === "ticket_panel_post" && !context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.EmbedLinks)) {
        throw new Error("The bot needs Embed Links permission to post the ticket panel.");
      }
      context.target.channel = context.channel.name;
      if (action.type === "ticket_panel_post") context.panelSettings = value;
    }
    if (action.type === "unban") {
      const ban = await fetchOptional(guild.bans.fetch(action.userId));
      if (!ban) throw new Error("That user is not currently banned from this server.");
      context.ban = ban;
    }
    if (["create_channel", "rename_channel", "delete_channel", "lock_channel", "unlock_channel", "channel_permissions", "close_all_text_channels", "reopen_all_text_channels"].includes(action.type) && !hasPermission(bot, PermissionFlagsBits.ManageChannels)) {
      throw new Error("The bot needs Manage Channels permission.");
    }
    if (["create_role", "edit_role", "assign_role", "remove_role", "bulk_role", "delete_role"].includes(action.type) && !hasPermission(bot, PermissionFlagsBits.ManageRoles)) {
      throw new Error("The bot needs Manage Roles permission.");
    }
    if (["assign_role", "remove_role", "bulk_role", "delete_role"].includes(action.type)) {
      context.role = await guild.roles.fetch(action.roleId);
      if (!context.role || context.role.managed || context.role.id === guild.id) throw new Error("This role cannot be changed.");
      if (context.role.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Administrator roles are protected from assignment changes.");
      if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(context.role) <= 0) {
        throw new Error("Your highest role must be above the selected role.");
      }
      if (bot.roles.highest.comparePositionTo(context.role) <= 0) throw new Error("The bot's highest role must be above the selected role.");
      context.target.role = context.role.name;
    }
    if (action.type === "bulk_role") {
      const candidates = action.scope === "all"
        ? [...(await guild.members.fetch()).values()]
        : await Promise.all(action.memberIds.map(async (memberId) => {
          const found = await fetchOptional(guild.members.fetch(memberId));
          if (!found) throw new Error(`Selected member ${memberId} is no longer in this server.`);
          return found;
        }));
      const eligible = [];
      let protectedCount = 0;
      for (const candidate of candidates) {
        const alreadyHasRole = candidate.roles.cache.has(context.role.id);
        const protectedMember = candidate.id === guild.ownerId ||
          candidate.permissions.has(PermissionFlagsBits.Administrator) ||
          (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(candidate.roles.highest) <= 0) ||
          bot.roles.highest.comparePositionTo(candidate.roles.highest) <= 0;
        if (protectedMember || (action.operation === "assign" ? alreadyHasRole : !alreadyHasRole)) {
          protectedCount += 1;
          continue;
        }
        eligible.push(candidate);
      }
      if (eligible.length === 0) throw new Error("No eligible members would be affected by this role operation.");
      context.bulkMembers = eligible;
      context.target.affectedCount = eligible.length;
      context.target.protectedCount = protectedCount;
    }
    if (action.type === "delete_role") {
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
      if (action.targetType === "role" && context.overwriteTarget.permissions.has(PermissionFlagsBits.Administrator)) {
        throw new Error("Administrator roles are protected from channel permission changes.");
      }
      if (action.targetType === "member" && context.overwriteTarget.permissions.has(PermissionFlagsBits.Administrator)) {
        throw new Error("Administrator accounts are protected from channel permission changes.");
      }
      const targetRole = action.targetType === "role" ? context.overwriteTarget : context.overwriteTarget.roles.highest;
      if (targetRole.id !== guild.id && actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(targetRole) <= 0) {
        throw new Error("Your highest role must be above the permission target.");
      }
      if (targetRole.id !== guild.id && bot.roles.highest.comparePositionTo(targetRole) <= 0) {
        throw new Error("The bot's highest role must be above the permission target.");
      }
      if (action.targetType === "member" && context.overwriteTarget.id === guild.ownerId) {
        throw new Error("Channel permissions cannot be changed for the server owner.");
      }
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
      if (action.type === "lock_channel") {
        if (!TEXT_CHANNEL_TYPES.has(context.channel.type)) throw new Error("Only text channels can be locked.");
        const overwrite = context.channel.permissionOverwrites.cache.get(guild.id);
        context.lockdownRow = {
          channelId: context.channel.id,
          allow: (overwrite?.allow ?? new PermissionsBitField()).bitfield.toString(),
          deny: (overwrite?.deny ?? new PermissionsBitField()).bitfield.toString()
        };
        if (!context.channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageChannels)) {
          throw new Error("The bot cannot manage permissions in this channel.");
        }
      }
      if (action.type === "unlock_channel" && !store.getLockdown(guild.id).some((row) => row.channel_id === context.channel.id)) {
        throw new Error("No saved sending permission is available to restore for this channel.");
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
      case "remove_timeout": {
        await member.timeout(null, reason);
        const updated = await guild.members.fetch(member.id);
        return { memberId: member.id, verified: !updated.communicationDisabledUntil };
      }
      case "dm": {
        const sent = await member.send({ content: action.message, allowedMentions: { parse: [] } });
        return { recipientId: member.id, messageId: sent.id, verified: true };
      }
      case "announcement": {
        const embed = action.embed ? new EmbedBuilder()
          .setColor(action.embed.color ?? 0xc8a75e)
          .setTitle(action.embed.title || null)
          .setDescription(action.embed.description || null) : null;
        const attachments = await Promise.all((prepared.attachments ?? []).map(async (file) => {
          const { content } = await fileCenter.readAttachment(guild.id, file.id);
          return new AttachmentBuilder(content, { name: file.filename });
        }));
        const sent = await channel.send({
          ...(action.message ? { content: action.message } : {}),
          ...(embed ? { embeds: [embed] } : {}),
          ...(attachments.length ? { files: attachments } : {}),
          allowedMentions: { parse: [] }
        });
        return { channelId: channel.id, messageId: sent.id, verified: true };
      }
      case "suggestion_submit": {
        const embed = new EmbedBuilder().setColor(0xc8a75e).setTitle("Community suggestion").setDescription(action.message)
          .setFooter({ text: prepared.suggestionAnonymous ? "Anonymous suggestion" : `Submitted by ${actor.user.tag}` });
        const sent = await channel.send({
          embeds: [embed], allowedMentions: { parse: [] }
        });
        await sent.react("👍");
        await sent.react("👎");
        return { channelId: channel.id, messageId: sent.id, verified: true };
      }
      case "delete_file": {
        await fileCenter.delete(guild.id, action.fileId);
        return { fileId: action.fileId, verified: fileCenter.find(guild.id, action.fileId) === undefined };
      }
      case "schedule_message": {
        const scheduleId = store.addScheduledMessage({
          guildId: guild.id, actorId: actor.id, channelId: action.channelId,
          message: action.message, scheduledAt: Date.parse(action.scheduledAt)
        });
        return { scheduleId, scheduledAt: action.scheduledAt, verified: true };
      }
      case "cancel_scheduled_message": {
        const cancelled = store.cancelScheduledMessage(guild.id, action.scheduleId);
        return { scheduleId: action.scheduleId, verified: cancelled.changes === 1 };
      }
      case "custom_command_save": {
        store.saveCustomCommand({
          guildId: guild.id, actorId: actor.id, commandName: action.commandName,
          channelId: action.channelId, response: action.response
        });
        return { commandName: action.commandName, verified: Boolean(store.getCustomCommand(guild.id, action.commandName)) };
      }
      case "custom_command_delete": {
        const deleted = store.deleteCustomCommand(guild.id, action.commandName);
        return { commandName: action.commandName, verified: deleted.changes === 1 };
      }
      case "guild_setting": {
        store.saveGuildSetting(guild.id, action.setting, prepared.settingValue);
        const saved = store.getGuildSetting(guild.id, action.setting);
        return {
          setting: action.setting,
          enabled: saved?.enabled ?? true,
          verified: JSON.stringify(saved) === JSON.stringify(prepared.settingValue)
        };
      }
      case "ticket_panel_post": {
        const settings = prepared.panelSettings;
        const sent = await channel.send({
          embeds: [new EmbedBuilder().setColor(0xc8a75e).setTitle(settings.title).setDescription(settings.description)],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("joker:ticket:open").setLabel("Open a ticket").setStyle(ButtonStyle.Primary)
          )],
          allowedMentions: { parse: [] }
        });
        return { channelId: channel.id, messageId: sent.id, verified: true };
      }
      case "verification_panel_post": {
        const settings = store.getGuildSetting(guild.id, "verification");
        const sent = await channel.send({
          content: settings.prompt || "Select verify to receive the server member role.",
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("joker:verification:confirm").setLabel("Verify").setStyle(ButtonStyle.Success)
          )],
          allowedMentions: { parse: [] }
        });
        return { channelId: channel.id, messageId: sent.id, verified: true };
      }
      case "create_channel": {
        const type = { text: ChannelType.GuildText, voice: ChannelType.GuildVoice, category: ChannelType.GuildCategory }[action.channelType];
        const parent = action.parentId ? await guild.channels.fetch(action.parentId) : null;
        if (action.parentId && (!parent || parent.type !== ChannelType.GuildCategory)) throw new Error("The selected parent is not a category in this server.");
        const created = await guild.channels.create({ name: action.channelName, type, topic: action.topic, ...(parent ? { parent } : {}) });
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
      case "lock_channel": {
        store.saveLockdown(guild.id, [prepared.lockdownRow]);
        await channel.permissionOverwrites.edit(guild.id, { SendMessages: false }, { reason });
        const updated = channel.permissionOverwrites.cache.get(guild.id);
        return { channelId: channel.id, verified: Boolean(updated?.deny.has(PermissionFlagsBits.SendMessages)) };
      }
      case "unlock_channel": {
        const saved = store.getLockdown(guild.id).find((row) => row.channel_id === channel.id);
        if (!saved) throw new Error("No saved channel permissions are available for this channel.");
        const allow = BigInt(saved.allow_bits);
        const deny = BigInt(saved.deny_bits);
        await channel.permissionOverwrites.edit(guild.id, {
          SendMessages: (allow & BigInt(PermissionFlagsBits.SendMessages)) !== 0n ? true
            : (deny & BigInt(PermissionFlagsBits.SendMessages)) !== 0n ? false : null
        }, { reason });
        store.clearLockdown(guild.id, channel.id);
        return { channelId: channel.id, verified: true };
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
      case "delete_role": {
        const roleId = role.id;
        await role.delete(reason);
        return { roleId, verified: !(await fetchOptional(guild.roles.fetch(roleId))) };
      }
      case "bulk_role":
        return startBulkRoleOperation(prepared);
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
      if (result.operationId) return { result, summary: prepared.summary };
      store.logAction({
        guildId: guild.id, actorId, action: input.type,
        target: prepared.summary, outcome: result.verified ? "success" : "unverified",
        detail: result
      });
      if (!result.verified) throw new Error("Discord returned without confirming the requested change.");
      return { result, summary: prepared.summary };
    },
    getOperation(operationId, guildId, actorId) {
      const operation = operations.get(operationId);
      if (!operation || operation.guildId !== guildId || operation.actorId !== actorId) return null;
      return { ...operation };
    },
    requiredPermissions
  };

  function startBulkRoleOperation(prepared) {
    const operationId = randomUUID();
    const operation = {
      operationId, guildId: prepared.guild.id, actorId: prepared.actor.id,
      status: "running", total: prepared.bulkMembers.length, completed: 0,
      succeeded: 0, failed: 0, protectedCount: prepared.target.protectedCount,
      failedMemberIds: [], startedAt: new Date().toISOString()
    };
    operations.set(operationId, operation);
    if (operations.size > 200) operations.delete(operations.keys().next().value);
    void (async () => {
      for (const candidate of prepared.bulkMembers) {
        try {
          if (prepared.action.operation === "assign") await candidate.roles.add(prepared.role, DEFAULT_REASON);
          else await candidate.roles.remove(prepared.role, DEFAULT_REASON);
          const updated = await prepared.guild.members.fetch(candidate.id);
          const changed = updated.roles.cache.has(prepared.role.id) === (prepared.action.operation === "assign");
          if (changed) operation.succeeded += 1;
          else {
            operation.failed += 1;
            if (operation.failedMemberIds.length < 20) operation.failedMemberIds.push(candidate.id);
          }
        } catch {
          operation.failed += 1;
          if (operation.failedMemberIds.length < 20) operation.failedMemberIds.push(candidate.id);
        }
        operation.completed += 1;
      }
      operation.status = operation.failed === 0 ? "completed" : operation.succeeded === 0 ? "failed" : "completed_with_errors";
      operation.finishedAt = new Date().toISOString();
      store.logAction({
        guildId: operation.guildId, actorId: operation.actorId, action: "bulk_role",
        target: prepared.summary, outcome: operation.failed === 0 ? "success" : operation.succeeded ? "partial" : "failed",
        detail: { ...operation }
      });
    })().catch((error) => {
      operation.status = "failed";
      operation.error = error.message.slice(0, 300);
      operation.finishedAt = new Date().toISOString();
      store.logAction({
        guildId: operation.guildId, actorId: operation.actorId, action: "bulk_role",
        target: prepared.summary, outcome: "failed", detail: { ...operation }
      });
    });
    return { operationId, status: operation.status, total: operation.total, protectedCount: operation.protectedCount, verified: true };
  }
}
