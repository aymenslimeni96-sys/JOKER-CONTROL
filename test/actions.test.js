import test from "node:test";
import assert from "node:assert/strict";
import { PermissionsBitField, PermissionFlagsBits } from "discord.js";
import { actionSchema, createActionService } from "../server/actions.js";

const BOT_ID = "100000000000000001";
const ACTOR_ID = "100000000000000002";
const TARGET_ID = "100000000000000003";
const OWNER_ID = "100000000000000004";

function role(position) {
  return {
    position,
    comparePositionTo(other) { return this.position - other.position; }
  };
}

function member(id, permissions, position, overrides = {}) {
  const cache = new Map();
  return {
    id, user: { id, tag: `user-${id}`, bot: false }, permissions: new PermissionsBitField(permissions),
    roles: {
      highest: role(position), cache,
      add: async (targetRole) => cache.set(targetRole.id, targetRole),
      remove: async (targetRole) => cache.delete(targetRole.id)
    }, ...overrides
  };
}

function setup({ actorPermissions = [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.BanMembers],
  targetPermissions = [], targetPosition = 1, actorPosition = 5, botPermissions = [PermissionFlagsBits.BanMembers, PermissionFlagsBits.ViewChannel],
  ownerId = OWNER_ID, rolePosition = 3, rolePermissions = [], fileCenter = null } = {}) {
  const actor = member(ACTOR_ID, actorPermissions, actorPosition);
  const bot = member(BOT_ID, botPermissions, 10);
  const target = member(TARGET_ID, targetPermissions, targetPosition);
  const members = new Map([[ACTOR_ID, actor], [BOT_ID, bot], [TARGET_ID, target]]);
  const selectedRole = {
    id: OWNER_ID, name: "helper", managed: false, permissions: new PermissionsBitField(rolePermissions),
    position: rolePosition, edit: async (properties) => ({ id: OWNER_ID, name: properties.name ?? "helper" })
  };
  const actionLogs = [];
  let savedLockdown = [];
  const moduleSettings = new Map();
  const guildSettings = new Map();
  const guild = {
    id: "200000000000000001", ownerId, client: { user: { id: BOT_ID } },
    members: { fetch: async (id) => {
      if (id === undefined) return new Map(members);
      if (!members.has(id)) throw Object.assign(new Error("not found"), { status: 404 });
      return members.get(id);
    } },
    roles: { fetch: async (id) => id === OWNER_ID ? selectedRole : null }
  };
  const store = {
    getLockdown: () => savedLockdown, latestBackup: () => null, logAction: (entry) => actionLogs.push(entry),
    getSetting: (_guildId, moduleId) => moduleSettings.get(moduleId),
    getGuildSetting: (_guildId, key) => guildSettings.get(key),
    saveGuildSetting: (_guildId, key, value) => guildSettings.set(key, value),
    saveSetting: (entry) => moduleSettings.set(entry.moduleId, {
      module_id: entry.moduleId, enabled: Number(entry.enabled),
      threshold_json: JSON.stringify(entry.threshold), action: entry.action
    }),
    saveLockdown: (guildId, entries) => { savedLockdown = entries.map((entry) => ({ guild_id: guildId, channel_id: entry.channelId, allow_bits: entry.allow, deny_bits: entry.deny })); },
    clearLockdown: () => { savedLockdown = []; }
  };
  const service = createActionService({ client: {}, store, monitor: { getAllStatus: () => [] }, fileCenter });
  return { service, guild, actor, bot, target, actionLogs, moduleSettings, guildSettings, store };
}

test("action schema rejects arbitrary Discord calls and unsafe role permissions", () => {
  assert.equal(actionSchema.safeParse({ type: "raw_api", endpoint: "/guilds" }).success, false);
  assert.equal(actionSchema.safeParse({ type: "ban", memberId: TARGET_ID, endpoint: "/bans" }).success, false);
  assert.equal(actionSchema.safeParse({ type: "create_role", roleName: "Admin", permissions: ["Administrator"] }).success, false);
});

