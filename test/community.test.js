import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Events, PermissionFlagsBits } from "discord.js";
import { attachCommunityHandlers } from "../server/community.js";

function communityFixture(settings) {
  const client = new EventEmitter();
  const events = [];
  const guildSettings = new Map(Object.entries(settings));
  const store = {
    getGuildSetting: (_guildId, key) => guildSettings.get(key),
    logAction: (entry) => events.push(entry),
    logEvent: (entry) => events.push(entry)
  };
  attachCommunityHandlers(client, store);
  return { client, events };
}

test("welcome handler sends configured text and HTTPS image only when enabled", async () => {
  const { client, events } = communityFixture({
    welcome: {
      enabled: true, channelId: "channel-1", template: "Welcome {user} to {server} ({memberCount})!",
      imageUrl: "https://example.test/welcome.png", autoRoleId: ""
    }
  });
  let payload;
  const channel = { isTextBased: () => true, send: async (value) => { payload = value; } };
  const guild = {
    id: "guild-1", name: "Joker", memberCount: 12,
    channels: { fetch: async () => channel },
    members: { fetchMe: async () => ({}) }
  };
  client.emit(Events.GuildMemberAdd, {
    id: "member-1", guild, user: { id: "member-1", createdAt: new Date(), tag: "user#1" },
    roles: { add: async () => {} }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(payload.content, "Welcome <@member-1> to Joker (12)!");
  assert.deepEqual(payload.allowedMentions, { parse: [], users: ["member-1"] });
  assert.equal(payload.embeds[0].data.image.url, "https://example.test/welcome.png");
  assert.equal(events[0].action, "welcome_message");
});

test("ticket button creates a private category channel and records the result", async () => {
  const { client, events } = communityFixture({
    tickets: {
      enabled: true, categoryId: "category-1", supportRoleId: "support-1",
      panelChannelId: "panel-1", title: "Support", description: "Help is on the way."
    }
  });
  let created;
  const category = { id: "category-1", type: 4 };
  const bot = {
    id: "bot-1",
    permissions: { has: (permission) => permission === PermissionFlagsBits.ManageChannels }
  };
  const guild = {
    id: "guild-1",
    channels: {
      cache: { find: () => undefined },
      fetch: async () => category,
      create: async (options) => {
        created = options;
        return { id: "ticket-1", name: options.name, send: async () => ({ id: "ticket-message" }) };
      }
    },
    members: { fetchMe: async () => bot },
    roles: { fetch: async (id) => ({ id }) }
  };
  const interaction = {
    customId: "joker:ticket:open", guild, channelId: "panel-1", user: { id: "member-1", username: "member" },
    isButton: () => true, reply: async (payload) => { interaction.replyPayload = payload; }
  };
  client.emit(Events.InteractionCreate, interaction);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(created.parent, category);
  assert.equal(created.topic, "joker-ticket:member-1");
  assert.equal(created.permissionOverwrites.find((item) => item.id === "guild-1").deny.includes(PermissionFlagsBits.ViewChannel), true);
  assert.equal(created.permissionOverwrites.find((item) => item.id === "member-1").allow.includes(PermissionFlagsBits.SendMessages), true);
  assert.equal(interaction.replyPayload.ephemeral, true);
  assert.equal(events[0].action, "ticket_open");
});
