import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const LINK_LIFETIME_MS = 15 * 60 * 1000;

export function createFileCenter({ store, dataDir, maxFileBytes = MAX_FILE_BYTES }) {
  const directory = join(dataDir, "uploads");

  async function ensureDirectory() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
  }

  function hashToken(token) {
    return createHash("sha256").update(token).digest("hex");
  }

  return {
    async upload({ guildId, actorId, filename, content }) {
      if (!Buffer.isBuffer(content) || content.length < 4 || content.length > maxFileBytes) {
        throw new Error(`APK size must be between 4 bytes and ${Math.floor(maxFileBytes / 1024 / 1024)} MB.`);
      }
      if (!content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
        throw new Error("The uploaded file is not a valid APK/ZIP archive.");
      }
      const cleanName = String(filename ?? "").replaceAll("\\", "/").split("/").at(-1)
        .replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
      if (!cleanName || !cleanName.toLowerCase().endsWith(".apk")) throw new Error("Only .apk files are accepted.");
      const id = randomUUID();
      const storageName = `${id}.apk`;
      await ensureDirectory();
      const path = join(directory, storageName);
      await writeFile(path, content, { flag: "wx", mode: 0o600 });
      try {
        store.addFileAsset({ id, guildId, actorId, filename: cleanName, storageName, sizeBytes: content.length });
      } catch (error) {
        await unlink(path).catch(() => {});
        throw error;
      }
      return { id, filename: cleanName, sizeBytes: content.length };
    },
    list(guildId) {
      return store.listFileAssets(guildId);
    },
    find(guildId, id) {
      return store.getFileAsset(guildId, id);
    },
    async readAttachment(guildId, id) {
      const file = store.getFileAsset(guildId, id);
      if (!file) throw new Error("The selected attachment no longer exists.");
      return { file, content: await readFile(join(directory, file.storage_name)) };
    },
    async createLink({ guildId, fileId, sessionId }) {
      const file = store.getFileAsset(guildId, fileId);
      if (!file) throw new Error("The selected file does not exist in this server.");
      const token = randomBytes(32).toString("hex");
      const expiresAt = Date.now() + LINK_LIFETIME_MS;
      store.createDownloadLink({ tokenHash: hashToken(token), fileId, guildId, sessionId, expiresAt });
      return { token, expiresAt };
    },
    resolveDownload(token, sessionId) {
      if (!/^[a-f0-9]{64}$/.test(token ?? "")) return null;
      const row = store.getDownloadLink(hashToken(token), sessionId, Date.now());
      if (!row) return null;
      return {
        guildId: row.guild_id, fileId: row.file_id, filename: row.filename,
        path: join(directory, row.storage_name), sizeBytes: row.size_bytes
      };
    },
    recordDownload(fileId) {
      store.incrementFileDownloads(fileId);
    },
    async delete(guildId, fileId) {
      const file = store.getFileAsset(guildId, fileId);
      if (!file) return false;
      await unlink(join(directory, file.storage_name));
      store.deleteFileAsset(guildId, fileId);
      return true;
    }
  };
}
