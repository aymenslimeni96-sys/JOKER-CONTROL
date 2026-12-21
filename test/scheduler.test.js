import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import { deliverDueMessages } from "../server/scheduler.js";

test("due scheduled messages send through Discord, suppress mentions, and record outcomes", async () => {
  const scheduled = [
    { id: 1, guild_id: "guild-1", actor_id: "actor-1", channel_id: "channel-1", message: "@everyone update" }
  ];
  const logs = [];
  const store = {
    claimDueScheduledMessages: () => scheduled,
    finishScheduledMessage: (...args) => logs.push(["finish", ...args]),
    logAction: (entry) => logs.push(["action", entry])
  };
  const permissions = { has: (permission) => permission === PermissionFlagsBits.SendMessages };
  const channel = {
    name: "announcements", isTextBased: () => true, permissionsFor: () => permissions,
    send: async (payload) => {
      assert.deepEqual(payload.allowedMentions, { parse: [] });
      assert.equal(payload.content, "@everyone update");
      return { id: "message-1" };
    }
  };
  const guild = {
    channels: { fetch: async () => channel },
    members: { fetchMe: async () => ({ permissions }) }
  };
  const client = {
    isReady: () => true, guilds: { cache: new Map([["guild-1", guild]]) }
  };
  assert.equal(await deliverDueMessages({ client, store }), 1);
  assert.equal(logs[0][1], 1);
  assert.equal(logs[0][2], "sent");
  assert.equal(logs[1][1].outcome, "success");
});

test("scheduler reports missing channels as failed instead of claiming delivery", async () => {
  const logs = [];
  const store = {
    claimDueScheduledMessages: () => [{ id: 2, guild_id: "guild-1", actor_id: "actor-1", channel_id: "missing", message: "hello" }],
    finishScheduledMessage: (...args) => logs.push(["finish", ...args]),
    logAction: (entry) => logs.push(["action", entry])
  };
  const client = { isReady: () => true, guilds: { cache: new Map([["guild-1", { channels: { fetch: async () => null }, members: { fetchMe: async () => ({}) } }]]) } };
  assert.equal(await deliverDueMessages({ client, store }), 1);
  assert.equal(logs[0][2], "failed");
  assert.match(logs[0][3], /destination is unavailable/);
  assert.equal(logs[1][1].outcome, "failed");
});
