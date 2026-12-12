import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const icons = [16, 32, 48, 128];
export const runtimeFiles = [
  "manifest.json", "popup.html", "popup.css", "popup.js", "pricing.js", "extractor.js",
  ...icons.map(size => `icons/icon${size}.png`)
];

export function verifyManifest(manifest) {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.name, "ProfileTrim — Klaviyo Billing & Active Profile Tier Checker");
  assert.equal(manifest.short_name, "ProfileTrim");
  assert.equal(manifest.description, "Check how many inactive Klaviyo profiles separate you from the next cheaper plan tier. Local tab read, zero API keys.");
  assert.ok(manifest.name.length <= 75 && manifest.short_name.length <= 12 && manifest.description.length <= 132);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
  for (const key of ["host_permissions", "optional_permissions", "optional_host_permissions", "background", "content_scripts"]) {
    assert.ok(!(key in manifest), `Unexpected manifest field: ${key}`);
  }
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  assert.equal(manifest.action.default_popup, "popup.html");
  for (const size of icons) {
    const path = `icons/icon${size}.png`;
    assert.equal(manifest.icons[size], path);
    assert.equal(manifest.action.default_icon[size], path);
    const png = readFileSync(join(root, path));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
  }
}

function build() {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  verifyManifest(manifest);
  const target = join(root, "dist", `profiletrim-klaviyo-checker-v${manifest.version}.zip`);
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), ".stage-"));
  const zip = join(stage, "package.zip");
  try {
    execFileSync("zip", ["-q", "-X", "-9", zip, ...runtimeFiles], { cwd: root });
    execFileSync("unzip", ["-tqq", zip]);
    const entries = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n");
    assert.deepEqual(entries.sort(), [...runtimeFiles].sort());
    let sourceBytes = 0;
    for (const file of runtimeFiles) {
      const expected = readFileSync(join(root, file));
      assert.ok(expected.length > 0, `Empty file: ${file}`);
      assert.deepEqual(execFileSync("unzip", ["-p", zip, file]), expected);
      sourceBytes += expected.length;
    }
    const size = statSync(zip).size;
    assert.ok(size > 0 && size <= sourceBytes + 1024 * entries.length, "Unexpected ZIP size");
    renameSync(zip, target);
    console.log(`Verified ${entries.length} runtime files · ${size.toLocaleString("en-US")} bytes\n${target}`);
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
