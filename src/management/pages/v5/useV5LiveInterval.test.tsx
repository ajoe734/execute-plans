// FE-COCKPIT-TENANT-READ-MODEL-20261209 — optional polling of useV5Live: only when asked, paused while the document is hidden.
import { act, cleanup, render, screen } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetV5LiveCacheForTests, useV5Live } from "./useV5Live";

function Probe({ loader, interval, cacheKey }: { loader: () => Promise<{ n: number }>; interval?: number; cacheKey: string }) {
  const { data } = useV5Live(loader, [], { cacheKey, refetchIntervalMs: interval });
  return <div data-testid="n">{data?.n ?? "none"}</div>;
}

describe("useV5Live refetchIntervalMs", () => {
  beforeEach(() => { vi.useFakeTimers(); __resetV5LiveCacheForTests(); });
  afterEach(() => { cleanup(); focusManager.setFocused(undefined); vi.useRealTimers(); __resetV5LiveCacheForTests(); });
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("reads again every interval while the document is visible", async () => {
    let n = 0;
    const loader = vi.fn(async () => ({ n: ++n }));
    render(<Probe loader={loader} interval={30_000} cacheKey="interval.on" />);
    await tick(0);
    expect(loader).toHaveBeenCalledTimes(1);
    await tick(29_999);
    expect(loader).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(loader).toHaveBeenCalledTimes(2);
    await tick(30_000);
    expect(loader).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("n")).toHaveTextContent("3");
  });

  it("does not read while the document is hidden", async () => {
    const loader = vi.fn(async () => ({ n: 1 }));
    render(<Probe loader={loader} interval={30_000} cacheKey="interval.hidden" />);
    await tick(0);
    focusManager.setFocused(false);
    await tick(90_000);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("keeps the default of no polling", async () => {
    const loader = vi.fn(async () => ({ n: 1 }));
    render(<Probe loader={loader} cacheKey="interval.off" />);
    await tick(0);
    await tick(300_000);
    expect(loader).toHaveBeenCalledTimes(1);
  });
});
