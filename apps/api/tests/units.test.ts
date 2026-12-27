import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { pathOnly } from "../src/logger.js";
import { normaliseSearch } from "../src/repos/facilities.js";
import { GuardedProvider } from "../src/routing/guard.js";
import { OsrmProvider } from "../src/routing/osrm.js";
import { RoutingUnavailableError, TravelService, straightLineEstimate, type RoutingProvider } from "../src/routing/index.js";
import { paretoFrontier } from "../src/services/recommend.js";

describe("paretoFrontier", () => {
  it("keeps options that are not beaten on both evidence and time", () => {
    const items = [
      { rank: 1, minutes: 5 }, // expected, nearest
      { rank: 3, minutes: 20 }, // verified, farther
      { rank: 2, minutes: 25 }, // reported, farther than verified: dominated
      { rank: 1, minutes: 8 }, // expected, farther than another expected: dominated
    ];
    expect(paretoFrontier(items).sort()).toEqual([0, 1]);
  });

  it("treats unknown travel time as worst", () => {
    expect(paretoFrontier([{ rank: 3, minutes: Infinity }, { rank: 1, minutes: 3 }])).toEqual([1, 0]);
  });
});

describe("straight-line estimate", () => {
  it("is labelled and uses the documented circuity", () => {
    const e = straightLineEstimate({ lat: 0, lon: 0 }, { lat: 0, lon: 0.1 }, "driving");
    expect(e.method).toBe("straight_line_estimate");
    expect(e.straightLineKm).toBeCloseTo(11.1, 1);
    expect(e.distanceKm).toBeCloseTo(15.6, 1);
    expect(e.durationMin).toBeCloseTo(31.1, 0);
  });
});

const okJson = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

describe("OsrmProvider", () => {
  const make = (fetchImpl: typeof fetch, originDecimals = 3) =>
    new OsrmProvider({
      name: "t",
      baseUrls: { driving: "https://osrm.example/car", walking: "https://osrm.example/foot" },
      userAgent: "CareRoute-test",
      timeoutMs: 1000,
      originDecimals,
      fetchImpl,
    });

  it("parses table responses and rounds the origin it sends", async () => {
    const fetchImpl = vi.fn(async () => okJson({ code: "Ok", durations: [[0, 600, null]], distances: [[0, 9000, null]] }));
    const out = await make(fetchImpl as unknown as typeof fetch).table({ lat: 20.123456, lon: 78.654321 },
      [{ lat: 20.2, lon: 78.7 }, { lat: 20.3, lon: 78.8 }], "walking");
    expect(out).toEqual({ durations: [600, null], distances: [9000, null] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://osrm.example/foot/table/v1/driving/78.654,20.123;")).toBe(true);
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("CareRoute-test");
  });

  it("treats NoRoute as an empty answer and HTTP errors as unavailability", async () => {
    const noRoute = make((async () => okJson({ code: "NoRoute" }, 400)) as unknown as typeof fetch);
    expect(await noRoute.route({ lat: 0, lon: 0 }, { lat: 1, lon: 1 }, "driving")).toBeNull();
    const broken = make((async () => okJson({}, 503)) as unknown as typeof fetch);
    await expect(broken.table({ lat: 0, lon: 0 }, [{ lat: 1, lon: 1 }], "driving")).rejects.toBeInstanceOf(RoutingUnavailableError);
    const network = make((async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    await expect(network.route({ lat: 0, lon: 0 }, { lat: 1, lon: 1 }, "driving")).rejects.toBeInstanceOf(RoutingUnavailableError);
  });
});

describe("GuardedProvider", () => {
  const failing: RoutingProvider = {
    name: "f",
    table: async () => { throw new RoutingUnavailableError("x"); },
    route: async () => { throw new RoutingUnavailableError("x"); },
  };

  it("spaces requests at least minIntervalMs apart", async () => {
    let now = 0;
    const waits: number[] = [];
    const inner: RoutingProvider = { name: "i", table: async () => ({ durations: [], distances: [] }), route: async () => null };
    const g = new GuardedProvider(inner, {
      minIntervalMs: 1000, maxQueue: 5, failureThreshold: 3, openMs: 60_000,
      now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; },
    });
    await Promise.all([g.route({ lat: 0, lon: 0 }, { lat: 0, lon: 0 }, "driving"), g.route({ lat: 0, lon: 0 }, { lat: 0, lon: 0 }, "driving")]);
    expect(waits).toEqual([1000]);
  });

  it("opens the circuit after repeated failures", async () => {
    let now = 0;
    const g = new GuardedProvider(failing, { minIntervalMs: 0, maxQueue: 5, failureThreshold: 2, openMs: 1000, now: () => now });
    for (let i = 0; i < 2; i++) await expect(g.route({ lat: 0, lon: 0 }, { lat: 0, lon: 0 }, "driving")).rejects.toThrow();
    expect(g.circuitOpen).toBe(true);
    now = 2000;
    expect(g.circuitOpen).toBe(false);
  });

  it("degrades TravelService to estimates instead of failing", async () => {
    const out = await new TravelService(failing).many({ lat: 0, lon: 0 }, [{ lat: 0, lon: 0.1 }], "driving");
    expect(out.routed).toBe(false);
    expect(out.estimates[0]!.method).toBe("straight_line_estimate");
    expect(out.message).toMatch(/estimate/);
  });
});

describe("config and helpers", () => {
  it("names invalid variables without echoing secret values", () => {
    expect(() => loadConfig({ DATABASE_URL: "not a url with secret-password" })).toThrow(/DATABASE_URL/);
    try {
      loadConfig({ DATABASE_URL: "not a url with secret-password" });
    } catch (e) {
      expect((e as Error).message).not.toContain("secret-password");
    }
    expect(loadConfig({ DATABASE_URL: "postgres://u:p@h:5432/d", CORS_ORIGIN: "http://a, http://b" }).CORS_ORIGIN).toEqual(["http://a", "http://b"]);
  });

  it("strips query strings from logged paths", () => {
    expect(pathOnly("/api/v1/places?q=my+street")).toBe("/api/v1/places");
  });

  it("normalises search text", () => {
    expect(normaliseSearch("  Ráni   Hospital, Jaipur ")).toBe("rani hospital jaipur");
  });
});