test("every supported action has a strict validated parameter shape and a permission gate", async () => {
  const cases = [
    [{ type: "close_all_text_channels" }, PermissionFlagsBits.ManageChannels],
    [{ type: "reopen_all_text_channels" }, PermissionFlagsBits.ManageChannels],
    [{ type: "kick", memberId: TARGET_ID }, PermissionFlagsBits.KickMembers],
    [{ type: "ban", memberId: TARGET_ID }, PermissionFlagsBits.BanMembers],
    [{ type: "unban", userId: TARGET_ID }, PermissionFlagsBits.BanMembers],
    [{ type: "timeout", memberId: TARGET_ID, durationMinutes: 10 }, PermissionFlagsBits.ModerateMembers],
    [{ type: "remove_timeout", memberId: TARGET_ID }, PermissionFlagsBits.ModerateMembers],
    [{ type: "dm", memberId: TARGET_ID, message: "Hello" }, PermissionFlagsBits.ManageGuild],
    [{ type: "announcement", channelId: TARGET_ID, message: "Hello" }, PermissionFlagsBits.ManageGuild],
    [{ type: "create_channel", channelName: "news", channelType: "text" }, PermissionFlagsBits.ManageChannels],
    [{ type: "rename_channel", channelId: TARGET_ID, channelName: "updates" }, PermissionFlagsBits.ManageChannels],
    [{ type: "delete_channel", channelId: TARGET_ID }, PermissionFlagsBits.ManageChannels],
    [{ type: "create_role", roleName: "helper" }, PermissionFlagsBits.ManageRoles],
    [{ type: "edit_role", roleId: TARGET_ID, roleName: "helper" }, PermissionFlagsBits.ManageRoles],
    [{ type: "assign_role", memberId: TARGET_ID, roleId: OWNER_ID }, PermissionFlagsBits.ManageRoles],
    [{ type: "remove_role", memberId: TARGET_ID, roleId: OWNER_ID }, PermissionFlagsBits.ManageRoles],
    [{ type: "bulk_role", operation: "assign", roleId: OWNER_ID, scope: "all" }, PermissionFlagsBits.ManageRoles],
    [{ type: "delete_role", roleId: OWNER_ID }, PermissionFlagsBits.ManageRoles],
    [{ type: "lock_channel", channelId: TARGET_ID }, PermissionFlagsBits.ManageChannels],
    [{ type: "unlock_channel", channelId: TARGET_ID }, PermissionFlagsBits.ManageChannels],
    [{ type: "channel_permissions", channelId: TARGET_ID, targetId: OWNER_ID, targetType: "role", allow: ["ViewChannel"], deny: [] }, PermissionFlagsBits.ManageChannels],
    [{ type: "stats" }, PermissionFlagsBits.ManageGuild],
    [{ type: "search_members", query: "alice" }, PermissionFlagsBits.ManageGuild],
    [{ type: "security_scan" }, PermissionFlagsBits.ManageGuild],
    [{ type: "recent_actions" }, PermissionFlagsBits.ManageGuild],
    [{ type: "module_setting", moduleId: "anti_spam", enabled: true }, PermissionFlagsBits.ManageGuild],
    [{ type: "backup_create" }, PermissionFlagsBits.ManageGuild],
    [{ type: "backup_recover" }, PermissionFlagsBits.ManageGuild],
    [{ type: "guild_setting", setting: "welcome", value: { enabled: false, channelId: "", template: "Welcome!", imageUrl: "", autoRoleId: "" } }, PermissionFlagsBits.ManageGuild],
    [{ type: "ticket_panel_post" }, PermissionFlagsBits.ManageGuild],
    [{ type: "verification_panel_post" }, PermissionFlagsBits.ManageGuild],
    [{ type: "suggestion_submit", channelId: TARGET_ID, message: "Add more events" }, PermissionFlagsBits.ManageGuild]
  ];
  const restricted = setup({ actorPermissions: [PermissionFlagsBits.ViewChannel] });
  for (const [action, permission] of cases) {
    assert.equal(actionSchema.safeParse(action).success, true, action.type);
    assert.equal(restricted.service.requiredPermissions(action), permission, action.type);
    await assert.rejects(restricted.service.preview(restricted.guild, ACTOR_ID, action), /lacks the permission/, action.type);
  }
});

test("preview enforces operator permissions before any action runs", async () => {
  const { service, guild } = setup({ actorPermissions: [PermissionFlagsBits.ManageGuild] });
  await assert.rejects(
    service.preview(guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID }),
    /lacks the permission/
  );
});

