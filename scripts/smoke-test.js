const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "code-json");

const requiredJsonFiles = [
  "settings.json",
  "rooms.json",
  "hotspots.json",
];

const requiredFiles = [
  "index.html",
  "hotspot-admin.html",
  path.join("code-js", "server.js"),
  "package.json",
];

function fail(message) {
  console.error(`[smoke-test] ${message}`);
  process.exitCode = 1;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

for (const file of requiredFiles) {
  const fullPath = path.join(ROOT, file);
  if (!fs.existsSync(fullPath)) {
    fail(`Missing required file: ${file}`);
  }
}

const data = {};
for (const file of requiredJsonFiles) {
  const fullPath = path.join(DATA_DIR, file);
  if (!fs.existsSync(fullPath)) {
    fail(`Missing required JSON file: code-json/${file}`);
    continue;
  }

  try {
    data[file] = readJson(fullPath);
  } catch (error) {
    fail(`Invalid JSON in code-json/${file}: ${error.message}`);
  }
}

if (data["rooms.json"] && !Array.isArray(data["rooms.json"])) {
  fail("rooms.json must contain an array");
}

if (data["hotspots.json"] && (typeof data["hotspots.json"] !== "object" || Array.isArray(data["hotspots.json"]))) {
  fail("hotspots.json must contain an object keyed by room ID");
}

if (data["settings.json"] && (typeof data["settings.json"] !== "object" || Array.isArray(data["settings.json"]))) {
  fail("settings.json must contain an object");
}

if (process.exitCode) {
  process.exit();
}

console.log("[smoke-test] Required files exist and JSON data is parseable.");
