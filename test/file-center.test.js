import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileCenter } from "../server/file-center.js";

test("APK uploads require ZIP magic, use private storage, and issue session-bound expiring links", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "joker-files-"));
  const files = new Map();
  const links = new Map();
  const store = {
    addFileAsset: (file) => files.set(file.id, { ...file, storage_name: file.storageName, download_count: 0 }),
    listFileAssets: (guildId) => [...files.values()].filter((file) => file.guildId === guildId),
    getFileAsset: (guildId, id) => {
      const file = files.get(id);
      return file?.guildId === guildId ? file : undefined;
    },
    createDownloadLink: (link) => links.set(link.tokenHash, link),
    getDownloadLink: (hash, sessionId, now) => {
      const link = links.get(hash);
      const file = link && files.get(link.fileId);
      return link && file && link.sessionId === sessionId && link.expiresAt > now
        ? {
          ...link, file_id: link.fileId, guild_id: link.guildId,
          filename: file.filename, storage_name: file.storageName, size_bytes: file.sizeBytes
        }
        : undefined;
    },
    incrementFileDownloads: (id) => { files.get(id).download_count += 1; },
    deleteFileAsset: (_guildId, id) => files.delete(id)
  };
  const center = createFileCenter({ store, dataDir });
  try {
    const apk = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    await assert.rejects(center.upload({ guildId: "guild", actorId: "actor", filename: "bad.apk", content: Buffer.from("nope") }), /not a valid APK/);
    const uploaded = await center.upload({ guildId: "guild", actorId: "actor", filename: "../../game.apk", content: apk });
    assert.equal(uploaded.filename, "game.apk");
    const stored = files.get(uploaded.id);
    assert.deepEqual(await readFile(join(dataDir, "uploads", stored.storage_name)), apk);
    const link = await center.createLink({ guildId: "guild", fileId: uploaded.id, sessionId: "session-a" });
    const resolved = center.resolveDownload(link.token, "session-a");
    assert.equal(resolved.fileId, uploaded.id);
    assert.equal(center.resolveDownload(link.token, "session-b"), null);
    assert.equal(center.resolveDownload(link.token, "session-a").filename, "game.apk");
    await center.delete("guild", uploaded.id);
    assert.equal(center.find("guild", uploaded.id), undefined);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
