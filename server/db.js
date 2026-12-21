import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const databasePath = join(dataDir, "joker-control.sqlite");
  const db = new DatabaseSync(databasePath);
  chmodSync(databasePath, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS module_settings (
      guild_id TEXT NOT NULL,
      module_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      threshold_json TEXT NOT NULL DEFAULT '{}',
      action TEXT NOT NULL DEFAULT 'alert',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, module_id)
    );
    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      module_id TEXT NOT NULL,
      severity TEXT NOT NULL,
      summary TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS audit_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS lockdowns (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      allow_bits TEXT NOT NULL,
      deny_bits TEXT NOT NULL,
      PRIMARY KEY (guild_id, channel_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      access_token TEXT NOT NULL,
      refresh_token TEXT,
      expires_at INTEGER NOT NULL,
      session_expires_at INTEGER NOT NULL,
      csrf_token TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS security_events_guild_id ON security_events(guild_id, id DESC);
    CREATE INDEX IF NOT EXISTS audit_actions_guild_id ON audit_actions(guild_id, id DESC);
  `);
  return db;
}

export function createStore(db) {
  const getSetting = db.prepare("SELECT * FROM module_settings WHERE guild_id = ? AND module_id = ?");
  const upsertSetting = db.prepare(`
    INSERT INTO module_settings (guild_id, module_id, enabled, threshold_json, action, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(guild_id, module_id) DO UPDATE SET
      enabled = excluded.enabled, threshold_json = excluded.threshold_json,
      action = excluded.action, updated_at = CURRENT_TIMESTAMP
  `);
  const eventInsert = db.prepare("INSERT INTO security_events (guild_id, module_id, severity, summary, detail_json) VALUES (?, ?, ?, ?, ?)");
  const actionInsert = db.prepare("INSERT INTO audit_actions (guild_id, actor_id, action, target, outcome, detail_json) VALUES (?, ?, ?, ?, ?, ?)");
  const sessionInsert = db.prepare("INSERT INTO sessions (id, user_id, username, access_token, refresh_token, expires_at, session_expires_at, csrf_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const sessionUpdate = db.prepare("UPDATE sessions SET access_token=?, refresh_token=?, expires_at=? WHERE id=?");
  return {
    getSetting: (guildId, moduleId) => getSetting.get(guildId, moduleId),
    listSettings: (guildId) => db.prepare("SELECT * FROM module_settings WHERE guild_id = ?").all(guildId),
    saveSetting: ({ guildId, moduleId, enabled, threshold, action }) =>
      upsertSetting.run(guildId, moduleId, Number(enabled), JSON.stringify(threshold), action),
    logEvent: ({ guildId, moduleId, severity, summary, detail = {} }) =>
      eventInsert.run(guildId, moduleId, severity, summary, JSON.stringify(detail)),
    listEvents: (guildId, limit = 100, beforeId = Number.MAX_SAFE_INTEGER) => db.prepare(
      "SELECT * FROM security_events WHERE guild_id = ? AND id < ? ORDER BY id DESC LIMIT ?"
    ).all(guildId, beforeId, limit).map((row) => ({ ...row, detail: JSON.parse(row.detail_json) })),
    logAction: ({ guildId, actorId, action, target = "", outcome, detail = {} }) =>
      actionInsert.run(guildId, actorId, action, target, outcome, JSON.stringify(detail)),
    listActions: (guildId, limit = 100, beforeId = Number.MAX_SAFE_INTEGER) => db.prepare(
      "SELECT * FROM audit_actions WHERE guild_id = ? AND id < ? ORDER BY id DESC LIMIT ?"
    ).all(guildId, beforeId, limit).map((row) => ({ ...row, detail: JSON.parse(row.detail_json) })),
    saveSession: (session) => sessionInsert.run(
      session.id, session.userId, session.username, session.accessToken,
      session.refreshToken, session.expiresAt, session.sessionExpiresAt, session.csrfToken
    ),
    getSession: (id) => db.prepare("SELECT * FROM sessions WHERE id = ?").get(id),
    updateSessionTokens: (id, accessToken, refreshToken, expiresAt) =>
      sessionUpdate.run(accessToken, refreshToken, expiresAt, id),
    deleteSession: (id) => db.prepare("DELETE FROM sessions WHERE id = ?").run(id),
    saveBackup: (guildId, actorId, snapshot) =>
      db.prepare("INSERT INTO backups (guild_id, actor_id, snapshot_json) VALUES (?, ?, ?)").run(guildId, actorId, JSON.stringify(snapshot)),
    latestBackup: (guildId) => {
      const row = db.prepare("SELECT * FROM backups WHERE guild_id = ? ORDER BY id DESC LIMIT 1").get(guildId);
      return row ? { ...row, snapshot: JSON.parse(row.snapshot_json) } : null;
    },
    listBackups: (guildId) => db.prepare("SELECT id, actor_id, created_at FROM backups WHERE guild_id = ? ORDER BY id DESC LIMIT 25").all(guildId),
    saveLockdown: (guildId, entries) => {
      const insert = db.prepare("INSERT OR REPLACE INTO lockdowns (guild_id, channel_id, allow_bits, deny_bits) VALUES (?, ?, ?, ?)");
      db.exec("BEGIN IMMEDIATE");
      try {
        entries.forEach((row) => insert.run(guildId, row.channelId, row.allow, row.deny));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    getLockdown: (guildId) => db.prepare("SELECT * FROM lockdowns WHERE guild_id = ?").all(guildId),
    clearLockdown: (guildId) => db.prepare("DELETE FROM lockdowns WHERE guild_id = ?").run(guildId)
  };
}
