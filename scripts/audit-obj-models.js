const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const HOTSPOTS_PATH = path.join(ROOT, "code-json", "hotspots.json");
const BACKUP_DIR = path.join(ROOT, "code-json", "backups");
const MODEL_DIR = path.join(ROOT, "models");
const PORT = Number(process.env.AUDIT_PORT || 8013);
const BASE_URL = `http://localhost:${PORT}`;
const TEXTURE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MTL_TEXTURE_KEYS = new Set(["map_ka", "map_kd", "map_ks", "map_ke", "map_ns", "map_d", "map_bump", "bump", "disp", "decal"]);

function toUrlPath(filePath) {
  return filePath.split(path.sep).join("/");
}

function fromUrlPath(urlPath) {
  return path.join(ROOT, String(urlPath || "").replace(/\//g, path.sep));
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function backup(filePath) {
  if (!fs.existsSync(filePath)) return null;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const parsed = path.parse(filePath);
  const backupPath = path.join(BACKUP_DIR, `${parsed.name}-${timestamp()}${parsed.ext}`);
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

function isObjModel(model) {
  if (!model || typeof model !== "object") return false;
  const src = String(model.src || "");
  return model.format === "obj" || /\.obj(?:$|[?#])/i.test(src);
}

function findObjModels(hotspots) {
  const found = [];
  for (const [roomId, list] of Object.entries(hotspots)) {
    if (!Array.isArray(list)) continue;
    list.forEach((hotspot, index) => {
      if (isObjModel(hotspot && hotspot.model)) {
        found.push({ roomId, index, hotspotId: hotspot.id || "", model: hotspot.model });
      }
    });
  }
  return found;
}

function findNearbyMtl(objPath) {
  const dir = path.dirname(objPath);
  if (!objPath.startsWith(MODEL_DIR) || !fs.existsSync(dir)) return null;
  const mtlFiles = fs.readdirSync(dir).filter((name) => path.extname(name).toLowerCase() === ".mtl");
  if (!mtlFiles.length) return null;
  const objBase = path.basename(objPath, path.extname(objPath));
  const exact = mtlFiles.find((name) => path.basename(name, path.extname(name)) === objBase);
  return path.join(dir, exact || mtlFiles[0]);
}

function parseMtlTextureRefs(mtlText) {
  const refs = [];
  const lines = mtlText.split(/\r?\n/);
  lines.forEach((line, lineIndex) => {
    const match = line.match(/^(\s*)(\S+)(\s+)(.*)$/);
    if (!match) return;
    const [, leading, key, spacing, rest] = match;
    if (!MTL_TEXTURE_KEYS.has(key.toLowerCase())) return;
    const tokens = rest.trim().split(/\s+/).filter(Boolean);
    const textureIndex = tokens.findIndex((token) => TEXTURE_EXTENSIONS.has(path.extname(token).toLowerCase()));
    if (textureIndex === -1) return;
    refs.push({ lineIndex, leading, key, spacing, tokens, textureIndex, raw: tokens[textureIndex] });
  });
  return refs;
}

function normalizeTextureToken(raw) {
  return String(raw || "").replace(/\\/g, "/").split("/").pop();
}

function normalizeMtlTextures(mtlPath, reportItem) {
  const dir = path.dirname(mtlPath);
  const textureFiles = fs.readdirSync(dir).filter((name) => TEXTURE_EXTENSIONS.has(path.extname(name).toLowerCase()));
  const textureSet = new Set(textureFiles);
  const original = fs.readFileSync(mtlPath, "utf-8");
  const lines = original.split(/\r?\n/);
  const refs = parseMtlTextureRefs(original);
  let changed = false;

  for (const ref of refs) {
    let normalized = normalizeTextureToken(ref.raw);
    if (!textureSet.has(normalized)) {
      reportItem.missingTextures.push(ref.raw);
      if (textureFiles.length === 1) {
        normalized = textureFiles[0];
        reportItem.repairs.push(`Rewrote missing texture reference "${ref.raw}" to nearby texture "${normalized}"`);
      } else {
        continue;
      }
    }

    if (ref.raw !== normalized || ref.raw.includes("\\")) {
      ref.tokens[ref.textureIndex] = normalized;
      lines[ref.lineIndex] = `${ref.leading}${ref.key}${ref.spacing}${ref.tokens.join(" ")}`;
      changed = true;
      if (ref.raw !== normalized) reportItem.repairs.push(`Normalized MTL texture path "${ref.raw}" to "${normalized}"`);
    }
  }

  if (changed) {
    backup(mtlPath);
    fs.writeFileSync(mtlPath, lines.join("\n"), "utf-8");
  }

  return parseMtlTextureRefs(fs.readFileSync(mtlPath, "utf-8")).map((ref) => ref.raw);
}

function requestUrl(urlPath) {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}/${encodeURI(urlPath)}`, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", () => resolve(0));
    req.setTimeout(10000, () => {
      req.destroy();
      resolve(0);
    });
  });
}

function waitForServer() {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (Date.now() - started > 15000) return reject(new Error("Audit server did not start"));
      const status = await requestUrl("api/health");
      if (status === 200) return resolve();
      setTimeout(tick, 250);
    };
    tick();
  });
}

async function audit() {
  const hotspots = JSON.parse(fs.readFileSync(HOTSPOTS_PATH, "utf-8"));
  const models = findObjModels(hotspots);
  let hotspotsChanged = false;
  const report = {
    totalObjModels: models.length,
    pass: [],
    repaired: [],
    skippedConvertedGlb: [],
    missingMtl: [],
    missingTextures: [],
    brokenMetadata: [],
    mayRenderWhite: [],
  };

  for (const [roomId, list] of Object.entries(hotspots)) {
    if (!Array.isArray(list)) continue;
    list.forEach((hotspot, index) => {
      const model = hotspot && hotspot.model;
      if (model && model.sourceFormat === "obj" && /\.glb(?:$|[?#])/i.test(String(model.src || ""))) {
        report.skippedConvertedGlb.push({
          roomId,
          hotspotIndex: index,
          hotspotId: hotspot.id || "",
          src: model.src,
          reason: "Converted GLB uses model-viewer, not OBJLoader/MTLLoader",
        });
      }
    });
  }

  for (const item of models) {
    const { model } = item;
    const result = {
      roomId: item.roomId,
      hotspotIndex: item.index,
      hotspotId: item.hotspotId,
      src: model.src || "",
      mtl: model.mtl || "",
      resourcePath: model.resourcePath || "",
      textures: [],
      repairs: [],
      errors: [],
      missingTextures: [],
      http: {},
    };

    if (model.format !== "obj") {
      model.format = "obj";
      result.repairs.push("Set model.format to obj");
      hotspotsChanged = true;
    }
    if (model.sourceFormat !== "obj") {
      model.sourceFormat = "obj";
      result.repairs.push("Set model.sourceFormat to obj");
      hotspotsChanged = true;
    }

    if (!model.src || model.src.includes("\\")) {
      const nextSrc = String(model.src || "").replace(/\\/g, "/");
      if (nextSrc !== model.src) {
        model.src = nextSrc;
        result.src = nextSrc;
        result.repairs.push("Normalized OBJ src slashes");
        hotspotsChanged = true;
      }
    }

    const objPath = fromUrlPath(model.src);
    if (!model.src || !fs.existsSync(objPath)) {
      result.errors.push("OBJ file missing");
      report.brokenMetadata.push(result);
      report.mayRenderWhite.push(result);
      continue;
    }

    const expectedResourcePath = `${toUrlPath(path.relative(ROOT, path.dirname(objPath)))}/`;
    if (model.resourcePath !== expectedResourcePath) {
      model.resourcePath = expectedResourcePath;
      result.resourcePath = expectedResourcePath;
      result.repairs.push(`Fixed resourcePath to ${expectedResourcePath}`);
      hotspotsChanged = true;
    }

    let mtlPath = model.mtl ? fromUrlPath(model.mtl) : null;
    if (!model.mtl || !fs.existsSync(mtlPath)) {
      const nearbyMtl = findNearbyMtl(objPath);
      if (nearbyMtl) {
        model.mtl = toUrlPath(path.relative(ROOT, nearbyMtl));
        mtlPath = nearbyMtl;
        result.mtl = model.mtl;
        result.repairs.push(`Linked nearby MTL ${model.mtl}`);
        hotspotsChanged = true;
      } else {
        result.errors.push("MTL file missing");
        report.missingMtl.push(result);
        report.mayRenderWhite.push(result);
        continue;
      }
    }

    if (model.mtl.includes("\\")) {
      model.mtl = model.mtl.replace(/\\/g, "/");
      result.mtl = model.mtl;
      result.repairs.push("Normalized MTL path slashes");
      hotspotsChanged = true;
    }

    const textureRefs = normalizeMtlTextures(mtlPath, result);
    const mtlDir = path.dirname(mtlPath);
    result.textures = textureRefs.map((texture) => toUrlPath(path.relative(ROOT, path.join(mtlDir, texture))));

    for (const texture of textureRefs) {
      const texturePath = path.join(mtlDir, texture);
      if (!fs.existsSync(texturePath)) {
        result.errors.push(`Texture file missing: ${texture}`);
        if (!result.missingTextures.includes(texture)) result.missingTextures.push(texture);
      }
      if (texture.includes("\\")) {
        result.errors.push(`Texture path is not browser-safe: ${texture}`);
      }
    }

    result.http.obj = await requestUrl(model.src);
    result.http.mtl = await requestUrl(model.mtl);
    for (const textureUrl of result.textures) {
      result.http[textureUrl] = await requestUrl(textureUrl);
    }

    if (result.http.obj !== 200) result.errors.push(`OBJ HTTP status ${result.http.obj}`);
    if (result.http.mtl !== 200) result.errors.push(`MTL HTTP status ${result.http.mtl}`);
    for (const textureUrl of result.textures) {
      if (result.http[textureUrl] !== 200) result.errors.push(`Texture HTTP status ${result.http[textureUrl]}: ${textureUrl}`);
    }

    if (!result.textures.length) {
      result.errors.push("MTL has no supported texture map references");
      report.mayRenderWhite.push(result);
    }

    if (result.repairs.length) report.repaired.push(result);
    if (result.missingTextures.length) report.missingTextures.push(result);
    if (result.errors.length) {
      if (!report.brokenMetadata.includes(result)) report.brokenMetadata.push(result);
      if (!report.mayRenderWhite.includes(result)) report.mayRenderWhite.push(result);
    } else {
      report.pass.push(result);
    }
  }

  if (hotspotsChanged) {
    backup(HOTSPOTS_PATH);
    fs.writeFileSync(HOTSPOTS_PATH, `${JSON.stringify(hotspots, null, 2)}\n`, "utf-8");
  }

  return report;
}

async function main() {
  const server = spawn(process.execPath, ["code-js/server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let serverLogs = "";
  server.stdout.on("data", (chunk) => { serverLogs += chunk.toString(); });
  server.stderr.on("data", (chunk) => { serverLogs += chunk.toString(); });

  try {
    await waitForServer();
    const report = await audit();
    console.log(JSON.stringify(report, null, 2));
    if (report.missingMtl.length || report.missingTextures.length || report.brokenMetadata.length || report.mayRenderWhite.length) {
      process.exitCode = 1;
    }
  } finally {
    server.kill();
    if (serverLogs.trim() && process.env.AUDIT_VERBOSE) console.error(serverLogs.trim());
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
