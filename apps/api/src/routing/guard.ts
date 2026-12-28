import type { LatLon, Profile, RouteResult, RoutingProvider, TableResult } from "./types.js";
import { RoutingUnavailableError } from "./types.js";

export interface GuardOptions {
  minIntervalMs: number;
  maxQueue: number;
  failureThreshold: number;
  openMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class GuardedProvider implements RoutingProvider {
  readonly name: string;
  private nextSlot = 0;
  private queued = 0;
  private failures = 0;
  private openUntil = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly inner: RoutingProvider,
    private readonly opts: GuardOptions,
  ) {
    this.name = inner.name;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get circuitOpen(): boolean {
    return this.now() < this.openUntil;
  }

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.circuitOpen) throw new RoutingUnavailableError("routing temporarily disabled after repeated failures");
    if (this.queued >= this.opts.maxQueue) throw new RoutingUnavailableError("routing is busy");
    this.queued += 1;
    try {
      const start = Math.max(this.now(), this.nextSlot);
      this.nextSlot = start + this.opts.minIntervalMs;
      const wait = start - this.now();
      if (wait > 0) await this.sleep(wait);
    } finally {
      this.queued -= 1;
    }
    try {
      const out = await fn();
      this.failures = 0;
      return out;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.opts.failureThreshold) {
        this.openUntil = this.now() + this.opts.openMs;
        this.failures = 0;
      }
      throw err;
    }
  }

  table(origin: LatLon, destinations: LatLon[], profile: Profile): Promise<TableResult> {
    return this.run(() => this.inner.table(origin, destinations, profile));
  }

  route(origin: LatLon, destination: LatLon, profile: Profile): Promise<RouteResult | null> {
    return this.run(() => this.inner.route(origin, destination, profile));
  }
}
