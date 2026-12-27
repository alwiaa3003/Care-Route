import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { vi } from "vitest";

/** Renders the current URL so a test can check what was (or was not) put into it. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</output>;
}

/** Render a page inside the same providers the app uses: a fresh query cache and an in-memory router. */
export function renderPage(ui: ReactElement, { url = "/", path = "*" }: { url?: string; path?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={ui} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export interface FetchCall {
  url: string;
  method: string;
  body: unknown;
}

/**
 * Replaces fetch with a router over test handlers, keyed by "METHOD /path" (path without the API base or
 * query). Every call is recorded; an unhandled call fails the request with a 404 so it shows up in a test.
 */
export function stubFetch(handlers: Record<string, (call: FetchCall) => { status?: number; body: unknown }>) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call = { url, method, body };
    calls.push(call);
    const path = new URL(url, "http://localhost").pathname.replace(/^\/api\/v1/, "");
    const handler = handlers[`${method} ${path}`];
    const result = handler ? handler(call) : { status: 404, body: { error: { code: "not_found", message: "No handler" } } };
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}
