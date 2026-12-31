import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const http = httpRouter();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/** Read-only, for the iPhone widget. The key comes from Pulse's Settings. */
http.route({
  path: "/widget",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const key = request.headers.get("X-Widget-Key") ?? "";
    if (key.length < 32 || key.length > 200) return json({ error: "unauthorized" }, 401);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    const keyHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const found = await ctx.runQuery(internal.widget.byKeyHash, { keyHash });
    return found ? json(found) : json({ error: "unauthorized" }, 401);
  }),
});

export default http;
