#!/usr/bin/env node
/**
 * Phone layout check: signs in as admin, team leader and agent, opens every page at 360px and 390px, and fails when
 *   - the document scrolls sideways (scrollWidth > innerWidth), on the page or with a dialog open, or a dialog sits
 *     partly off-screen;
 *   - a visible link or button is less than 44px tall (WCAG 2.5.5 / our own minimum), except inline text links
 *     inside running text and the short allowlist below.
 *
 * Read-only: it only opens dialogs (never confirms one) and never presses Apply, Save, Delete or similar.
 *
 *   BASE_URL=http://localhost:3100 node scripts/check-mobile.mjs
 *
 * Needs Playwright with Chromium (`npx playwright install chromium`). Exits 1 on any failure.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const PASSWORD = process.env.CHECK_PASSWORD || "Demo@12345";
const WIDTHS = [360, 390];
const MIN_TARGET = 44;
const USERS = [
  { role: "admin", email: "admin@agency.in" },
  { role: "tl", email: "tl@agency.in" },
  { role: "agent", email: "agent@agency.in" },
];
const PAGES = [
  "/dashboard", "/calling", "/leads", "/leads/new", "/leads/import", "/followups", "/sales", "/sales/import",
  "/earnings", "/leaderboard", "/ai", "/cards", "/team", "/audit", "/settings", "/change-password",
];

/**
 * Targets that may be smaller than 44px, as CSS selectors. Inline text links inside a sentence (an <a> displayed
 * inline whose parent is a paragraph or a list item of running text) are allowed without being listed here.
 */
const SMALL_TARGET_ALLOWLIST = [
  "a[href='#main']", // "Skip to content": off-screen until focused, then fixed and padded
  ".recharts-wrapper *", // chart internals (legend items are not links)
];

/** Dialog triggers worth opening (they only open a form or a confirmation). Never anything matching DANGER. */
const OPENER = /^(add card|add link|change$|update|edit profile|edit |add template|send link|objection|handle objection|record consent|consent|mark applied|record payment|pay |void payment|create sale|what to say)/i;
const DANGER = /erase|delete|remove|sign out|log ?out|turn off|deactivate|disable|apply \d|apply$|save|confirm|skip/i;
const MAX_DIALOGS_PER_PAGE = 4;

const failures = [];
const fail = (ctx, msg) => {
  failures.push(`${ctx}: ${msg}`);
  console.log(`  FAIL ${msg}`);
};

/** Runs in the page: sideways overflow and the elements that stick out. */
function overflowProbe() {
  const vw = window.innerWidth;
  const sw = document.documentElement.scrollWidth;
  const out = [];
  if (sw > vw) {
    const name = (el) => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += `#${el.id}`;
      const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
      if (cls) s += `.${cls}`;
      const text = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30);
      return text ? `${s} "${text}"` : s;
    };
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.right > vw + 1 || r.left < -1) {
        // Report the outermost offender only: skip children of an element already reported.
        if (out.some((o) => o.el.contains(el))) continue;
        // Content inside its own horizontal scroller is fine as long as the scroller fits.
        let p = el.parentElement, scrolled = false;
        while (p && p !== document.body) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") {
            const pr = p.getBoundingClientRect();
            if (pr.right <= vw + 1 && pr.left >= -1) { scrolled = true; break; }
          }
          p = p.parentElement;
        }
        if (!scrolled) out.push({ el, desc: `${name(el)} [${Math.round(r.left)}..${Math.round(r.right)}]` });
      }
      if (out.length >= 5) break;
    }
  }
  const dialogs = [...document.querySelectorAll("dialog[open]")].map((d) => {
    const r = d.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top) };
  });
  return { vw, sw, offenders: out.map((o) => o.desc), dialogs };
}

/** Runs in the page: visible links and buttons under the minimum height. */
function targetProbe({ min, allow }) {
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false; // sr-only and collapsed
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
    if (el.closest("[aria-hidden='true'], [inert]")) return false;
    // A modal dialog makes the page behind it inert: only check its contents then.
    const modal = document.querySelector("dialog[open]");
    if (modal && !modal.contains(el)) return false;
    return true;
  };
  const inlineText = (el) => {
    if (el.tagName !== "A") return false;
    if (getComputedStyle(el).display !== "inline") return false;
    const block = el.parentElement?.closest("p, li, dd, td, label, small");
    if (!block) return false;
    // Running text: the block has words of its own besides the link.
    const own = (block.textContent || "").replace(el.textContent || "", "").trim();
    return own.length >= 3;
  };
  const label = (el) => (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 40);
  const bad = [];
  for (const el of document.querySelectorAll("a[href], button, [role='button'], [role='menuitem'], summary")) {
    if (!isVisible(el)) continue;
    if (allow.some((sel) => el.matches(sel))) continue;
    if (inlineText(el)) continue;
    const h = el.getBoundingClientRect().height;
    if (h + 0.5 < min) bad.push(`${el.tagName.toLowerCase()} "${label(el)}" ${Math.round(h)}px`);
  }
  return [...new Set(bad)];
}

