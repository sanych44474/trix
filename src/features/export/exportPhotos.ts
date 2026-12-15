// Progress photos in the data export. The Markdown/JSON only list them (exportData.ts); the photos
// themselves are delivered to the user's own Telegram chat, so no public or signed URL is ever
// involved. Uploaded originals (R2) go as documents, which keeps the original bytes; older photos
// that exist only as a Telegram file id are re-sent by that id as photos. Telegram takes at most 10
// items per media group, and a group needs 2+, so a lone photo goes out on its own.
import { listProgressPhotos } from "../../adapters/d1/v2Tracking";
import { getStoredPhoto } from "../../adapters/r2/photoStorage";
import { telegramTry, telegramUpload } from "../../adapters/telegram/rawApi";
import { logError } from "../../log";
import type { Env, UserDoc } from "../../types";

/** The newest this many photos are sent; the file still lists every photo on record. Kept at 30 so
 * the worst case (every group refused, then one send per photo) stays under the Workers Free limit
 * of 50 external subrequests per invocation. */
export const MAX_EXPORT_PHOTOS = 30;
const GROUP_SIZE = 10;
// Enough to list every photo on record in the export file without an unbounded read.
export const MAX_LISTED_PHOTOS = 1000;

export interface ExportPhoto { id: number; fileId: string | null; objectKey: string | null; takenAt: string }

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/heic": "heic" };

type Loaded = { photo: ExportPhoto; bytes: Uint8Array; type: string; name: string };

async function loadStored(env: Env, photo: ExportPhoto): Promise<Loaded | null> {
  try {
    const stored = photo.objectKey ? await getStoredPhoto(env, photo.objectKey) : null;
    if (!stored) throw new Error("photo object missing from R2");
    const bytes = new Uint8Array(await new Response(stored.body).arrayBuffer());
    const name = `progress-${photo.takenAt.slice(0, 10)}-${photo.id}.${EXTENSIONS[stored.contentType] ?? "jpg"}`;
    return { photo, bytes, type: stored.contentType, name };
  } catch (err) {
    logError("export_photo_read", err, { photoId: photo.id });
    return null;
  }
}

function docForm(chatId: number): FormData {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  return form;
}

async function sendStoredGroup(env: Env, chatId: number, items: Loaded[]): Promise<boolean> {
  const form = docForm(chatId);
  form.append("media", JSON.stringify(items.map((it, i) => ({ type: "document", media: `attach://f${i}`, caption: it.photo.takenAt.slice(0, 10) }))));
  items.forEach((it, i) => form.append(`f${i}`, new Blob([it.bytes], { type: it.type }), it.name));
  return (await telegramUpload(env, "sendMediaGroup", form)) !== null;
}

async function sendStoredOne(env: Env, chatId: number, it: Loaded): Promise<boolean> {
  const form = docForm(chatId);
  form.append("caption", it.photo.takenAt.slice(0, 10));
  form.append("document", new Blob([it.bytes], { type: it.type }), it.name);
  return (await telegramUpload(env, "sendDocument", form)) !== null;
}

async function sendLegacyGroup(env: Env, chatId: number, items: ExportPhoto[]): Promise<boolean> {
  return (await telegramTry(env, "sendMediaGroup", { chat_id: chatId, media: items.map((p) => ({ type: "photo", media: p.fileId, caption: p.takenAt.slice(0, 10) })) })) !== null;
}

async function sendLegacyOne(env: Env, chatId: number, p: ExportPhoto): Promise<boolean> {
  return (await telegramTry(env, "sendPhoto", { chat_id: chatId, photo: p.fileId, caption: p.takenAt.slice(0, 10) })) !== null;
}

// One group per chunk; when Telegram refuses the group (one stale file id sinks all ten) the chunk is
// retried photo by photo so only the bad ones are lost. Returns how many arrived.
async function sendChunk<T>(
  userId: number,
  items: T[],
  idOf: (it: T) => number,
  group: (c: T[]) => Promise<boolean>,
  one: (it: T) => Promise<boolean>,
): Promise<number> {
  if (items.length > 1 && (await group(items))) return items.length;
  let sent = 0;
  for (const it of items) {
    if (await one(it)) sent++;
    else logError("export_photo_send", new Error("Telegram refused the photo"), { userId, photoId: idOf(it) });
  }
  return sent;
}

/** Sends the user's newest progress photos to their own chat. Never throws; resolves to how many
 * arrived. Photos that cannot be read or sent are logged and skipped, never fail the export. */
export async function sendExportPhotos(env: Env, chatId: number, userId: number, photos: ExportPhoto[]): Promise<number> {
  // `photos` is newest first; send the latest ones, oldest of those first, so the chat reads in order.
  const chosen = photos.slice(0, MAX_EXPORT_PHOTOS).reverse();
  const stored = chosen.filter((p) => p.objectKey);
  const legacy = chosen.filter((p) => !p.objectKey && p.fileId);
  let sent = 0;
  try {
    for (let i = 0; i < stored.length; i += GROUP_SIZE) {
      const loaded = (await Promise.all(stored.slice(i, i + GROUP_SIZE).map((p) => loadStored(env, p)))).filter((x): x is Loaded => x !== null);
      sent += await sendChunk(userId, loaded, (it) => it.photo.id, (c) => sendStoredGroup(env, chatId, c), (it) => sendStoredOne(env, chatId, it));
    }
    for (let i = 0; i < legacy.length; i += GROUP_SIZE) {
      sent += await sendChunk(userId, legacy.slice(i, i + GROUP_SIZE), (it) => it.id, (c) => sendLegacyGroup(env, chatId, c), (it) => sendLegacyOne(env, chatId, it));
    }
  } catch (err) {
    logError("export_photos", err, { userId });
  }
  return sent;
}

/** The export's photo step for a user with a Telegram chat: read their photo rows and send them. */
export async function deliverExportPhotos(env: Env, user: UserDoc): Promise<number> {
  const photos = await listProgressPhotos(env.DB, user._id, MAX_LISTED_PHOTOS).catch((err) => {
    logError("export_photos_list", err, { userId: user._id });
    return [];
  });
  return photos.length ? sendExportPhotos(env, user.chatId, user._id, photos) : 0;
}
