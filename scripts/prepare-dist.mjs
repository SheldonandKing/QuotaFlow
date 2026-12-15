import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");

function ensureVendorOcr() {
  const required = [
    path.join(root, "vendor", "ocr-data.js"),
    path.join(root, "vendor", "tesseract.min.js"),
  ];
  if (required.every((p) => fs.existsSync(p))) {
    return;
  }
  console.log("[prepare-dist] Generating vendor OCR assets via scripts/pack-ocr.mjs...");
  execFileSync(process.execPath, [path.join(root, "scripts", "pack-ocr.mjs")], {
    cwd: root,
    stdio: "inherit",
  });
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

ensureVendorOcr();

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const entries = [
  ["index.html", "index.html"],
  ["QuotaFlow.ico", "QuotaFlow.ico"],
  ["src", "src"],
  ["styles", "styles"],
  ["assets/wallpapers", "assets/wallpapers"],
  ["vendor", "vendor"],
];

for (const [relSrc, relDest] of entries) {
  const srcPath = path.join(root, relSrc);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing required runtime asset: ${relSrc}`);
  }
  copyRecursive(srcPath, path.join(distDir, relDest));
}

console.log(`[prepare-dist] Built clean frontend bundle at ${distDir}`);