async function checkState(page, ctx) {
  const o = await page.evaluate(overflowProbe);
  if (o.sw > o.vw) fail(ctx, `scrolls sideways: scrollWidth ${o.sw} > ${o.vw}${o.offenders.length ? ` — ${o.offenders.join("; ")}` : ""}`);
  for (const d of o.dialogs) {
    if (d.left < -1 || d.right > o.vw + 1) fail(ctx, `dialog off-screen: x ${d.left}..${d.right} in ${o.vw}px`);
  }
  const small = await page.evaluate(targetProbe, { min: MIN_TARGET, allow: SMALL_TARGET_ALLOWLIST });
  for (const s of small) fail(ctx, `tap target under ${MIN_TARGET}px: ${s}`);
  const squeezed = await page.evaluate(squeezeProbe);
  for (const s of squeezed) fail(ctx, `text squeezed into a narrow column: ${s}`);
}

/** Text crushed by a flex sibling: a block of words that is very narrow but very tall (one word or letter per line). */
function squeezeProbe() {
  const out = [];
  for (const el of document.querySelectorAll("main p, main h1, main h2, main h3, main span, main label, main li")) {
    const text = (el.textContent || "").trim();
    if (text.length < 20) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.width < 80 && r.height > 160) out.push(`"${text.slice(0, 40)}" is ${Math.round(r.width)}px wide and ${Math.round(r.height)}px tall`);
    if (out.length >= 5) break;
  }
  return out;
}

async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(250);
}

/** Opens each safe dialog trigger on the page, checks it, and closes it again with Escape. */
async function checkDialogs(page, ctx) {
  const buttons = page.locator("main button:visible");
  const n = await buttons.count();
  const seen = new Set();
  let opened = 0;
  for (let i = 0; i < n && opened < MAX_DIALOGS_PER_PAGE; i++) {
    const b = buttons.nth(i);
    const name = ((await b.getAttribute("aria-label").catch(() => null)) || (await b.innerText().catch(() => "")) || "").trim().replace(/\s+/g, " ");
    if (!name || !OPENER.test(name) || DANGER.test(name) || seen.has(name)) continue;
    if ((await b.getAttribute("type")) === "submit" || (await b.isDisabled())) continue;
    seen.add(name);
    await b.click({ timeout: 3000 }).catch(() => {});
    const dlg = page.locator("dialog[open]");
    const appeared = await dlg.first().waitFor({ state: "visible", timeout: 1500 }).then(() => true).catch(() => false);
    if (!appeared) continue;
    opened++;
    await page.waitForTimeout(300);
    console.log(`  dialog "${name}"`);
    await checkState(page, `${ctx} [dialog "${name}"]`);
    await page.keyboard.press("Escape");
    await dlg.first().waitFor({ state: "hidden", timeout: 2000 }).catch(() => {});
  }
}

/**
 * Admin only: uploads the app's own sample report and previews it (never applies), then checks the preview, that
 * every "Create sale" button is fully on screen without scrolling anything sideways, and opens the Create sale dialog.
 * Any step that cannot be reached is a failure, so a broken preview cannot pass silently.
 */
