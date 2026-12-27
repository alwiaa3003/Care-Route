import { api, ApiError, toQueryString } from "./client";
import { stubFetch } from "../test/render";

describe("toQueryString", () => {
  it("drops empty values and joins arrays", () => {
    expect(toQueryString({ service: "maternity", state: undefined, q: "", district: null, category: ["chc", "phc"] })).toBe(
      "?service=maternity&category=chc%2Cphc",
    );
  });

  it("returns an empty string when nothing is set", () => {
    expect(toQueryString({ category: [] })).toBe("");
  });
});

describe("API client errors", () => {
  it("turns the API's error body into an ApiError with its code and message", async () => {
    stubFetch({
      "GET /facilities/abc": () => ({
        status: 400,
        body: { error: { code: "invalid_request", message: "Facility id must be a UUID." } },
      }),
    });
    const err = await api.facility("abc").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: "invalid_request", message: "Facility id must be a UUID." });
  });

  it("explains rate limiting when the body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Too many</html>", { status: 429 })));
    await expect(api.meta()).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/too many requests/i) });
  });

  it("reports a network failure without leaking the raw error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(api.meta()).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("sends recommendation requests as JSON in a POST body, not in the URL", async () => {
    const { calls } = stubFetch({
      "POST /recommendations": () => ({
        body: { service: "maternity", mode: "driving", routing: { provider: "none", available: false, message: null }, recommended: [], others: [], notes: [], emergency: false },
      }),
    });
    await api.recommendations({ lat: 26.9124, lon: 75.7873, service: "maternity", mode: "driving" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain("26.9124");
    expect(calls[0]!.body).toMatchObject({ lat: 26.9124, lon: 75.7873 });
  });
});
