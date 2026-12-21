import test from "node:test";
import assert from "node:assert/strict";
import { interpretLocally, createAssistant } from "../server/assistant.js";

test("local parser understands English and Arabic channel lockdown commands", () => {
  assert.deepEqual(interpretLocally("Close all text channels"), {
    status: "ready", action: { type: "close_all_text_channels" }
  });
  assert.deepEqual(interpretLocally("اقفل كل الرومات النصية"), {
    status: "ready", action: { type: "close_all_text_channels" }
  });
  assert.deepEqual(interpretLocally("أغلق جميع القنوات"), {
    status: "ready", action: { type: "close_all_text_channels" }
  });
  assert.equal(interpretLocally("اقفل القناة المحددة"), null);
  assert.deepEqual(interpretLocally("Reopen all text channels"), {
    status: "ready", action: { type: "reopen_all_text_channels" }
  });
});

test("local parser creates only structured allowlisted actions", () => {
  assert.deepEqual(interpretLocally("Timeout <@123456789012345678> for 15 minutes"), {
    status: "ready", action: { type: "timeout", memberId: "123456789012345678", durationMinutes: 15 }
  });
  assert.deepEqual(interpretLocally("Send a private message to <@123456789012345678>: Welcome"), {
    status: "ready", action: { type: "dm", memberId: "123456789012345678", message: "Welcome" }
  });
  assert.equal(interpretLocally("Ban a member").status, "clarify");
  assert.deepEqual(interpretLocally("فك الحظر عن <@123456789012345678>"), {
    status: "ready", action: { type: "unban", userId: "123456789012345678" }
  });
  assert.equal(interpretLocally("run this JavaScript"), null);
});

test("local parser supports channel/role workflows and asks for missing identifiers", () => {
  assert.deepEqual(interpretLocally("Create a text channel called announcements"), {
    status: "ready", action: { type: "create_channel", channelType: "text", channelName: "announcements" }
  });
  assert.deepEqual(interpretLocally("Create role called Helper"), {
    status: "ready", action: { type: "create_role", roleName: "Helper", permissions: [] }
  });
  assert.deepEqual(interpretLocally("Assign role <@&123456789012345679> to <@123456789012345678>"), {
    status: "ready", action: { type: "assign_role", roleId: "123456789012345679", memberId: "123456789012345678" }
  });
  assert.equal(interpretLocally("Delete this channel").status, "clarify");
  assert.equal(interpretLocally("Search members Alice").action.query, "Alice");
  assert.deepEqual(interpretLocally("Ban a member\nUser clarification: <@123456789012345678>"), {
    status: "ready", action: { type: "ban", memberId: "123456789012345678" }
  });
});

test("AI provider absence never fabricates an action", async () => {
  const assistant = createAssistant({ AI_BASE_URL: "", AI_API_KEY: "", AI_MODEL: "" });
  const result = await assistant.interpret("Create a new role");
  assert.equal(result.status, "unsupported");
  assert.equal("action" in result, false);
});
