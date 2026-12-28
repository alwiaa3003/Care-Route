import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WakeNotice } from "./WakeNotice";

function Request({ answerAfterMs }: { answerAfterMs: number }) {
  useQuery({
    queryKey: ["slow"],
    queryFn: () => new Promise((resolve) => setTimeout(() => resolve("ok"), answerAfterMs)),
  });
  return null;
}

function renderWith(answerAfterMs: number, client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <WakeNotice />
      <Request answerAfterMs={answerAfterMs} />
    </QueryClientProvider>,
  );
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("WakeNotice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stays hidden when the server answers quickly", async () => {
    renderWith(1_000);
    await pass(10_000);
    expect(screen.queryByText(/waking up/)).toBeNull();
  });

  it("appears during a slow first load and goes away once the server answers", async () => {
    renderWith(30_000);
    await pass(6_000);
    expect(screen.getByText(/waking up/)).toBeInTheDocument();
    await pass(25_000);
    expect(screen.queryByText(/waking up/)).toBeNull();
  });

  it("stays hidden when the server has answered recently", async () => {
    const client = new QueryClient();
    client.setQueryData(["earlier"], "ok");
    renderWith(30_000, client);
    await pass(10_000);
    expect(screen.queryByText(/waking up/)).toBeNull();
  });
});
