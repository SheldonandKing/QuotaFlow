import fs from "node:fs";
const read = (p) => fs.readFileSync("node_modules/" + p);
const worker = [
  "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "tesseract.js/dist/worker.min.js",
]
  .map((p) => read(p).toString())
  .join("\n;\n");
const languages = ["eng", "chi_sim"].map((code) => ({
  code,
  data: read(
    "@tesseract.js-data/" +
      code +
      "/4.0.0_best_int/" +
      code +
      ".traineddata.gz",
  ).toString("base64"),
}));
fs.mkdirSync("vendor", { recursive: true });
fs.writeFileSync(
  "vendor/ocr-data.js",
  "window.localOCR=" + JSON.stringify({ worker, languages }) + ";",
);
fs.writeFileSync(
  "vendor/tesseract.min.js",
  read("tesseract.js/dist/tesseract.min.js"),
);
for (const file of [
  "tesseract.js/LICENSE.md",
  "tesseract.js-core/LICENSE",
  "tesseract.js/dist/tesseract.min.js.LICENSE.txt",
  "tesseract.js/dist/worker.min.js.LICENSE.txt",
])
  fs.writeFileSync("vendor/" + file.replaceAll("/", "-"), read(file));