async function checkImportPreview(page, ctx) {
  const res = await page.request.get(`${BASE_URL}/sales/import/sample`);
  if (!res.ok()) return fail(ctx, `sample report not available (${res.status()})`);
  const input = page.locator("input[type=file]");
  if (!(await input.count())) return fail(ctx, "no file input on the import page");
  await input.first().setInputFiles({ name: "sample.csv", mimeType: "text/csv", buffer: await res.body() });
  const preview = page.getByRole("button", { name: /^preview matches$/i });
  // isVisible() does not wait; the file is parsed in the browser first, so wait for step 2 to appear.
  const shown = await preview.waitFor({ state: "visible", timeout: 10000 }).then(() => true).catch(() => false);
  if (!shown || (await preview.isDisabled())) {
    return fail(ctx, "Preview matches is missing or disabled after uploading the sample report");
  }
  await preview.click();
  await page.getByText("3. Review and apply").waitFor({ timeout: 20000 }).catch(() => {});
  await settle(page);
  console.log("  after preview");
  const pctx = `${ctx} [after preview]`;
  await checkState(page, pctx);

  // Every visible Create sale button must sit inside the screen as laid out, not only inside a sideways scroller.
  const create = page.locator("main button:visible", { hasText: /^\s*create sale\s*$/i });
  const n = await create.count();
  if (!n) return fail(pctx, "no visible Create sale button (the sample report has rows with no sale)");
  const vw = page.viewportSize().width;
  for (let i = 0; i < n; i++) {
    const box = await create.nth(i).boundingBox();
    if (box && (box.x < 0 || box.x + box.width > vw + 1)) fail(pctx, `Create sale button ${i + 1} is off-screen: x ${Math.round(box.x)}..${Math.round(box.x + box.width)} in ${vw}px`);
  }
  await create.first().click();
  const dlg = page.locator("dialog[open]").first();
  if (!(await dlg.waitFor({ state: "visible", timeout: 3000 }).then(() => true).catch(() => false))) return fail(pctx, "Create sale did not open a dialog");
  // Wait for the dialog's choices to load so the real form is measured, not the loading line.
  await dlg.locator("select").first().waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  console.log('  dialog "Create sale"');
  await checkState(page, `${pctx} [dialog "Create sale"]`);
  // A select whose chosen text is cut off on a phone hides what was picked.
  const clipped = await dlg.locator("select").evaluateAll((els) => {
    const ctx2d = document.createElement("canvas").getContext("2d");
    return els
      .filter((s) => {
        if (!s.offsetWidth || s.selectedIndex < 0) return false;
        const cs = getComputedStyle(s);
        ctx2d.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return ctx2d.measureText(s.options[s.selectedIndex].text).width > room + 1;
      })
      .map((s) => s.id || s.name || "select");
  });
  for (const id of clipped) fail(`${pctx} [dialog "Create sale"]`, `select #${id} cuts off its text`);
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden", timeout: 2000 }).catch(() => {});
}

async function login(page, email) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login") || u.pathname.startsWith("/login/verify"), { timeout: 20000 }).catch(() => {}),
    page.click("button[type=submit]"),
  ]);
  const path = new URL(page.url()).pathname;
  if (path.startsWith("/login")) throw new Error(`could not sign in as ${email} (still on ${path}; two-step sign-in or a wrong password?)`);
}

async function run() {
  const browser = await chromium.launch();
  try {
    for (const width of WIDTHS) {
      // Signed out: the sign-in page.
      {
        const context = await browser.newContext({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        const page = await context.newPage();
        const ctx = `${width}px signed out /login`;
        console.log(ctx);
        await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
        await settle(page);
        await checkState(page, ctx);
        await context.close();
      }
      for (const u of USERS) {
        const context = await browser.newContext({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        const page = await context.newPage();
        try {
          await login(page, u.email);
        } catch (e) {
          fail(`${width}px ${u.role}`, e.message);
          await context.close();
          continue;
        }
        if (new URL(page.url()).pathname.startsWith("/change-password")) {
          console.log(`${width}px ${u.role}: must change the password first; only /change-password is checked`);
        }
        const pages = [...PAGES];
        // One lead detail page and, for managers, one agent's earnings page.
        await page.goto(`${BASE_URL}/leads`, { waitUntil: "domcontentloaded" });
        await settle(page);
        const lead = await page.locator("main a[href^='/leads/c'], main a[href^='/leads/']").evaluateAll((as) =>
          as.map((a) => a.getAttribute("href")).find((h) => h && /^\/leads\/[^/?]+$/.test(h) && !/\/(new|import)$/.test(h)),
        );
        if (lead) pages.push(lead);
        await page.goto(`${BASE_URL}/earnings`, { waitUntil: "domcontentloaded" });
        await settle(page);
        const agent = await page.locator("main a[href*='agent=']").first().getAttribute("href").catch(() => null);
        if (agent) pages.push(agent);

        for (const path of pages) {
          const ctx = `${width}px ${u.role} ${path}`;
          console.log(ctx);
          const resp = await page.goto(`${BASE_URL}${path}`, { waitUntil: "domcontentloaded" }).catch((e) => {
            fail(ctx, `could not open: ${e.message}`);
            return null;
          });
          if (!resp) continue;
          await settle(page);
          await checkState(page, ctx);
          await checkDialogs(page, ctx);
          if (path === "/sales/import" && u.role === "admin" && resp.status() < 400) await checkImportPreview(page, ctx);
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

run()
  .then(() => {
    if (failures.length) {
      console.log(`\n${failures.length} failure(s):`);
      for (const f of failures) console.log(`- ${f}`);
      process.exit(1);
    }
    console.log("\nAll pages fit 360px and 390px and every tap target is at least 44px.");
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
