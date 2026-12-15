(() => {
  const box = $("#reader"),
    status = $("#scanStatus"),
    raw = $("#scanText"),
    thumb = $("#thumb"),
    pool = $("#pool");
  let job = 0,
    engine,
    choice,
    items,
    brand,
    pct;
  function load(path) {
    return new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = path;
      s.onload = ok;
      s.onerror = no;
      document.head.append(s);
    });
  }
  async function init() {
    if (!window.localOCR)
      await Promise.all(
        ["vendor/tesseract.min.js", "vendor/ocr-data.js"].map(load),
      );
    const url = URL.createObjectURL(
      new Blob(
        [
          `// Tesseract 6 needs language codes, not byte arrays, during initialization.
self.addEventListener("message",({data})=>{
 if(data.action==="initialize" && Array.isArray(data.payload.langs)) data.payload.langs=data.payload.langs.map(l=>l.code||l)
});
`,
          localOCR.worker,
        ],
        { type: "text/javascript" },
      ),
    );
    try {
      const langs = localOCR.languages
        .slice()
        .reverse()
        .map((l) => ({
          code: l.code,
          data: Uint8Array.from(atob(l.data), (c) => c.charCodeAt(0)),
        }));
      const w = await Tesseract.createWorker(langs, 1, {
        workerPath: url,
        workerBlobURL: false,
        cacheMethod: "none",
        errorHandler: console.warn,
      });
      await w.setParameters({ tessedit_pageseg_mode: "6" });
      return w;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function analyze() {
    const text = raw.value
      .normalize("NFKC")
      .replace(/([\u4e00-\u9fa5]) +(?=[\u4e00-\u9fa5])/g, "$1");
    brand = C.PLATFORM_PRESETS.find((p) =>
      text.toLowerCase().replace(/\s/g, "").includes(p.name.toLowerCase()),
    )?.name;
    const matches = [...text.matchAll(/(\d{1,3})\s*%/g)];
    pct = null;
    if (matches.length === 1) {
      const m = matches[0],
        line =
          text.slice(0, m.index).split("\n").pop() +
          text.slice(m.index + m[0].length).split("\n")[0];
      if (+m[1] <= 100)
        pct = /剩余|可用|left|remaining/i.test(line)
          ? +m[1]
          : /已用|used/i.test(line)
            ? 100 - m[1]
            : null;
    }
    const normalized = text
      .toLowerCase()
      .replace(/days?\b/g, "天")
      .replace(/hours?\b|hrs?\b/g, "小时")
      .replace(/minutes?\b|mins?\b/g, "分钟")
      .replace(/seconds?\b|secs?\b/g, "秒")
      .replace(/(\d)\s*d\b/g, "$1天")
      .replace(/(\d)\s*h\b/g, "$1小时")
      .replace(/(\d)\s*m\b/g, "$1分钟")
      .replace(/(\d)\s*s\b/g, "$1秒");
    const found = [];
    for (const line of normalized.split("\n")) {
      const priority = /重置|恢复|剩余|reset|left|remaining/.test(line) ? 1 : 0;
      for (const m of line.matchAll(
        /(?:\d+\s*(?:天|小时|分钟|秒|[dhms])(?:\s*(?:,|and|和)?\s*)){1,4}/g,
      )) {
        const phrase = m[0].trim().replace(/\s|,|and|和/g, "");
        if (N.parseNaturalInput(phrase).ok) found.push({ phrase, priority });
      }
      for (const m of line.matchAll(
        /(?:(\d+)\s*天\s*)?(\d{1,3}):([0-5]\d):([0-5]\d)/g,
      ))
        found.push({
          phrase:
            (m[1] ? m[1] + "天" : "") +
            m[2] +
            "小时" +
            m[3] +
            "分钟" +
            m[4] +
            "秒",
          priority,
        });
    }
    items = [
      ...new Set(
        found.sort((a, b) => b.priority - a.priority).map((x) => x.phrase),
      ),
    ];
    choice = items.length === 1 ? items[0] : "";
    show();
  }
  function show() {
    $("#choices").replaceChildren(
      ...items.map((x) => {
        const b = document.createElement("button");
        b.textContent = x;
        b.className = x === choice ? "active" : "";
        b.onclick = () => {
          choice = x;
          show();
        };
        return b;
      }),
    );
    $("#hint").textContent = [
      brand || "平台待填写",
      pct == null ? "余量未确定" : "剩余 " + pct + "%",
      choice
        ? "请核对倒计时和周期"
        : items.length
          ? "请选择实际剩余时间，避开额度周期标题"
          : "未识别出倒计时，可修改上方文字或手动录入",
    ].join(" · ");
    $("#fill").disabled = items.length > 0 && !choice;
  }
  async function scan(file) {
    if (!file || dialog.open) return;
    if (!box.open) box.showModal();
    const id = ++job;
    $("#review").hidden = thumb.hidden = true;
    $("#seen").value = local(Date.now());
    status.textContent = "正在本机识别…";
    try {
      if (file.size > 20 * 1024 * 1024) throw Error("图片过大");
      const img = await createImageBitmap(file);
      if (id !== job) {
        img.close();
        return;
      }
      const scale = Math.min(2.5, 2200 / img.width, 2200 / img.height);
      thumb.width = Math.round(img.width * scale);
      thumb.height = Math.round(img.height * scale);
      const ctx = thumb.getContext("2d");
      ctx.drawImage(img, 0, 0, thumb.width, thumb.height);
      img.close();
      thumb.hidden = false;
      const c = document.createElement("canvas");
      c.width = thumb.width;
      c.height = thumb.height;
      const g = c.getContext("2d"),
        data = ctx.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 64) sum += data[i + 1];
      g.filter =
        ((sum * 64) / data.length < 126 ? "invert(1) " : "") +
        "grayscale(1) contrast(1.5)";
      g.drawImage(thumb, 0, 0);
      const result = await Promise.race([
        (async () => {
          const w = await (engine ??= init());
          return w.recognize(c);
        })(),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("timeout")), 45000),
        ),
      ]);
      if (id !== job) return;
      raw.value = result.data.text.trim();
      status.textContent = "识别完成，请核对数字";
    } catch (e) {
      if (id !== job) return;
      console.warn(e);
      engine = null;
      raw.value = "";
      status.textContent = "未能识别，请裁小图片重试或输入文字";
    }
    pool.replaceChildren(
      new Option("新增额度池", ""),
      ...active().map(
        (p) =>
          new Option(
            p.platformName + " · " + p.name + " / " + p.accountAlias,
            p.id,
          ),
      ),
    );
    $("#review").hidden = false;
    analyze();
  }
  $("#scan").onclick = () => box.showModal();
  $("#dismiss").onclick = () => box.close();
  box.onclose = () => {
    job++;
    thumb.width = 0;
    thumb.hidden = $("#review").hidden = true;
    raw.value = status.textContent = "";
    $("#choices").replaceChildren();
  };
  $("#pick").onclick = () => $("#upload").click();
  $("#upload").onchange = (e) => {
    scan(e.target.files[0]);
    e.target.value = "";
  };
  raw.oninput = analyze;
  window.addEventListener("paste", (e) => {
    const wpDlg = document.getElementById("wallpaperDialog");
    if (wpDlg && wpDlg.open) return;
    const img = [...e.clipboardData.files].find((f) =>
      f.type.startsWith("image/"),
    );
    if (img && !dialog.open) {
      e.preventDefault();
      scan(img);
    }
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    const wpDlg = document.getElementById("wallpaperDialog");
    if (wpDlg && wpDlg.open) return;
    scan(e.dataTransfer.files[0]);
  });
  $("#fill").onclick = () => {
    const p = active().find((x) => x.id === pool.value),
      time = $("#seen").value;
    if (!time) return $("#seen").focus();
    box.close();
    edit(p, !!p);
    const f = form.elements;
    if (!p) {
      f.platformName.value = brand || "";
      f.platformName.dispatchEvent(new Event("input", { bubbles: true }));
    }
    f.observed.value = time;
    f.phrase.value = choice;
    if (pct != null) {
      f.remainingPercent.value = pct;
      f.remainingCount.value = "";
    }
    preview();
    f.phrase.focus();
  };
})();
