import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCENT_KEY, CONTRAST_KEY, MODE_KEY, applyTheme, readAccent, readContrast, readMode, resolveAccent, resolveTheme, restoreContrast, setAccent, setContrast, setMode } from "../apps/mini-app/src/logic/theme";

function setup(scheme?: "light" | "dark") {
  const local = new Map<string, string>();
  const device = new Map<string, string>();
  const dataset: Record<string, string> = {};
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k),
  };
  (globalThis as Record<string, unknown>).document = { documentElement: { dataset } };
  (globalThis as Record<string, unknown>).window = { Telegram: { WebApp: {
    colorScheme: scheme,
    isVersionAtLeast: () => true,
    DeviceStorage: {
      setItem: (k: string, v: string) => device.set(k, v),
      getItem: (k: string, cb: (e: string | null, v?: string | null) => void) => cb(null, device.get(k) ?? null),
      removeItem: (k: string) => device.delete(k),
    },
  } } };
  return { local, device, dataset };
}

test("dark is the default whatever Telegram uses; light and Telegram's scheme are choices; contrast wins", () => {
  assert.equal(resolveTheme(false, "dark", "light"), "dark", "the brand default ignores a light Telegram");
  assert.equal(resolveTheme(false, "light", "dark"), "light");
  assert.equal(resolveTheme(false, "telegram", "light"), "light");
  assert.equal(resolveTheme(false, "telegram", undefined), "dark", "no Telegram scheme: dark");
  assert.equal(resolveTheme(true, "light", "light"), "contrast");
});

test("the chosen mode is stored (dark by removing it), mirrored to DeviceStorage and applied", () => {
  const { local, device, dataset } = setup("light");
  assert.equal(readMode(), "dark");
  applyTheme();
  assert.equal(dataset.theme, "dark", "a light Telegram does not override the brand default");
  setMode("telegram");
  assert.equal(dataset.theme, "light");
  assert.equal(local.get(MODE_KEY), "telegram");
  assert.equal(device.get(MODE_KEY), "telegram");
  setMode("light");
  assert.equal(readMode(), "light");
  setMode("dark");
  assert.equal(local.has(MODE_KEY), false);
  assert.equal(dataset.theme, "dark");
});

test("turning high contrast on and off repaints and is mirrored to DeviceStorage", () => {
  const { local, device, dataset } = setup("dark");
  applyTheme();
  assert.equal(dataset.theme, "dark");
  setContrast(true);
  assert.equal(dataset.theme, "contrast");
  assert.equal(readContrast(), true);
  assert.equal(local.get(CONTRAST_KEY), "1");
  assert.equal(device.get(CONTRAST_KEY), "1");
  setContrast(false);
  assert.equal(dataset.theme, "dark");
  assert.equal(device.has(CONTRAST_KEY), false);
});

test("turning contrast off with no Telegram scheme goes back to dark, not to contrast", () => {
  const { dataset } = setup(undefined);
  setContrast(true);
  assert.equal(dataset.theme, "contrast");
  setContrast(false);
  assert.equal(dataset.theme, "dark");
});

test("a preference the WebView forgot comes back from DeviceStorage and is applied", async () => {
  const { device, dataset } = setup("light");
  device.set(CONTRAST_KEY, "1");
  applyTheme();
  assert.equal(dataset.theme, "dark", "nothing local yet: the default");
  restoreContrast();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dataset.theme, "contrast");
  device.clear();
  device.set(MODE_KEY, "light");
  setContrast(false);
  restoreContrast();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dataset.theme, "light", "the chosen mode comes back too");
});


test("the red accent applies to light and dark, not to high contrast", () => {
  assert.equal(resolveAccent("red", "light"), "red");
  assert.equal(resolveAccent("red", "dark"), "red");
  assert.equal(resolveAccent("red", null), "red");
  assert.equal(resolveAccent("red", "contrast"), null);
  assert.equal(resolveAccent("green", "dark"), null);
});

test("choosing red repaints, survives high contrast toggling and is mirrored to DeviceStorage", () => {
  const { local, device, dataset } = setup("light");
  applyTheme();
  assert.equal(dataset.accent, undefined);
  setAccent("red");
  assert.equal(readAccent(), "red");
  assert.equal(dataset.accent, "red");
  assert.equal(local.get(ACCENT_KEY), "red");
  assert.equal(device.get(ACCENT_KEY), "red");
  setContrast(true);
  assert.equal(dataset.theme, "contrast");
  assert.equal(dataset.accent, undefined, "high contrast keeps its own colours");
  setContrast(false);
  assert.equal(dataset.accent, "red", "and red comes back after");
  setAccent("green");
  assert.equal(dataset.accent, undefined);
  assert.equal(local.has(ACCENT_KEY), false);
  assert.equal(device.has(ACCENT_KEY), false);
});
