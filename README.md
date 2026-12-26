# Divvy


## Expense notifications

Everyone else in a group gets a push notification when an expense is added, on each
device where they turned them on. Divvy asks once per device; after a "no", the bell in
the top bar is where to change it. iPhones and
iPads need Divvy added to the Home Screen first.

The live Divvy and Pulse sites both use the Convex project's **development** deployment,
so don't add `--prod` to these commands.

The bell stays hidden until that deployment has `VAPID_PUBLIC_KEY`. Sending also needs
`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` followed by your email). Check what is
already there with `npx convex env list`. Only if the two keys are missing, make a pair with
`npx web-push generate-vapid-keys`. Then:

```sh
npx convex env set <NAME>   # asks for the value; repeat for each missing one
npx convex dev --once       # deploys the functions
```

Deploy Convex before the website: the app calls functions that must already exist.
Changing the keys later means everyone has to turn notifications on again.

Pulse deploys to the same Convex project, so keep its `convex/` folder identical to this one.
