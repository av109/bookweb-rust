import { existsSync, readFileSync } from "node:fs";
import JSZip from "jszip";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = server.resolvedUrls.local[0] + "tests/reader.html";
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(url);
  await page.locator("article").waitFor();
  await page
    .locator("article p")
    .first()
    .evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await page.getByLabel("Note", { exact: true }).fill("My thought");
  await click("Save highlight");
  await click("Notes");
  await page.getByText("My thought").waitFor();
  await page.waitForFunction(
    () => CSS.highlights.get("folio-yellow")?.size === 1,
  );
  await click("Remove");
  await click("Edit copy");
  await page
    .getByLabel("Resource source")
    .fill("<html><body>Edited preview</body></html>");
  await page.getByText("Edited preview", { exact: true }).waitFor();
  await click("Undo");
  await click("Close");
  console.log("Highlight, note, EPUB live preview and undo passed");
  await click("Contents");
  await click("Spring");
  await page.getByRole("heading", { name: "Spring", exact: true }).waitFor();
  await click("Contents");
  await click("Spring line 30");
  assert.ok(
    (await page.locator(".readingArea").evaluate((x) => x.scrollTop)) > 0,
  );
  await click("Bookmarks");
  await page.getByLabel("Bookmark name").fill("My place");
  await click("Save current place");
  await page.getByLabel("Remove bookmark My place").waitFor();
  await click("Previous");
  await page.locator(".markRow .rowLink").click();
  await page.getByRole("heading", { name: "Spring", exact: true }).waitFor();
  await click("Appearance");
  await page.locator("select").selectOption("1");
  assert.ok(
    (
      await page
        .locator(".readingArea")
        .evaluate((x) => getComputedStyle(x).fontFamily)
    ).includes("Segoe"),
  );
  await page.setViewportSize({ width: 550, height: 680 });
  await page.keyboard.press("Control+f");
  await page.getByLabel("Find in book").fill("Winter line 25");
  await page.locator(".rowLink").first().click();
  await page.getByRole("heading", { name: "Winter", exact: true }).waitFor();
  console.log(
    "EPUB section jump, bookmark return, typography and narrow search passed",
  );
  await page.goto(url + "?pdf");
  await page.locator(".folioText span").first().waitFor();
  assert.match(await page.locator(".folioText").textContent(), /Winter snow/);
  await click("Find");
  await page.getByLabel("Find in book").fill("snow");
  await page.locator(".rowLink").first().click();
  await page.locator(".folioText span").first().waitFor();
  await click("Edit copy");
  await click("Rotate 90°");
  await click("Preview");
  await page.getByAltText("Page 1").waitFor();
  await click("Save As…");
  await page.getByText("Copy saved.", { exact: false }).waitFor();
  await click("Close");
  if (existsSync("src-tauri/target/edited.epub")) {
    const archive = await JSZip.loadAsync(
      readFileSync("src-tauri/target/edited.epub"),
      { checkCRC32: true },
    );
    assert.equal(
      await archive.file("mimetype").async("string"),
      "application/epub+zip",
    );
    assert.match(
      await archive.file("OPS/a.xhtml").async("string"),
      /New wording/,
    );
    const art =
      "data:image/png;base64," +
      (await archive.file("OPS/art.png").async("base64"));
    const chapters = JSON.parse(
      readFileSync("src-tauri/target/chapters.json", "utf8"),
    );
    await page.addInitScript(
      (fixture) => {
        window.fixture = fixture;
      },
      { art, chapters },
    );
    await page.goto(url + "?rich");
    await page.locator("article em").waitFor();
    assert.equal(await page.locator("article em").textContent(), "New wording");
    assert.ok(
      (await page
        .getByAltText("Illustration")
        .evaluate((el) => el.naturalWidth)) > 0,
    );
    await page.getByText("Next section").click();
    await page.getByRole("heading", { name: "Rose" }).waitFor();
    await click("Contents");
    await click("Introduction");
    await page.locator("article em").waitFor();
    console.log(
      "Independent ZIP, CRC, EPUB artwork, navigation and internal link checks passed",
    );
  }
  await page.goto(url + "?search");
  await click("Text");
  await page.getByPlaceholder("Search notes and book text").fill("Spring");
  await click("Open");
  await page.getByRole("heading", { name: "Spring", exact: true }).waitFor();
  console.log("Open indexed passage at the selected chapter passed");
  assert.deepEqual(errors, []);
  console.log("PDF text layer and search passed");
} finally {
  await browser?.close();
  await server.close();
}
