// convex/schema.ts
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const fundingBucketValidator = v.optional(
  v.union(
    v.literal("travel"),
    v.literal("savings"),
    v.literal("investments"),
    v.literal("sharing")
  )
);

export const widgetSnapshotValidator = v.object({
  day: v.string(), // The day it was worked out, where the person was: "2026-12-31"
  endDate: v.string(), // Payday, as in budgetCycles.targetEndDate
  totalDays: v.number(),
  cycleBudgetALL: v.number(),
  remainingALL: v.number(),
  consumedTodayALL: v.number(),
  currency: v.string(), // What Pulse shows amounts in, and lek per 1 of it
  rate: v.number(),
});

export default defineSchema({
  // ---------- Pulse Personal Tables ----------
  expenses: defineTable({
    localId: v.string(),
    userId: v.optional(v.string()),
    amount: v.number(),
    currency: v.string(),
    amountInALL: v.number(),
    category: v.string(),
    vendorType: v.optional(v.string()),
    foodType: v.optional(v.string()),
    itemName: v.optional(v.string()),
    estimatedMeals: v.optional(v.number()),
    paidWith: v.optional(v.string()),
    fundingBucket: fundingBucketValidator,
    budgetAmountALL: v.optional(v.number()),
    debtId: v.optional(v.string()),
    debtRelated: v.optional(v.boolean()),
    walletNeutral: v.optional(v.boolean()),
    isDebtOrigin: v.optional(v.boolean()),
    isBigExpense: v.optional(v.boolean()),
    isForgiveness: v.optional(v.boolean()),
    divvyExpenseId: v.optional(v.string()),
    divvyGroupId: v.optional(v.string()),
    timestamp: v.string(),
    updatedAt: v.optional(v.string()),
    deleted: v.optional(v.boolean()),
  })
    .index("by_localId", ["localId"])
    .index("by_userId", ["userId"]),

  budgetCycles: defineTable({
    localId: v.string(),
    userId: v.optional(v.string()),
    startDate: v.string(),
    targetEndDate: v.string(),
    stipendAmountALL: v.number(),
    startingRaiffeisenBalanceALL: v.number(),
    startingCashALL: v.optional(v.number()),
    bufferPoolALL: v.number(),
    travelStashALL: v.number(),
    savingsALL: v.optional(v.number()),
    investmentsALL: v.optional(v.number()),
    sharingALL: v.optional(v.number()),
    plannedBigExpensesALL: v.optional(v.number()),
    bucketRules: v.optional(
      v.array(
        v.object({
          id: v.string(),
          bucket: v.union(
            v.literal("travel"),
            v.literal("savings"),
            v.literal("investments"),
            v.literal("sharing")
          ),
          startDate: v.string(),
          endDate: v.string(),
          effectiveStartDate: v.optional(v.string()),
          enabled: v.boolean(),
        })
      )
    ),
    customAccounts: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          currency: v.string(),
          nativeBalance: v.number(),
          lastUpdated: v.optional(v.string()),
        })
      )
    ),
    updatedAt: v.optional(v.string()),
    deleted: v.optional(v.boolean()),
  })
    .index("by_localId", ["localId"])
    .index("by_userId", ["userId"]),

  transfers: defineTable({
    localId: v.string(),
    userId: v.optional(v.string()),
    amountALL: v.number(),
    direction: v.string(),
    timestamp: v.string(),
    updatedAt: v.optional(v.string()),
    deleted: v.optional(v.boolean()),
  })
    .index("by_localId", ["localId"])
    .index("by_userId", ["userId"]),

  debts: defineTable({
    localId: v.string(),
    userId: v.optional(v.string()),
    counterparty: v.string(),
    counterpartyKey: v.string(),
    direction: v.string(),
    amountALL: v.number(),
    remainingALL: v.number(),
    note: v.optional(v.string()),
    status: v.string(),
    sourceExpenseId: v.optional(v.string()),
    myShareAmountALL: v.optional(v.number()),
    divvyExpenseId: v.optional(v.string()),
    createdAt: v.string(),
    resolvedAt: v.optional(v.string()),
    updatedAt: v.optional(v.string()),
    deleted: v.optional(v.boolean()),
  })
    .index("by_localId", ["localId"])
    .index("by_userId", ["userId"]),

  // ---------- Cross-app user preferences ----------
  userPreferences: defineTable({
    userId: v.string(),
    baseCurrency: v.string(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"]),

  // ---------- Pulse's iPhone widget: one row per person who turned it on ----------
  widgets: defineTable({
    userId: v.string(),
    keyHash: v.string(), // SHA-256 of the key. The key itself is only on the phone
    snapshot: v.optional(widgetSnapshotValidator),
    savedAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_keyHash", ["keyHash"]),

  // ---------- Devices that get Divvy push notifications ----------
  pushSubscriptions: defineTable({
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    createdAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_endpoint", ["endpoint"]),

  // ---------- Divvy Shared Group Tables ----------
  groups: defineTable({
    name: v.string(),
    currency: v.string(),
    allowedCurrencies: v.optional(v.array(v.string())),
    description: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.number(),
    inviteCode: v.optional(v.string()),
    status: v.optional(v.union(v.literal("active"), v.literal("archived"))),
    deleted: v.optional(v.boolean()),
  })
    .index("by_createdBy", ["createdBy"])
    .index("by_deleted", ["deleted"]),

  groupMembers: defineTable({
    groupId: v.id("groups"),
    userId: v.optional(v.string()),
    claimed: v.optional(v.boolean()),
    claimedAt: v.optional(v.number()),
    name: v.string(),
    email: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    joinedAt: v.number(),
  })
    .index("by_groupId", ["groupId"])
    .index("by_userId", ["userId"])
    .index("by_groupId_and_userId", ["groupId", "userId"]),

  groupExpenses: defineTable({
    groupId: v.id("groups"),
    title: v.string(),
    amount: v.number(),
    currency: v.string(),
    amountInGroupCurrency: v.optional(v.number()),
    amountInALL: v.number(),
    fxRateToGroup: v.optional(v.number()),
    fxRateToALL: v.optional(v.number()),
    category: v.optional(v.string()),
    vendorType: v.optional(v.string()),
    foodType: v.optional(v.string()),
    estimatedMeals: v.optional(v.number()),
    paidByMemberId: v.id("groupMembers"),
    paidByUserId: v.optional(v.string()),
    payers: v.optional(
      v.array(
        v.object({
          memberId: v.id("groupMembers"),
          userId: v.optional(v.string()),
          amountGroup: v.optional(v.number()),
          amountALL: v.number(),
        })
      )
    ),
    splitType: v.union(v.literal("equal"), v.literal("exact"), v.literal("shares")),
    splits: v.array(
      v.object({
        memberId: v.id("groupMembers"),
        userId: v.optional(v.string()),
        amountGroup: v.optional(v.number()),
        amountALL: v.number(),
      })
    ),
    // Pulse Budget Integration Fields
    paidWith: v.optional(v.union(v.literal("Cash"), v.literal("Card"))),
    fundingBucket: fundingBucketValidator,
    isBigExpense: v.optional(v.boolean()),
    // Payer's own Pulse auxiliary account (BudgetCycle.customAccounts[].id).
    customAccountId: v.optional(v.string()),
    syncToPulse: v.optional(v.boolean()),
    pulseSourceExpenseId: v.optional(v.string()),
    timestamp: v.number(),
    createdAt: v.number(),
    deleted: v.optional(v.boolean()),
  })
    .index("by_groupId", ["groupId"])
    .index("by_groupId_and_timestamp", ["groupId", "timestamp"]),

  groupSettlements: defineTable({
    groupId: v.id("groups"),
    fromMemberId: v.id("groupMembers"),
    toMemberId: v.id("groupMembers"),
    fromUserId: v.optional(v.string()),
    toUserId: v.optional(v.string()),
    amount: v.optional(v.number()),
    amountInGroupCurrency: v.optional(v.number()),
    amountALL: v.number(),
    fxRateToGroup: v.optional(v.number()),
    fxRateToALL: v.optional(v.number()),
    currency: v.string(),
    paidWith: v.optional(v.union(v.literal("Cash"), v.literal("Card"))),
    fundingBucket: fundingBucketValidator,
    timestamp: v.number(),
    createdAt: v.number(),
    deleted: v.optional(v.boolean()),
  })
    .index("by_groupId", ["groupId"])
    .index("by_groupId_and_timestamp", ["groupId", "timestamp"]),
});