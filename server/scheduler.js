import { PermissionFlagsBits } from "discord.js";

export async function deliverDueMessages({ client, store, now = Date.now() }) {
  if (!client.isReady()) return 0;
  const due = store.claimDueScheduledMessages(now);
  for (const scheduled of due) {
    let outcome = "sent";
    let errorDetail = null;
    try {
      const guild = client.guilds.cache.get(scheduled.guild_id);
      if (!guild) throw new Error("The bot is no longer in the scheduled server.");
      const [channel, bot] = await Promise.all([
        guild.channels.fetch(scheduled.channel_id),
        guild.members.fetchMe()
      ]);
      if (!channel?.isTextBased() || !channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages)) {
        throw new Error("The scheduled destination is unavailable or missing Send Messages permission.");
      }
      const sent = await channel.send({ content: scheduled.message, allowedMentions: { parse: [] } });
      store.finishScheduledMessage(scheduled.id, "sent");
      store.logAction({
        guildId: scheduled.guild_id, actorId: scheduled.actor_id,
        action: "scheduled_message_delivery", target: `#${channel.name}`,
        outcome: "success", detail: { scheduleId: scheduled.id, messageId: sent.id }
      });
    } catch (error) {
      outcome = "failed";
      errorDetail = error.message.slice(0, 300);
      store.finishScheduledMessage(scheduled.id, "failed", errorDetail);
      store.logAction({
        guildId: scheduled.guild_id, actorId: scheduled.actor_id,
        action: "scheduled_message_delivery", target: scheduled.channel_id,
        outcome, detail: { scheduleId: scheduled.id, error: errorDetail }
      });
    }
  }
  return due.length;
}
