# Divvy


## Expense notifications

Everyone else in a group gets a push notification when an expense is added, on each
device where they turned on "Expense notifications" on the Groups tab. iPhones and
iPads need Divvy added to the Home Screen first.

The toggle stays hidden until the Convex deployment has its keys. Set them once
(each `env set` asks for the value; the subject is `mailto:` followed by your email):

```sh
npx web-push generate-vapid-keys
npx convex env set --prod VAPID_PUBLIC_KEY
npx convex env set --prod VAPID_PRIVATE_KEY
npx convex env set --prod VAPID_SUBJECT
npx convex deploy
```

Deploy Convex before the website: the app calls functions that must already exist.
Changing the keys later means everyone has to turn notifications on again.

Pulse deploys to the same Convex project, so keep its `convex/` folder identical to this one.
