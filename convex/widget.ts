// convex/widget.ts
//
// The "left today" iPhone widget. Pulse works out the budget on the device, so it saves the few
// numbers the widget needs here, and http.ts hands them to whoever holds the person's widget key.
// Each person has at most one row, so every read below is a single row.
import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { widgetSnapshotValidator } from "./schema";

async function myRow(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return { userId: null, row: null };
  const row = await ctx.db
    .query("widgets")
    .withIndex("by_userId", (q) => q.eq("userId", identity.subject))
    .unique();
  return { userId: identity.subject, row };
}

export const isOn = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => (await myRow(ctx)).row !== null,
});

/** Turns the widget on, or swaps its key. The key is made on the device; only its hash comes here. */
export const setKey = mutation({
  args: { keyHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { keyHash }) => {
    if (!/^[0-9a-f]{64}$/.test(keyHash)) throw new Error("Bad key hash");
    const { userId, row } = await myRow(ctx);
    if (!userId) throw new Error("Sign in first");
    if (row) await ctx.db.patch(row._id, { keyHash });
    else await ctx.db.insert("widgets", { userId, keyHash });
    return null;
  },
});

export const turnOff = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { row } = await myRow(ctx);
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

/** Does nothing unless the person has turned the widget on. */
export const saveSnapshot = mutation({
  args: { snapshot: widgetSnapshotValidator },
  returns: v.null(),
  handler: async (ctx, { snapshot }) => {
    const { row } = await myRow(ctx);
    if (row) await ctx.db.patch(row._id, { snapshot, savedAt: Date.now() });
    return null;
  },
});

export const byKeyHash = internalQuery({
  args: { keyHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({ snapshot: v.union(v.null(), widgetSnapshotValidator), savedAt: v.union(v.null(), v.number()) }),
  ),
  handler: async (ctx, { keyHash }) => {
    const row = await ctx.db
      .query("widgets")
      .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
      .unique();
    return row && { snapshot: row.snapshot ?? null, savedAt: row.savedAt ?? null };
  },
});
