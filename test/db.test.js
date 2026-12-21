import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, createStore } from "../server/db.js";

test("SQLite persists module settings, event/action audit, backup, and lockdown rows", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "joker-control-"));
  const db = openDatabase(dataDir);
  const store = createStore(db);
  try {
    store.saveSetting({
      guildId: "12345678901234567", moduleId: "anti_spam", enabled: true,
      threshold: { count: 6 }, action: "alert"
    });
    store.logEvent({ guildId: "12345678901234567", moduleId: "anti_spam", severity: "warning", summary: "Spam detected" });
    store.logEvent({ guildId: "12345678901234567", moduleId: "anti_raid", severity: "warning", summary: "Raid threshold reached" });
    store.logAction({ guildId: "12345678901234567", actorId: "12345678901234568", action: "ban", outcome: "success" });
    store.saveBackup("12345678901234567", "12345678901234568", { channels: [], roles: [] });
    store.saveLockdown("12345678901234567", [{ channelId: "12345678901234569", allow: "0", deny: "0" }]);
    store.saveGuildSetting("12345678901234567", "welcome", {
      enabled: true, channelId: "12345678901234569", template: "Welcome {user}", imageUrl: "", autoRoleId: ""
    });
    const scheduledId = store.addScheduledMessage({
      guildId: "12345678901234567", actorId: "12345678901234568",
      channelId: "12345678901234569", message: "Reminder", scheduledAt: Date.now() + 60_000
    });
    store.saveCustomCommand({
      guildId: "12345678901234567", actorId: "12345678901234568",
      commandName: "rules", channelId: "", response: "Read the rules."
    });
    store.saveSession({
      id: "session-id", userId: "12345678901234568", username: "operator",
      accessToken: "test-access-token", refreshToken: "test-refresh-token",
      expiresAt: Date.now() + 60_000, sessionExpiresAt: Date.now() + 86_400_000, csrfToken: "test-csrf-token"
    });
    assert.equal(store.getSetting("12345678901234567", "anti_spam").enabled, 1);
    const newestEvent = store.listEvents("12345678901234567", 1)[0];
    assert.equal(newestEvent.summary, "Raid threshold reached");
    assert.equal(store.listEvents("12345678901234567", 1, newestEvent.id)[0].summary, "Spam detected");
    assert.equal(store.listActions("12345678901234567")[0].action, "ban");
    assert.deepEqual(store.latestBackup("12345678901234567").snapshot, { channels: [], roles: [] });
    assert.equal(store.getLockdown("12345678901234567")[0].channel_id, "12345678901234569");
    assert.equal(store.getGuildSetting("12345678901234567", "welcome").enabled, true);
    assert.equal(store.listScheduledMessages("12345678901234567")[0].id, scheduledId);
    assert.equal(store.cancelScheduledMessage("12345678901234567", scheduledId).changes, 1);
    assert.equal(store.listCustomCommands("12345678901234567")[0].command_name, "rules");
    assert.equal(store.getSession("session-id").session_expires_at > Date.now(), true);
    store.clearLockdown("12345678901234567");
    assert.equal(store.getLockdown("12345678901234567").length, 0);
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
