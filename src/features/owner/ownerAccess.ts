// The owner check, shared by every owner-only command and route (the bot's ctx form is bot/ownerAccess).
import { getOwnerChatId } from "../../adapters/d1/v2Admin";
import type { DB } from "../../adapters/d1/shared";
import type { UserDoc } from "../../types";

export async function isOwnerOf(db: DB, user: UserDoc): Promise<boolean> {
  const ownerChatId = await getOwnerChatId(db);
  return !!ownerChatId && ownerChatId === user.chatId;
}
