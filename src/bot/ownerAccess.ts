// The owner check for the bot's owner-only commands; the ctx-free form is in features/owner.
import { isOwnerOf } from "../features/owner/ownerAccess";
import { type MyContext } from "../adapters/telegram/context";

export async function isOwner(ctx: MyContext): Promise<boolean> {
  return isOwnerOf(ctx.db, ctx.user);
}
