/**
 * End-to-end browser checks against a running site (dev or production build).
 *
 *   BASE_URL=http://localhost:3000 CHROME=/usr/bin/google-chrome \
 *   ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD=… node tests/e2e.mjs [--admin-flow]
 *
 * --admin-flow additionally applies the first open suggestion in the review queue and expects
 * the worker (run separately) to publish it. Use only against a disposable database.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource.*404/.test(m.text()) && errors.push(m.text()));
const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push(["ok", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message.split("\n")[0]]);
  }
}

await check("home: the strip moves through the year with the keyboard and opens a day", async () => {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const dial = page.getByRole("slider");
  // the year plays through once on arrival; wait for it to settle on the latest day
  await page.waitForTimeout(500);
  await page.waitForFunction(() => {
    const s = document.querySelector('[role="slider"]');
    return s?.getAttribute("aria-busy") === "false" && s.getAttribute("aria-valuenow") === s.getAttribute("aria-valuemax");
  });
  const latest = Number(await dial.getAttribute("aria-valuenow"));
  await dial.focus();
  await page.keyboard.press("ArrowLeft");
  const now = Number(await dial.getAttribute("aria-valuenow"));
  assert.ok(now < latest, `expected an earlier day than ${latest}, got ${now}`);
  assert.match(await dial.getAttribute("aria-valuetext"), new RegExp(`^Day ${now}, `));
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`/archive/day/${now}$`));
});

await check("day page: arrow keys go to the neighbouring day", async () => {
  await page.goto(`${BASE}/archive/day/100`, { waitUntil: "networkidle" });
  await page.keyboard.press("ArrowRight");
  await page.waitForURL(/\/archive\/day\/101$/);
  await page.getByText("Posted to Instagram", { exact: true }).first().waitFor();
});

await check("archive: viewer opens, steps with arrows, closes with Escape", async () => {
  await page.goto(`${BASE}/archive?y=2026&m=3`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^Day 60,/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  assert.match(await dialog.getAttribute("aria-label"), /^Day 60,/);
  await page.keyboard.press("ArrowRight");
  assert.match(await dialog.getAttribute("aria-label"), /^Day 61,/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

await check("archive: newest photographs come first", async () => {
  await page.goto(`${BASE}/archive`, { waitUntil: "networkidle" });
  const labels = await page.getByRole("button", { name: /^Day \d+,/ }).evaluateAll((els) =>
    els.slice(0, 40).map((e) => Number(e.getAttribute("aria-label").match(/^Day (\d+)/)[1])));
  assert.ok(labels.length > 1);
  for (let i = 1; i < labels.length; i++) assert.ok(labels[i] <= labels[i - 1], `day ${labels[i]} after ${labels[i - 1]}`);
});

await check("archive: calendar shows exactly the month's photographs and marks the rest", async () => {
  await page.goto(`${BASE}/archive?y=2026&m=10&view=calendar`, { waitUntil: "networkidle" });
  const reported = Number((await page.getByText(/photographs in October 2026/).innerText()).match(/^(\d+)/)[1]);
  const shown = await page.getByRole("button", { name: /^Day \d+, \d+ October 2026/ }).count();
  assert.equal(shown, reported);
  const empty = await page.locator("ol.grid-cols-7 > li > div.border").count();
  assert.equal(empty, 31 - reported);
});

await check("compare: zoom and layout are written to a shareable URL", async () => {
  await page.goto(`${BASE}/compare?a=1&b=200`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Slider" }).click();
  await page.waitForFunction(() => location.search.includes("mode=slider") && location.search.includes("z="));
  const url = page.url();
  const fresh = await ctx.newPage();
  // A second tab's link prefetches never let the network go idle, so wait for the page itself.
  await fresh.goto(url, { waitUntil: "load" });
  await fresh.getByRole("button", { name: "Slider" }).waitFor();
  assert.equal(await fresh.getByRole("button", { name: "Slider" }).getAttribute("aria-pressed"), "true");
  assert.match(await fresh.locator("span.numeral.w-10").innerText(), /1\.4×/);
  await fresh.close();
});

await check("timeline: day-number navigation", async () => {
  await page.goto(`${BASE}/timeline`, { waitUntil: "networkidle" });
  await page.getByLabel("Day number").fill("150");
  await page.getByRole("button", { name: "Open day" }).click();
  await page.waitForURL(/\/archive\/day\/150$/);
});

await check("evolution: composites are labelled", async () => {
  await page.goto(`${BASE}/evolution`, { waitUntil: "networkidle" });
  assert.ok(await page.getByText("Composite", { exact: true }).first().isVisible());
  await page.getByLabel("Original").check();
  assert.ok(await page.getByText("Original photograph").isVisible());
});

await check("wall: zoom controls work and a click opens the day", async () => {
  await page.goto(`${BASE}/wall`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Zoom in" }).click();
  const box = await page.getByRole("application").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForURL(/\/archive\/day\/\d+$/);
});

await check("security: public pages expose no private data", async () => {
  for (const path of ["/", "/archive", "/archive/day/1"]) {
    const html = await (await fetch(`${BASE}${path}`)).text();
    assert.ok(!/originals\/|media_key|Device ID|39CFAB86/.test(html), `leak on ${path}`);
  }
  const r = await fetch(`${BASE}/media/..%2F..%2Fetc%2Fpasswd`);
  assert.equal(r.status, 404);
  const admin = await fetch(`${BASE}/admin/media/originals/x.jpg`);
  assert.equal(admin.status, 401);
  const reval = await fetch(`${BASE}/api/revalidate`, { method: "POST", headers: { authorization: "Bearer wrong" } });
  assert.equal(reval.status, 401);
});

if (process.env.ADMIN_EMAIL) {
  await check("admin: anonymous visitors are sent to sign in", async () => {
    await page.goto(`${BASE}/admin/review`);
    await page.waitForURL(/\/admin\/login$/);
  });
  await check("admin: wrong password is refused", async () => {
    await page.getByLabel("Email").fill(process.env.ADMIN_EMAIL);
    await page.getByLabel("Password").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    const alert = page.locator('p[role="alert"]');
    await alert.waitFor();
    assert.match(await alert.innerText(), /incorrect/);
  });
  await check("admin: sign in and see the overview", async () => {
    await page.getByLabel("Password").fill(process.env.ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/admin$/);
    await page.getByText("Public, verified photographs").waitFor();
  });
  await check("admin: review queue lists the suggestions", async () => {
    await page.goto(`${BASE}/admin/review`, { waitUntil: "networkidle" });
    const n = await page.getByRole("button", { name: "Apply suggestion" }).count();
    assert.ok(n >= 1, "no suggestions");
  });
  await check("admin: every admin page renders", async () => {
    for (const p of ["/admin", "/admin/photos", "/admin/photos?f=review", "/admin/imports", "/admin/processing", "/admin/settings"]) {
      const res = await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
      assert.equal(res.status(), 200, p);
      assert.equal(await page.getByText("Application error").count(), 0, p);
      assert.ok(page.url().includes(p.split("?")[0]), `redirected away from ${p}`);
      await page.getByRole("button", { name: "Sign out" }).waitFor({ timeout: 10000 });
    }
  });
  if (process.argv.includes("--admin-flow")) {
    await check("admin: apply the Day 288 → 298 suggestion", async () => {
      await page.goto(`${BASE}/admin/review`, { waitUntil: "networkidle" });
      const card = page.locator("li", { hasText: "set the day number to 298" }).first();
      await card.getByRole("button", { name: "Apply suggestion" }).click();
      await page.waitForURL(/\/admin\/review$/);
      await page.goto(`${BASE}/admin/review`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Review" }).waitFor();
      assert.equal(await page.getByText("set the day number to 298").count(), 0);
    });
  }
}

await browser.close();
for (const r of results) console.log(r.join("  "));
if (errors.length) console.log("browser errors:\n" + [...new Set(errors)].map((e) => "  " + JSON.stringify(e).slice(0, 400)).join("\n"));
process.exit(results.some((r) => r[0] === "FAIL") || errors.length ? 1 : 0);
