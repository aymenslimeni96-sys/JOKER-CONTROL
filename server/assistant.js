import { z } from "zod";
import { actionSchema } from "./actions.js";

const responseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), action: actionSchema }).strict(),
  z.object({ status: z.literal("clarify"), question: z.string().min(1).max(500) }).strict(),
  z.object({ status: z.literal("unsupported"), question: z.string().min(1).max(500) }).strict()
]);

const moduleNames = {
  "anti-nuke": "anti_nuke", "anti nuke": "anti_nuke", "anti-raid": "anti_raid",
  "anti-spam": "anti_spam", "anti-bot": "anti_bot", "anti-scam": "anti_scam", "anti-phishing": "anti_phishing",
  "anti-webhook": "anti_webhook", "anti-alt": "anti_alt", "anti-mass-ban": "anti_mass_ban",
  "anti-mass-kick": "anti_mass_kick", "channel guard": "channel_guard", "role guard": "role_guard",
  "permission guard": "permission_guard", "anti-invite": "anti_invite", "anti-mention": "anti_mention",
  "backup": "backup_recovery", "النسخ الاحتياطي": "backup_recovery",
  "raid": "anti_raid", "مكافحة السبام": "anti_spam", "منع السبام": "anti_spam",
  "مكافحة الغارات": "anti_raid"
};
const memberId = (input) => input.match(/<@!?(\d{17,20})>|(?<!\d)(\d{17,20})(?!\d)/)?.slice(1).find(Boolean);
const userMentionId = (input) => input.match(/<@!?(\d{17,20})>/)?.[1];
const channelId = (input) => input.match(/<#(\d{17,20})>/)?.[1];
const normalize = (input) => input.toLocaleLowerCase("en").normalize("NFKC");

export function interpretLocally(input) {
  const text = normalize(input);
  if (/\b(close|lock)\b.*\b(all|every)\b.*\b(text )?channels?\b|(?:اقفل|أقفل|اغلق|أغلق)\s*(?:كل|جميع)\s*(?:الرومات|القنوات)/i.test(text)) {
    return { status: "ready", action: { type: "close_all_text_channels" } };
  }
  if (/\b(open|reopen|unlock)\b.*\b(all|every)\b.*\b(text )?channels?\b|افتح\s*(?:كل|جميع)\s*(?:الرومات|القنوات)/i.test(text)) {
    return { status: "ready", action: { type: "reopen_all_text_channels" } };
  }
  if (/\b(stats|statistics|server info|server statistics)\b|احصائيات|إحصائيات|معلومات السيرفر/i.test(text)) {
    return { status: "ready", action: { type: "stats" } };
  }
  if (/\b(security scan|scan (the )?server|security status)\b|فحص.*(الأمان|الامن)|حالة الحماية/i.test(text)) {
    return { status: "ready", action: { type: "security_scan" } };
  }
  if (/\b(recent suspicious|recent security|security logs|recent actions)\b|اخر.*(الأحداث|الاحداث|الاجراءات)/i.test(text)) {
    return { status: "ready", action: { type: "recent_actions" } };
  }
  const moduleName = Object.keys(moduleNames).find((candidate) => text.includes(candidate));
  if (moduleName && /\b(enable|turn on|activate)\b|فعّل|تفعيل/i.test(text)) {
    return { status: "ready", action: { type: "module_setting", moduleId: moduleNames[moduleName], enabled: true } };
  }
  if (moduleName && /\b(disable|turn off|deactivate)\b|عطّل|تعطيل/i.test(text)) {
    return { status: "ready", action: { type: "module_setting", moduleId: moduleNames[moduleName], enabled: false } };
  }
  if (/\bunban\b|فك.*الحظر/i.test(text)) {
    const targetId = memberId(input);
    return targetId
      ? { status: "ready", action: { type: "unban", userId: targetId } }
      : { status: "clarify", question: "Please provide the exact Discord user ID to unban. / يرجى إرسال معرّف المستخدم." };
  }
  if (/\b(kick|ban|timeout|mute)\b|اطرد|حظر|باند|تايم ?اوت/i.test(text)) {
    const targetId = memberId(input);
    if (!targetId) return { status: "clarify", question: "Please select the exact member or provide their Discord mention/ID. / يرجى تحديد العضو أو إرسال منشن/معرّف Discord." };
    if (/\b(kick)\b|اطرد/i.test(text)) return { status: "ready", action: { type: "kick", memberId: targetId } };
    if (/\b(timeout|mute)\b|تايم ?اوت/i.test(text)) {
      const durationMinutes = Number(text.match(/(\d{1,5})\s*(?:m|min|minutes?|دقيقة|دقائق)/i)?.[1] ?? 10);
      return { status: "ready", action: { type: "timeout", memberId: targetId, durationMinutes } };
    }
    return { status: "ready", action: { type: "ban", memberId: targetId } };
  }
  const dm = input.match(/(?:send|message)\s+(?:a\s+)?(?:private\s+)?(?:dm|message)\s+to\s+<@!?(\d{17,20})>\s*[:,-]\s*([\s\S]+)/i)
    ?? input.match(/(?:ارسل|أرسل)\s+(?:رسالة خاصة)\s+(?:ل|إلى)\s*<@!?(\d{17,20})>\s*[:：-]\s*([\s\S]+)/i);
  if (dm) return { status: "ready", action: { type: "dm", memberId: dm[1], message: dm[2].trim() } };
  const announcement = input.match(/(?:announce|announcement|send\s+to)\s+<#(\d{17,20})>\s*[:,-]\s*([\s\S]+)/i)
    ?? input.match(/(?:اعلان|إعلان|انشر)\s+<#(\d{17,20})>\s*[:：-]\s*([\s\S]+)/i);
  if (announcement) return { status: "ready", action: { type: "announcement", channelId: announcement[1], message: announcement[2].trim() } };
  if (/\b(search|find)\s+(?:for\s+)?members?\b|ابحث.*عن.*عضو/i.test(text)) {
    const query = input.replace(/.*?\b(?:search|find)\s+(?:for\s+)?members?\s*/i, "").trim();
    return query.length >= 2
      ? { status: "ready", action: { type: "search_members", query: query.slice(0, 100) } }
      : { status: "clarify", question: "What username or display name should I search for? / ما اسم العضو الذي تريد البحث عنه؟" };
  }
  if (/\b(create|make)\s+(?:a\s+)?(text|voice|category)\s+channel\b|أنشئ.*قناة/i.test(text)) {
    const match = input.match(/\b(?:text|voice|category)\s+channel\s+(?:named|called)?\s*["“]?([\w -]+)/i);
    if (!match) return { status: "clarify", question: "What channel type (text, voice, or category) and name should I use?" };
    const channelType = normalize(input).match(/\b(text|voice|category)\s+channel\b/)?.[1] ?? "text";
    return { status: "ready", action: { type: "create_channel", channelType, channelName: match[1].trim().replace(/["”].*$/, "").replace(/\s+/g, "-").slice(0, 100) } };
  }
  if (/\b(rename|change)\s+(?:the\s+)?channel\b|غيّر.*القناة/i.test(text)) {
    const target = channelId(input);
    const newName = input.match(/\bto\s+["“]?([\w -]+)/i)?.[1]?.replace(/["”].*$/, "").trim();
    if (!target || !newName) return { status: "clarify", question: "Provide the channel mention and new name, for example: rename <#channel-id> to news." };
    return { status: "ready", action: { type: "rename_channel", channelId: target, channelName: newName.replace(/\s+/g, "-").slice(0, 100) } };
  }
  if (/\b(delete|remove)\s+(?:(?:the|this|selected)\s+)?channel\b|احذف.*القناة/i.test(text)) {
    const target = channelId(input);
    return target
      ? { status: "ready", action: { type: "delete_channel", channelId: target } }
      : { status: "clarify", question: "Mention the exact channel to delete. / يرجى تحديد القناة المطلوبة." };
  }
  if (/\b(create|make)\s+(?:a\s+)?role\b|أنشئ.*رتبة/i.test(text)) {
    const roleName = input.match(/\brole\s+(?:named|called)?\s*["“]?([\w -]+)/i)?.[1]?.replace(/["”].*$/, "").trim();
    return roleName
      ? { status: "ready", action: { type: "create_role", roleName: roleName.slice(0, 100), permissions: [] } }
      : { status: "clarify", question: "What should the new role be called?" };
  }
  if (/\b(assign|add)\s+(?:the\s+)?role\b/i.test(text)) {
    const roleId = input.match(/<@&(\d{17,20})>/)?.[1];
    const targetId = userMentionId(input);
    return roleId && targetId
      ? { status: "ready", action: { type: "assign_role", roleId, memberId: targetId } }
      : { status: "clarify", question: "Mention the exact role and member to assign it to." };
  }
  if (/\b(remove|unassign)\s+(?:the\s+)?role\b/i.test(text)) {
    const roleId = input.match(/<@&(\d{17,20})>/)?.[1];
    const targetId = userMentionId(input);
    return roleId && targetId
      ? { status: "ready", action: { type: "remove_role", roleId, memberId: targetId } }
      : { status: "clarify", question: "Mention the exact role and member to remove it from." };
  }
  if (/\b(create|make|save)\s+(?:a\s+)?(?:backup|snapshot)\b/i.test(text)) {
    return { status: "ready", action: { type: "backup_create" } };
  }
  if (/\b(restore|recover)\b.*\bbackup\b/i.test(text)) {
    return { status: "ready", action: { type: "backup_recover" } };
  }
  return null;
}

export function createAssistant(config) {
  return {
    async interpret(input, history = []) {
      const parsed = z.string().trim().min(2).max(2000).safeParse(input);
      if (!parsed.success) throw new Error("Please enter a message between 2 and 2000 characters.");
      const parsedHistory = z.array(z.object({
        role: z.enum(["user", "assistant"]), content: z.string().max(2000)
      }).strict()).max(10).safeParse(history);
      if (!parsedHistory.success) throw new Error("Conversation history is invalid.");
      const local = interpretLocally(parsed.data);
      if (local) return local;
      if (!config.AI_BASE_URL || !config.AI_API_KEY || !config.AI_MODEL) {
        return {
          status: "unsupported",
          question: "That request needs the optional AI provider. Configure AI_BASE_URL, AI_API_KEY, and AI_MODEL, or use a supported command such as stats, security scan, member moderation, or channel lockdown."
        };
      }

      const actionFormat = z.toJSONSchema(actionSchema);
      const response = await fetch(config.AI_BASE_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.AI_API_KEY}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          model: config.AI_MODEL,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: `Convert the user's English or Arabic request into one allowlisted JOKER CONTROL action. Never produce code, tools, URLs, or arbitrary API requests. Never invent IDs, message text, targets, permissions, or server identifiers. Ask a concise bilingual clarification when information is missing. Return only JSON shaped as {"status":"ready","action":...}, {"status":"clarify","question":"..."}, or {"status":"unsupported","question":"..."}. The action must match this JSON Schema exactly: ${JSON.stringify(actionFormat)}`
            },
            ...parsedHistory.data,
            { role: "user", content: parsed.data }
          ]
        })
      });
      if (!response.ok) throw new Error(`AI provider request failed (${response.status}).`);
      const body = await response.json();
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("AI provider returned no structured response.");
      let candidate;
      try {
        candidate = JSON.parse(content);
      } catch {
        throw new Error("AI provider returned invalid JSON; no action was prepared.");
      }
      const result = responseSchema.safeParse(candidate);
      if (!result.success) throw new Error("AI provider returned an unsupported action; no action was prepared.");
      return result.data;
    }
  };
}
