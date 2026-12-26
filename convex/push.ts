"use node";
// convex/push.ts
import webpush from "web-push";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

export const sendExpenseNotifications = internalAction({
  args: { expenseId: v.id("groupExpenses"), actorUserId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT;
    if (!publicKey || !privateKey || !subject) {
      console.warn("Expense notifications are off: the VAPID variables are not all set.");
      return null;
    }

    const messages = await ctx.runQuery(internal.notifications.getExpenseMessages, args);
    await Promise.all(
      messages.map(async ({ subscriptionId, subscription, payload }) => {
        try {
          await webpush.sendNotification(subscription, JSON.stringify(payload), {
            vapidDetails: { subject, publicKey, privateKey },
            TTL: 24 * 60 * 60,
            timeout: 10_000,
          });
        } catch (error) {
          const statusCode = (error as { statusCode?: number }).statusCode;
          if (statusCode === 404 || statusCode === 410) {
            // The device uninstalled the app or revoked permission.
            await ctx.runMutation(internal.notifications.deleteSubscription, { subscriptionId });
          } else {
            console.error("Push failed", statusCode ?? (error as Error).message);
          }
        }
      })
    );
    return null;
  },
});
