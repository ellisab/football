import assert from "node:assert/strict";
import test from "node:test";
import { REFRESH_INTERVAL_MS, scheduleVisibleRefresh } from "./visible-refresh";

test("hidden starts wait, visible ticks use 45s, rapid toggles coalesce and teardown cancels", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100_000 });
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: doc },
    window: { configurable: true, value: globalThis },
  });
  const calls: string[] = [];
  const setVisible = async (visible: boolean) => {
    doc.visibilityState = visible ? "visible" : "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  };
  const stop = scheduleVisibleRefresh(
    () => {
      calls.push("tick");
    },
    () => {
      calls.push("start");
    },
  );
  try {
    assert.equal(calls.length, 0);
    await setVisible(true);
    assert.deepEqual(calls, ["start"]);
    assert.equal(REFRESH_INTERVAL_MS, 45000);
    t.mock.timers.tick(45000);
    await Promise.resolve();
    assert.deepEqual(calls, ["start", "tick"]);
    await setVisible(false);
    await setVisible(true);
    assert.equal(calls.length, 2);
    await setVisible(false);
    t.mock.timers.tick(90000);
    assert.equal(calls.length, 2);
    await setVisible(true);
    assert.equal(calls.length, 3);
    stop();
    t.mock.timers.tick(90000);
    await setVisible(true);
    assert.equal(calls.length, 3);
  } finally {
    stop();
    for (const key of ["window", "document"]) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("quiet standings wake early for kickoff and stop at completion", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100000 });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: doc },
    window: { configurable: true, value: globalThis },
  });
  let deadline: number | null = Date.now() + 120000;
  const calls: number[] = [];
  const stop = scheduleVisibleRefresh(
    () => {
      calls.push(Date.now());
      deadline = calls.length === 1 ? Date.now() + 45000 : null;
    },
    () => {},
    () => deadline,
  );
  try {
    await Promise.resolve();
    t.mock.timers.tick(119999);
    assert.equal(calls.length, 0);
    t.mock.timers.tick(1);
    await Promise.resolve();
    t.mock.timers.tick(45000);
    await Promise.resolve();
    t.mock.timers.tick(600000);
    assert.deepEqual(calls, [220000, 265000]);
  } finally {
    stop();
    for (const key of ["window", "document"]) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
