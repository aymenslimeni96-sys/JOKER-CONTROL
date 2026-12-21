import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  EmbedBuilder, Events, PermissionFlagsBits
} from "discord.js";

const EMPTY_MENTIONS = { parse: [] };

export function attachCommunityHandlers(client, store) {
  const commandBuckets = new Map();
  const onMemberAdd = async (member) => {
    const welcome = store.getGuildSetting(member.guild.id, "welcome");
    if (!welcome?.enabled) return;
    if (welcome.autoRoleId) {
      try {
        const role = await member.guild.roles.fetch(welcome.autoRoleId);
        const bot = await member.guild.members.fetchMe();
        if (role && !role.managed && !role.permissions.has(PermissionFlagsBits.Administrator) &&
          bot.permissions.has(PermissionFlagsBits.ManageRoles) && bot.roles.highest.comparePositionTo(role) > 0) {
          await member.roles.add(role, "INFINOX welcome auto-role");
        } else {
          store.logEvent({
            guildId: member.guild.id, moduleId: "welcome", severity: "error",
            summary: "Welcome auto-role could not be assigned", detail: { userId: member.id }
          });
        }
      } catch (error) {
        store.logEvent({
          guildId: member.guild.id, moduleId: "welcome", severity: "error",
          summary: "Welcome auto-role assignment failed", detail: { userId: member.id, error: error.message.slice(0, 200) }
        });
      }
    }
    if (!welcome.channelId) return;
    try {
      const channel = await member.guild.channels.fetch(welcome.channelId);
      if (!channel?.isTextBased()) throw new Error("Configured welcome channel is missing.");
      const content = (welcome.template || "Welcome {user} to {server}!")
        .replaceAll("{user}", `<@${member.id}>`)
        .replaceAll("{server}", member.guild.name)
        .replaceAll("{memberCount}", String(member.guild.memberCount));
      const embed = new EmbedBuilder().setColor(0xc8a75e);
      if (welcome.imageUrl) embed.setImage(welcome.imageUrl);
      await channel.send({
        content, ...(welcome.imageUrl ? { embeds: [embed] } : {}),
        allowedMentions: { parse: [], users: [member.id] }
      });
      store.logAction({
        guildId: member.guild.id, actorId: member.id, action: "welcome_message",
        target: `#${channel.name}`, outcome: "success", detail: { userId: member.id }
      });
    } catch (error) {
      store.logEvent({
        guildId: member.guild.id, moduleId: "welcome", severity: "error",
        summary: "Welcome message delivery failed", detail: { userId: member.id, error: error.message.slice(0, 200) }
      });
    }
  };

  const onInteraction = async (interaction) => {
    if (!interaction.isButton() || !interaction.guild) return;
    try {
      if (interaction.customId === "joker:verification:confirm") {
        const config = store.getGuildSetting(interaction.guild.id, "verification");
        if (!config?.enabled || !config.roleId) throw new Error("Verification is not enabled for this server.");
        if (interaction.channelId !== config.channelId) throw new Error("Use the configured verification channel.");
        const [member, role, bot] = await Promise.all([
          interaction.guild.members.fetch(interaction.user.id),
          interaction.guild.roles.fetch(config.roleId),
          interaction.guild.members.fetchMe()
        ]);
        if (!role || role.managed || role.permissions.has(PermissionFlagsBits.Administrator)) {
          throw new Error("The configured verification role is unavailable or protected.");
        }
        if (!bot.permissions.has(PermissionFlagsBits.ManageRoles) || bot.roles.highest.comparePositionTo(role) <= 0) {
          throw new Error("The bot cannot safely assign the configured verification role.");
        }
        await member.roles.add(role, "INFINOX verification");
        await interaction.reply({ content: `Verified. The ${role.name} role was assigned.`, ephemeral: true });
        store.logAction({
          guildId: interaction.guild.id, actorId: interaction.user.id, action: "verification",
          target: role.name, outcome: "success", detail: { roleId: role.id }
        });
        return;
      }

      if (interaction.customId === "joker:ticket:open") {
        const config = store.getGuildSetting(interaction.guild.id, "tickets");
        if (!config?.enabled || !config.categoryId) throw new Error("The ticket system is not enabled.");
        if (interaction.channelId !== config.panelChannelId) throw new Error("Use the configured ticket panel.");
        const existing = interaction.guild.channels.cache.find((channel) => channel.topic === `joker-ticket:${interaction.user.id}`);
        if (existing) {
          await interaction.reply({ content: `You already have an open ticket: ${existing}`, ephemeral: true });
          return;
        }
        const category = await interaction.guild.channels.fetch(config.categoryId);
        if (!category || category.type !== ChannelType.GuildCategory) throw new Error("The ticket category is unavailable.");
        const bot = await interaction.guild.members.fetchMe();
        if (!bot.permissions.has(PermissionFlagsBits.ManageChannels)) throw new Error("The bot needs Manage Channels to open tickets.");
        const overwrites = [
          { id: interaction.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          { id: bot.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] }
        ];
        if (config.supportRoleId) {
          const supportRole = await interaction.guild.roles.fetch(config.supportRoleId);
          if (!supportRole) throw new Error("The configured support role no longer exists.");
          overwrites.push({
            id: supportRole.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory]
          });
        }
        const channel = await interaction.guild.channels.create({
          name: `ticket-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 90),
          type: ChannelType.GuildText, parent: category, topic: `joker-ticket:${interaction.user.id}`,
          permissionOverwrites: overwrites, reason: `Ticket opened by ${interaction.user.id}`
        });
        await channel.send({
          content: `<@${interaction.user.id}>`,
          embeds: [new EmbedBuilder().setColor(0xc8a75e).setTitle("Support ticket").setDescription(config.description || "A support team member will be with you shortly.")],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("joker:ticket:close").setLabel("Close ticket").setStyle(ButtonStyle.Danger)
          )],
          allowedMentions: { parse: [], users: [interaction.user.id] }
        });
        await interaction.reply({ content: `Your ticket is open: ${channel}`, ephemeral: true });
        store.logAction({
          guildId: interaction.guild.id, actorId: interaction.user.id, action: "ticket_open",
          target: `#${channel.name}`, outcome: "success", detail: { channelId: channel.id }
        });
        return;
      }

      if (interaction.customId === "joker:ticket:close") {
        const channel = interaction.channel;
        const ownerId = channel?.topic?.match(/^joker-ticket:(\d{17,20})$/)?.[1];
        if (!ownerId) throw new Error("This is not an active INFINOX ticket.");
        const config = store.getGuildSetting(interaction.guild.id, "tickets");
        const member = await interaction.guild.members.fetch(interaction.user.id);
        const isSupport = config?.supportRoleId && member.roles.cache.has(config.supportRoleId);
        const canManage = member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.Administrator);
        if (interaction.user.id !== ownerId && !isSupport && !canManage) {
          throw new Error("Only the ticket opener, support team, or server administrators can close this ticket.");
        }
        await interaction.deferReply({ ephemeral: true });
        const rows = [];
        let before;
        for (let page = 0; page < 10; page += 1) {
          const messages = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
          if (!messages.size) break;
          rows.push(...messages.values());
          before = messages.last().id;
          if (messages.size < 100) break;
        }
        rows.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
        const transcript = rows.map((message) =>
          `[${timestampFrom(message.createdAt)}] ${message.author.tag}: ${message.content || "[no text]"}`
        ).join("\n").slice(0, 1_500_000);
        await channel.send({
          content: "Ticket transcript (up to 1,000 most recent messages):",
          files: [new AttachmentBuilder(Buffer.from(transcript || "No messages.", "utf8"), {
            name: `transcript-${channel.id}.txt`
          })]
        });
        await channel.permissionOverwrites.edit(ownerId, {
          SendMessages: false, ViewChannel: true, ReadMessageHistory: true
        });
        await channel.setTopic(`joker-ticket-closed:${ownerId}`);
        await channel.setName(`closed-${channel.name}`.slice(0, 100));
        await interaction.editReply({ content: "Ticket closed and transcript attached to this channel." });
        store.logAction({
          guildId: interaction.guild.id, actorId: interaction.user.id, action: "ticket_close",
          target: `#${channel.name}`, outcome: "success",
          detail: { channelId: channel.id, transcriptMessages: rows.length }
        });
      }
    } catch (error) {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: error.message }).catch(() => {});
      } else {
        await interaction.reply({ content: error.message, ephemeral: true }).catch(() => {});
      }
      if (interaction.guild) {
        store.logAction({
          guildId: interaction.guild.id, actorId: interaction.user.id, action: "community_interaction",
          target: interaction.customId, outcome: "failed", detail: { error: error.message.slice(0, 300) }
        });
      }
    }
  };

  const onMessage = async (message) => {
    if (!message.guild || message.author.bot) return;
    const match = /^!([a-z0-9_-]{2,32})$/i.exec(message.content.trim());
    if (!match) return;
    const name = match[1].toLowerCase();
    const command = store.getCustomCommand(message.guild.id, name);
    if (!command) return;
    const now = Date.now();
    const bucketKey = `${message.guild.id}:${message.author.id}`;
    const recent = (commandBuckets.get(bucketKey) ?? []).filter((time) => now - time < 60_000);
    if (recent.length >= 5) return;
    recent.push(now);
    commandBuckets.set(bucketKey, recent);
    if (commandBuckets.size > 10_000) {
      for (const [key, times] of commandBuckets) {
        if (times.every((time) => now - time >= 60_000)) commandBuckets.delete(key);
      }
    }
    try {
      const channel = command.channel_id
        ? await message.guild.channels.fetch(command.channel_id)
        : message.channel;
      if (!channel?.isTextBased() || !channel.permissionsFor(message.guild.members.me)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The configured response channel is unavailable or the bot cannot send there.");
      }
      const sent = await channel.send({ content: command.response, allowedMentions: EMPTY_MENTIONS });
      store.logAction({
        guildId: message.guild.id, actorId: message.author.id, action: "custom_command_execute",
        target: `!${name}`, outcome: "success",
        detail: { triggerMessageId: message.id, responseMessageId: sent.id }
      });
    } catch (error) {
      store.logAction({
        guildId: message.guild.id, actorId: message.author.id, action: "custom_command_execute",
        target: `!${name}`, outcome: "failed", detail: { error: error.message.slice(0, 200) }
      });
    }
  };

  client.on(Events.GuildMemberAdd, onMemberAdd);
  client.on(Events.InteractionCreate, onInteraction);
  client.on(Events.MessageCreate, onMessage);
  return () => {
    client.off(Events.GuildMemberAdd, onMemberAdd);
    client.off(Events.InteractionCreate, onInteraction);
    client.off(Events.MessageCreate, onMessage);
  };
}

function timestampFrom(date) {
  return new Date(date).toISOString();
}
