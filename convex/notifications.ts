// convex/notifications.ts
//
// Who gets told about a new group expense, and on which devices.
// The actual sending needs Node, so it lives in push.ts.
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";

/** Only real browser push services, so a saved endpoint can't point elsewhere. */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  } catch {
    return false;
  }
}

function formatMoney(amount: number, currency: string): string {
  return `${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
}

/** Null until the VAPID keys are set on the deployment. */
export const getPushPublicKey = query({
  args: {},
  handler: async (): Promise<string | null> => process.env.VAPID_PUBLIC_KEY ?? null,
});

export const savePushSubscription = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("You must be signed in to turn on notifications.");
    if (!isPushEndpoint(args.endpoint)) {
      throw new Error("This browser's notification service isn't supported.");
    }

    // One row per device: signing in as someone else moves the device to them.
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint))
      .unique();
    const row = { ...args, userId: identity.subject };
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("pushSubscriptions", { ...row, createdAt: Date.now() });
    return null;
  },
});

export const removePushSubscription = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint))
      .unique();
    if (existing && existing.userId === identity.subject) await ctx.db.delete(existing._id);
    return null;
  },
});

/** One message per device of every other signed-in member of the group. */
export const getExpenseMessages = internalQuery({
  args: { expenseId: v.id("groupExpenses"), actorUserId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const expense = await ctx.db.get(args.expenseId);
    if (!expense || expense.deleted) return [];
    const group = await ctx.db.get(expense.groupId);
    if (!group || group.deleted) return [];

    const members = await ctx.db
      .query("groupMembers")
      .withIndex("by_groupId", (q) => q.eq("groupId", expense.groupId))
      .collect();
    const actorName =
      members.find((m) => args.actorUserId && m.userId === args.actorUserId)?.name ?? "Someone";
    const summary = `${actorName} added ${expense.title} · ${formatMoney(expense.amount, expense.currency)}`;

    const messages = [];
    const notified = new Set<string>();
    for (const member of members) {
      const userId = member.userId;
      if (!userId || userId === "anonymous" || member.claimed === false) continue;
      if (userId === args.actorUserId || notified.has(userId)) continue;
      notified.add(userId);

      const share = expense.splits.find((s) => s.memberId === member._id)?.amountGroup ?? 0;
      const subscriptions = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .collect();
      for (const { _id, endpoint, p256dh, auth } of subscriptions) {
        messages.push({
          subscriptionId: _id,
          subscription: { endpoint, keys: { p256dh, auth } },
          payload: {
            title: group.name,
            body: share > 0 ? `${summary}\nYour share: ${formatMoney(share, group.currency)}` : summary,
            groupId: group._id as string,
            tag: expense._id as string,
          },
        });
      }
    }
    return messages;
  },
});

export const deleteSubscription = internalMutation({
  args: { subscriptionId: v.id("pushSubscriptions") },
  handler: async (ctx, args) => {
    if (await ctx.db.get(args.subscriptionId)) await ctx.db.delete(args.subscriptionId);
    return null;
  },
});
