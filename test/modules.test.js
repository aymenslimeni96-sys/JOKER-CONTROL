import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PermissionFlagsBits } from "discord.js";
import { SECURITY_MODULES, createSecurityMonitor, validateModuleSettings } from "../server/modules.js";

class FakeClient extends EventEmitter {
  constructor(intents = []) {
    super();
    this.options = { intents: { has: (intent) => intents.includes(intent) } };
    this.user = { id: "100000000000000001" };
  }
  isReady() { return true; }
  async emitAsync(event, ...args) {
    await Promise.all(this.listeners(event).map((handler) => handler(...args)));
  }
}

test("the security registry has 16 unique independently configurable modules", () => {
  assert.equal(SECURITY_MODULES.length, 16);
  assert.equal(new Set(SECURITY_MODULES.map((module) => module.id)).size, 16);
  assert.ok(SECURITY_MODULES.every((module) => module.events.length > 0));
});

test("module settings reject invalid thresholds and mitigation modes", () => {
  assert.equal(validateModuleSettings({ enabled: true, threshold: { count: 101 }, action: "alert" }).success, false);
  assert.equal(validateModuleSettings({ enabled: true, threshold: { count: 3 }, action: "execute_code" }).success, false);
  assert.equal(validateModuleSettings({ enabled: true, threshold: { count: 3, windowSeconds: 10, minAccountAgeDays: 7, maxMentions: 5, alertChannelId: "" }, action: "alert" }).success, true);
});

test("message events create persisted alerts and operational status reflects intents", async () => {
  const client = new FakeClient(["Guilds", "GuildMembers", "GuildMessages", "MessageContent", "GuildModeration", "GuildWebhooks", "GuildInvites"]);
  const logs = [];
  const settings = new Map([["anti_invite", {
    module_id: "anti_invite", enabled: 1, threshold_json: JSON.stringify({
      count: 1, windowSeconds: 20, minAccountAgeDays: 7, maxMentions: 5, alertChannelId: ""
    }), action: "alert"
  }]]);
  const store = {
    getSetting: (_guildId, moduleId) => settings.get(moduleId),
    logEvent: (entry) => logs.push(entry)
  };
  const monitor = createSecurityMonitor({ client, store });
  const guild = { id: "200000000000000001", members: { me: { permissions: new Set([PermissionFlagsBits.ViewAuditLog]) } } };
  const inviteModule = monitor.getStatus(guild, "anti_invite");
  assert.equal(inviteModule.operational, true);
  assert.doesNotThrow(() => JSON.stringify(monitor.getAllStatus(guild)));

  await client.emitAsync("messageCreate", {
    guild, author: { id: "300000000000000001", tag: "member#1", bot: false },
    content: "Join https://discord.gg/example",
    mentions: { users: { size: 0 }, roles: { size: 0 } },
    deletable: true, delete: async () => {}
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].moduleId, "anti_invite");
  monitor.close();
});

test("enabled modules are not labeled operational when a required intent is missing", () => {
  const client = new FakeClient(["Guilds", "GuildMessages", "MessageContent"]);
  const store = {
    getSetting: (_guildId, moduleId) => moduleId === "anti_invite" ? {
      module_id: moduleId, enabled: 1, threshold_json: "{}", action: "alert"
    } : undefined,
    logEvent: () => {}
  };
  const monitor = createSecurityMonitor({ client, store });
  const status = monitor.getStatus({ id: "200000000000000001", members: { me: { permissions: new Set() } } }, "anti_invite");
  assert.equal(status.operational, false);
  assert.deepEqual(status.missingIntents, ["GuildInvites"]);
  monitor.close();
});