test("moderation preview blocks the server owner and administrator accounts", async () => {
  const ownerSetup = setup({ ownerId: TARGET_ID });
  await assert.rejects(
    ownerSetup.service.preview(ownerSetup.guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID }),
    /server owner is protected/
  );
  const adminSetup = setup({ targetPermissions: [PermissionFlagsBits.Administrator] });
  await assert.rejects(
    adminSetup.service.preview(adminSetup.guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID }),
    /Administrator accounts are protected/
  );
});

test("moderation preview enforces both operator and bot role hierarchy", async () => {
  const operatorSetup = setup({ actorPosition: 1, targetPosition: 5 });
  await assert.rejects(
    operatorSetup.service.preview(operatorSetup.guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID }),
    /Your highest role/
  );
  const botSetup = setup({ botPermissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.BanMembers], actorPosition: 12, targetPosition: 11 });
  await assert.rejects(
    botSetup.service.preview(botSetup.guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID }),
    /bot's highest role/
  );
});

test("valid moderation preview names the resolved target and requires confirmation", async () => {
  const { service, guild } = setup();
  const preview = await service.preview(guild, ACTOR_ID, { type: "ban", memberId: TARGET_ID, reason: "spam" });
  assert.equal(preview.confirmationRequired, true);
  assert.match(preview.summary, /user-100000000000000003/);
});

test("DM execution uses Discord's real send API and records delivery", async () => {
  const { service, guild, target, actionLogs } = setup();
  target.send = async (payload) => {
    target.sentPayload = payload;
    return { id: "400000000000000001" };
  };
  const result = await service.execute(guild, ACTOR_ID, {
    type: "dm", memberId: TARGET_ID, message: "Hello"
  });
  assert.equal(result.result.verified, true);
  assert.equal(target.sentPayload.content, "Hello");
  assert.deepEqual(target.sentPayload.allowedMentions, { parse: [] });
  assert.equal(actionLogs[0].outcome, "success");
});

test("announcement execution sends only to the reviewed channel", async () => {
  const { service, guild, bot, actionLogs } = setup({ botPermissions: [PermissionFlagsBits.SendMessages] });
  const channel = {
    id: TARGET_ID, name: "announcements", isTextBased: () => true,
    permissionsFor: () => bot.permissions,
    send: async (payload) => { channel.payload = payload; return { id: "400000000000000002" }; }
  };
  guild.channels = { fetch: async (id) => id === TARGET_ID ? channel : null };
  const result = await service.execute(guild, ACTOR_ID, {
    type: "announcement", channelId: TARGET_ID, message: "Server update"
  });

  test("announcement embed payloads remain structured and mentions stay disabled", async () => {
    const { service, guild, bot } = setup({ botPermissions: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] });
    const channel = {
      id: TARGET_ID, name: "announcements", isTextBased: () => true,
      permissionsFor: () => bot.permissions,
      send: async (payload) => { channel.payload = payload; return { id: "400000000000000003" }; }
    };
    guild.channels = { fetch: async () => channel };
    const result = await service.execute(guild, ACTOR_ID, {
      type: "announcement", channelId: TARGET_ID, embed: { title: "Update", description: "Details", color: "#c8a75e" }
    });

    test("announcement preview validates server-owned APK attachments and applies conservative limits", async () => {
      const file = { id: "20000000-0000-4000-8000-000000000001", filename: "guide.apk", size_bytes: 32 };
      const fileCenter = {
        find: (_guildId, id) => id === file.id ? file : undefined,
        readAttachment: async () => ({ content: Buffer.from([0x50, 0x4b, 0x03, 0x04]), file })
      };
      const { service, guild, bot } = setup({
        botPermissions: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
        fileCenter
      });
      const channel = {
        id: TARGET_ID, name: "announcements", isTextBased: () => true,
        permissionsFor: () => bot.permissions,
        send: async (payload) => { channel.payload = payload; return { id: "400000000000000004" }; }
      };
      guild.channels = { fetch: async () => channel };
      const result = await service.execute(guild, ACTOR_ID, {
        type: "announcement", channelId: TARGET_ID, attachmentFileIds: [file.id]
      });
      assert.equal(result.result.verified, true);
      assert.equal(channel.payload.files.length, 1);
      await assert.rejects(service.preview(guild, ACTOR_ID, {
        type: "announcement", channelId: TARGET_ID, attachmentFileIds: ["20000000-0000-4000-8000-000000000002"]
      }), /no longer exists/);
    });
    assert.equal(result.result.verified, true);
    assert.equal(channel.payload.embeds[0].data.title, "Update");
    assert.deepEqual(channel.payload.allowedMentions, { parse: [] });
  });
  assert.equal(result.result.verified, true);
  assert.equal(channel.payload.content, "Server update");
  assert.equal(channel.payload.allowedMentions.parse.length, 0);
  assert.equal(actionLogs[0].target.includes("Server update"), false);
});

