import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollWhileVisible } from "./poll-while-visible";

let hidden = false;

function setHidden(value: boolean) {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("pollWhileVisible", async () => {
  it("runs at once when never run, then once per period", async () => {
    const task = vi.fn();
    const stop = pollWhileVisible(task, 60_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(task).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("waits for the rest of the period when the data is still fresh", async () => {
    const task = vi.fn();
    pollWhileVisible(task, 60_000, Date.now() - 50_000);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("does nothing while hidden and catches up when shown again", async () => {
    const task = vi.fn();
    pollWhileVisible(task, 60_000, Date.now());
    setHidden(true);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(task).not.toHaveBeenCalled();
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("does not run again when shown before the period ends", async () => {
    const task = vi.fn();
    pollWhileVisible(task, 60_000, Date.now());
    setHidden(true);
    await vi.advanceTimersByTimeAsync(20_000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(39_000);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(task).toHaveBeenCalledTimes(1);
  });
});
