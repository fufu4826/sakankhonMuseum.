const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const HOTSPOTS_PATH = path.join(ROOT, "code-json", "hotspots.json");
const BACKUP_DIR = path.join(ROOT, "code-json", "backups");
const MODEL_DIR = path.join(ROOT, "models");
const TEXTURE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MTL_TEXTURE_KEYS = new Set(["map_ka", "map_kd", "map_ks", "map_ke", "map_ns", "map_d", "map_bump", "bump", "disp", "decal"]);

function toUrlPath(filePath) {
  return filePath.split(path.sep).join("/");
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function backup(filePath) {
  if (!fs.existsSync(filePath)) return;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const parsed = path.parse(filePath);
  const backupPath = path.join(BACKUP_DIR, `${parsed.name}-${timestamp()}${parsed.ext}`);
  fs.copyFileSync(filePath, backupPath);
}

function normalizeTextureName(value) {
  return String(value || "").replace(/\\/g, "/").split("/").pop();
}

function normalizeMtlFile(mtlPath) {
  const dir = path.dirname(mtlPath);
  const textureNames = new Set(
    fs.readdirSync(dir).filter((name) => TEXTURE_EXTENSIONS.has(path.extname(name).toLowerCase()))
  );
  const original = fs.readFileSync(mtlPath, "utf-8");
  let changed = false;

  const next = original
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(/^(\s*)(\S+)(\s+)(.*)$/);
      if (!match) return line;

      const [, leading, key, spacing, rest] = match;
      if (!MTL_TEXTURE_KEYS.has(key.toLowerCase())) return line;

      const tokens = rest.trim().split(/\s+/).filter(Boolean);
      const textureIndex = tokens.findIndex((token) => TEXTURE_EXTENSIONS.has(path.extname(token).toLowerCase()));
      if (textureIndex === -1) return line;

      let textureName = normalizeTextureName(tokens[textureIndex]);
      if (!textureNames.has(textureName)) {
        console.warn(`[repair-obj-materials] Missing texture beside MTL: ${textureName} for ${mtlPath}`);
        if (textureNames.size !== 1) return line;

        textureName = [...textureNames][0];
        console.warn(`[repair-obj-materials] Rewriting to only texture in folder: ${textureName}`);
      }

      if (tokens[textureIndex] !== textureName) {
        tokens[textureIndex] = textureName;
        changed = true;
      }

      return `${leading}${key}${spacing}${tokens.join(" ")}`;
    })
    .join("\n");

  if (changed) {
    backup(mtlPath);
    fs.writeFileSync(mtlPath, next, "utf-8");
    console.log(`[repair-obj-materials] Normalized MTL texture paths: ${mtlPath}`);
  }
}

function findMtlForObj(objUrl) {
  const objPath = path.join(ROOT, objUrl.replace(/\//g, path.sep));
  const dir = path.dirname(objPath);
  if (!objPath.startsWith(MODEL_DIR) || !fs.existsSync(dir)) return null;

  const mtlFiles = fs.readdirSync(dir).filter((name) => path.extname(name).toLowerCase() === ".mtl");
  if (!mtlFiles.length) return null;

  const objBase = path.basename(objPath, path.extname(objPath));
  const exact = mtlFiles.find((name) => path.basename(name, path.extname(name)) === objBase);
  const mtlName = exact || mtlFiles[0];
  const mtlPath = path.join(dir, mtlName);
  return {
    path: mtlPath,
    url: toUrlPath(path.relative(ROOT, mtlPath)),
    resourcePath: `${toUrlPath(path.relative(ROOT, dir))}/`,
  };
}

function main() {
  const hotspots = JSON.parse(fs.readFileSync(HOTSPOTS_PATH, "utf-8"));
  let changedHotspots = false;

  for (const list of Object.values(hotspots)) {
    if (!Array.isArray(list)) continue;

    for (const hotspot of list) {
      const model = hotspot && hotspot.model;
      if (!model || model.format !== "obj" || !model.src) continue;

      const mtl = findMtlForObj(model.src);
      if (!mtl) {
        console.warn(`[repair-obj-materials] OBJ has no MTL file in its folder: ${model.src}`);
        continue;
      }

      normalizeMtlFile(mtl.path);

      if (!model.mtl || !model.resourcePath) {
        model.mtl = mtl.url;
        model.resourcePath = mtl.resourcePath;
        changedHotspots = true;
        console.log(`[repair-obj-materials] Repaired hotspot model MTL: ${model.src}`);
      }
    }
  }

  if (changedHotspots) {
    backup(HOTSPOTS_PATH);
    fs.writeFileSync(HOTSPOTS_PATH, `${JSON.stringify(hotspots, null, 2)}\n`, "utf-8");
  }
}

main();
