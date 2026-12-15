const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge" });
  try {
    let p = await b.newPage();
    p.on("console", (m) => console.log(m.text().slice(0, 250)));
    p.on("pageerror", (e) => console.log(e.message));
    await p.context().setOffline(true);
    await p.goto(
      require("node:url").pathToFileURL(
        require("node:path").resolve("index.html"),
      ).href,
    );
    for (let text of [
      "Claude\nResets in 3 days 5 hours\n72% remaining",
      "Gemini\n剩余 63%\n距离重置 2天4小时30分钟",
    ]) {
      await p.evaluate(async (text) => {
        let c = document.createElement("canvas");
        c.width = 520;
        c.height = 180;
        let g = c.getContext("2d");
        g.fillStyle = "#171717";
        g.fillRect(0, 0, 520, 180);
        g.fillStyle = "white";
        g.font = "26px Microsoft YaHei";
        text
          .split("\n")
          .forEach((line, i) => g.fillText(line, 20, 45 + i * 52));
        let dt = new DataTransfer();
        dt.items.add(
          new File([await new Promise((r) => c.toBlob(r))], "t.png", {
            type: "image/png",
          }),
        );
        window.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: dt }),
        );
      }, text);
      await p.waitForSelector("#review", { timeout: 9000 });
      console.log(
        await p.inputValue("#scanText"),
        await p.innerText("#choices"),
        await p.innerText("#hint"),
      );
      await p.click("#fill");
      const assert = require("node:assert/strict");
      const en = text.includes("Claude");
      assert.equal(
        await p.inputValue("[name=phrase]"),
        en ? "3天5小时" : "2天4小时30分钟",
      );
      assert.equal(
        await p.inputValue("[name=remainingPercent]"),
        en ? "72" : "63",
      );
      assert.equal(
        await p.inputValue("[name=platformName]"),
        en ? "Claude" : "Gemini",
      );
      assert.ok((await p.innerText(".preview")).includes("估算"));
      await p.click("[data-a=close]");
    }
    await p.click("#scan");
    await p.evaluate(() => {
      const x = document.querySelector("#scanText");
      x.value = "5 hours limit\nResets in 2 hours 30 minutes";
      x.dispatchEvent(new Event("input"));
    });
    require("node:assert/strict").equal(
      await p.locator("#choices button").count(),
      2,
    );
    require("node:assert/strict").ok(await p.isDisabled("#fill"));
    console.log("offline OCR passed");
  } finally {
    await b.close();
  }
})();
