import { afterEach, describe, expect, it, vi } from "vitest";
import { duplicateSubscription } from "./duplicate-subscription";

describe("subscription duplication request", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the CSRF token with the encoded id and returns the copy", async () => {
    const post = vi.fn().mockResolvedValue(Response.json({ subscription: { id: "sub-2" } }, { status: 201 }));
    vi.stubGlobal("window", { localStorage: { getItem: () => "csrf-token" } });
    vi.stubGlobal("fetch", post);

    await expect(duplicateSubscription("/api/subscriptions", "sub 1")).resolves.toEqual({ id: "sub-2" });
    expect(post).toHaveBeenCalledWith(
      "/api/subscriptions?duplicate=sub%201",
      expect.objectContaining({ method: "POST" }),
    );
    expect(new Headers(post.mock.lastCall![1].headers).get("x-subboost-csrf")).toBe("csrf-token");
  });

  it("reports server errors and falls back to a generic message", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Subscription not found." }, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 })));

    await expect(duplicateSubscription("/api/subscriptions", "missing")).rejects.toThrow("Subscription not found.");
    await expect(duplicateSubscription("/api/subscriptions", "sub-1")).rejects.toThrow("复制失败");
  });
});