test("channel lockdown saves and restores the original everyone permission", async () => {
  const { service, guild, bot, actionLogs } = setup({
    actorPermissions: [PermissionFlagsBits.ManageChannels],
    botPermissions: [PermissionFlagsBits.ManageChannels]
  });
  let sendMessages;
  const channel = {
    id: TARGET_ID, name: "general", type: 0,
    permissionOverwrites: {
      cache: new Map([[guild.id, {
        allow: new PermissionsBitField([]), deny: new PermissionsBitField([])
      }]]),
      edit: async (_roleId, changes) => { sendMessages = changes.SendMessages; return { id: guild.id }; }
    },
    permissionsFor: () => bot.permissions
  };
  guild.channels = { cache: { values: () => [channel] }, fetch: async () => channel };
  const close = await service.execute(guild, ACTOR_ID, { type: "close_all_text_channels" });
  assert.equal(close.result.verified, true);
  assert.equal(sendMessages, false);
  const reopen = await service.execute(guild, ACTOR_ID, { type: "reopen_all_text_channels" });
  assert.equal(reopen.result.verified, true);
  assert.equal(sendMessages, null);
  assert.equal(actionLogs.length, 2);
});

test("module settings require confirmation and validate mitigation permissions", async () => {
  const { service, guild, moduleSettings, store, actionLogs } = setup();
  await assert.rejects(service.preview(guild, ACTOR_ID, {
    type: "module_setting", moduleId: "anti_spam", enabled: true, mitigation: "timeout"
  }), /Moderate Members/);
  store.saveSetting({
    guildId: guild.id, moduleId: "anti_spam", enabled: true,
    threshold: { count: 5 }, action: "timeout"
  });
  const disable = await service.preview(guild, ACTOR_ID, {
    type: "module_setting", moduleId: "anti_spam", enabled: false
  });
  assert.equal(disable.confirmationRequired, true);
  assert.equal(disable.action.mitigation, undefined);
  assert.equal(moduleSettings.get("anti_spam").enabled, 1);
  const result = await service.execute(guild, ACTOR_ID, disable.action);
  assert.equal(result.result.verified, true);
  assert.equal(moduleSettings.get("anti_spam").enabled, 0);
  assert.equal(actionLogs.at(-1).outcome, "success");
});

test("role changes enforce hierarchy and block administrator-role assignment or editing", async () => {
  const allowed = setup({
    actorPermissions: [PermissionFlagsBits.ManageRoles], botPermissions: [PermissionFlagsBits.ManageRoles]
  });

  test("bulk role previews count only eligible members and execution reports verified progress", async () => {
    const { service, guild, target, actionLogs } = setup({
      actorPermissions: [PermissionFlagsBits.ManageRoles],
      botPermissions: [PermissionFlagsBits.ManageRoles],
      targetPermissions: []
    });
    const action = { type: "bulk_role", operation: "assign", roleId: OWNER_ID, scope: "all" };
    const preview = await service.preview(guild, ACTOR_ID, action);
    assert.equal(preview.confirmationRequired, true);
    assert.match(preview.summary, /1 affected; 2 protected or unchanged/);

    const started = await service.execute(guild, ACTOR_ID, action);
    assert.equal(started.result.total, 1);
    let progress = service.getOperation(started.result.operationId, guild.id, ACTOR_ID);
    while (progress.status === "running") {
      await new Promise((resolve) => setTimeout(resolve, 0));
      progress = service.getOperation(started.result.operationId, guild.id, ACTOR_ID);
    }
    assert.equal(progress.status, "completed");
    assert.equal(progress.succeeded, 1);
    assert.equal(target.roles.cache.has(OWNER_ID), true);
    assert.equal(actionLogs.at(-1).outcome, "success");
    assert.equal(service.getOperation(started.result.operationId, guild.id, TARGET_ID), null);
  });

  test("bulk role actions exclude administrator accounts and reject elevated roles", async () => {
    const protectedSetup = setup({
      actorPermissions: [PermissionFlagsBits.ManageRoles],
      botPermissions: [PermissionFlagsBits.ManageRoles],
      targetPermissions: [PermissionFlagsBits.Administrator]
    });

    test("channel permission changes protect administrator roles and enforce target hierarchy", async () => {
      const adminRole = setup({
        actorPermissions: [PermissionFlagsBits.ManageChannels],
        botPermissions: [PermissionFlagsBits.ManageChannels],
        rolePermissions: [PermissionFlagsBits.Administrator]
      });
      adminRole.guild.channels = { fetch: async () => ({
        id: TARGET_ID, name: "general", permissionOverwrites: { edit: async () => ({ id: OWNER_ID }) }
      }) };
      await assert.rejects(adminRole.service.preview(adminRole.guild, ACTOR_ID, {
        type: "channel_permissions", channelId: TARGET_ID, targetId: OWNER_ID,
        targetType: "role", allow: ["ViewChannel"], deny: []
      }), /Administrator roles are protected/);
    });

    test("community settings are validated, previewed, saved, and audited", async () => {
      const { service, guild, guildSettings, actionLogs } = setup({
        actorPermissions: [PermissionFlagsBits.ManageGuild],
        botPermissions: [PermissionFlagsBits.ViewChannel]
      });
      const action = {
        type: "guild_setting", setting: "welcome",
        value: { enabled: false, channelId: "", template: "Welcome {user}", imageUrl: "", autoRoleId: "" }
      };
      const preview = await service.preview(guild, ACTOR_ID, action);
      assert.equal(preview.confirmationRequired, true);
      const result = await service.execute(guild, ACTOR_ID, action);
      assert.equal(result.result.verified, true);
      assert.deepEqual(guildSettings.get("welcome"), action.value);
      assert.equal(actionLogs.at(-1).outcome, "success");
      await assert.rejects(service.preview(guild, ACTOR_ID, {
        ...action, value: { enabled: true, channelId: "", template: "x", imageUrl: "http://invalid.test/image.png", autoRoleId: "" }
      }), /Invalid action.*HTTPS URL/);
    });
    await assert.rejects(protectedSetup.service.preview(protectedSetup.guild, ACTOR_ID, {
      type: "bulk_role", operation: "assign", roleId: OWNER_ID, scope: "selected", memberIds: [TARGET_ID]
    }), /No eligible members/);

    const elevatedSetup = setup({
      actorPermissions: [PermissionFlagsBits.ManageRoles],
      botPermissions: [PermissionFlagsBits.ManageRoles],
      rolePermissions: [PermissionFlagsBits.Administrator]
    });
    await assert.rejects(elevatedSetup.service.preview(elevatedSetup.guild, ACTOR_ID, {
      type: "bulk_role", operation: "assign", roleId: OWNER_ID, scope: "all"
    }), /Administrator roles are protected/);
  });
  assert.equal((await allowed.service.preview(allowed.guild, ACTOR_ID, { type: "edit_role", roleId: OWNER_ID, roleName: "helpers" })).confirmationRequired, true);

  const actorBelowRole = setup({
    actorPermissions: [PermissionFlagsBits.ManageRoles], botPermissions: [PermissionFlagsBits.ManageRoles], rolePosition: 6
  });
  await assert.rejects(
    actorBelowRole.service.preview(actorBelowRole.guild, ACTOR_ID, { type: "edit_role", roleId: OWNER_ID, roleName: "helpers" }),
    /Your highest role/
  );
  const administratorRole = setup({
    actorPermissions: [PermissionFlagsBits.ManageRoles], botPermissions: [PermissionFlagsBits.ManageRoles],
    rolePermissions: [PermissionFlagsBits.Administrator]
  });
  await assert.rejects(
    administratorRole.service.preview(administratorRole.guild, ACTOR_ID, { type: "assign_role", roleId: OWNER_ID, memberId: TARGET_ID }),
    /Administrator roles are protected/
  );
});
