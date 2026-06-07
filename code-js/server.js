const express = require("express");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const multer = require("multer");
const obj2gltf = require("obj2gltf");
const fbx2gltf = require("fbx2gltf");

const app = express();
const PORT = Number(process.env.PORT || 8000);
const ROOT = path.join(__dirname, "..");
const uploadModelForm = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024, files: 12 },
});

const SETTINGS_PATH = path.join(ROOT, "code-json", "settings.json");
const HOTSPOTS_PATH = path.join(ROOT, "code-json", "hotspots.json");
const ROOMS_PATH = path.join(ROOT, "code-json", "rooms.json");
const BACKUP_DIR = path.join(ROOT, "code-json", "backups");
const imgDir = path.join(ROOT, "img");
const modelDir = path.join(ROOT, "models");
const threeDir = path.join(ROOT, "node_modules", "three");
const modelViewerDistDir = path.join(ROOT, "node_modules", "@google", "model-viewer", "dist");
const TEXTURE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MTL_TEXTURE_KEYS = new Set([
  "map_ka",
  "map_kd",
  "map_ks",
  "map_ke",
  "map_ns",
  "map_d",
  "map_bump",
  "bump",
  "disp",
  "decal",
]);

for (const dir of [imgDir, modelDir, BACKUP_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

app.use(express.json({ limit: "50mb" }));
app.use("/api/upload", express.raw({ type: "application/octet-stream", limit: "500mb" }));
app.use("/api/upload-model", express.raw({ type: "application/octet-stream", limit: "500mb" }));

app.use((req, res, next) => {
  if (req.path.endsWith(".html") || req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  next();
});

app.get("/", (req, res) => res.redirect("/index.html"));
app.get("/index.html", (req, res) => res.sendFile(path.join(ROOT, "index.html")));
app.get("/hotspot-admin.html", (req, res) => res.sendFile(path.join(ROOT, "hotspot-admin.html")));
app.use(express.static(path.join(ROOT, "room"), { index: false }));
app.use(express.static(path.join(ROOT, "img"), { index: false }));
app.use(express.static(path.join(ROOT, "audio"), { index: false }));
app.use("/room", express.static(path.join(ROOT, "room"), { index: false }));
app.use("/img", express.static(path.join(ROOT, "img"), { index: false }));
app.use("/audio", express.static(path.join(ROOT, "audio"), { index: false }));
app.use("/models", express.static(path.join(ROOT, "models"), { index: false }));
app.use("/vendor/three2", express.static(threeDir, { index: false }));
app.use("/vendor/model-viewer2", express.static(modelViewerDistDir, { index: false }));
app.use("/test-fixtures", express.static(path.join(ROOT, "test-fixtures"), { index: false }));

function safeWriteJSON(filePath, data) {
  createJSONBackup(filePath);
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  fs.renameSync(tmp, filePath);
}

function readJSON(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function createJSONBackup(filePath) {
  if (!fs.existsSync(filePath)) return null;

  const parsed = path.parse(filePath);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(BACKUP_DIR, `${parsed.name}-${stamp}${parsed.ext}`);
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

function normalizeRoomPayload(body = {}) {
  return {
    name: String(body.name || "").trim(),
    file: String(body.file || "").trim(),
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validationError(message, details = []) {
  const error = new Error(message);
  error.statusCode = 400;
  error.details = details;
  return error;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function hasPathTraversal(value) {
  const normalized = String(value || "").replace(/\\/g, "/");
  return normalized.startsWith("/") || normalized.includes("../") || normalized.includes("..\\");
}

function validateAssetPath(value, fieldName, details, options = {}) {
  if (value === undefined || value === null || value === "") {
    if (options.required) details.push(`${fieldName} is required`);
    return;
  }

  if (typeof value !== "string") {
    details.push(`${fieldName} must be a string`);
    return;
  }

  if (value.length > 500) details.push(`${fieldName} is too long`);
  if (hasPathTraversal(value)) details.push(`${fieldName} must be a relative asset path without '..'`);
}

function validateRoom(room, options = {}) {
  const details = [];

  if (!isPlainObject(room)) {
    throw validationError("Room must be an object");
  }

  if (options.requireId && (!Number.isInteger(room.id) || room.id < 0)) {
    details.push("id must be a non-negative integer");
  }

  if (typeof room.name !== "string" || !room.name.trim()) {
    details.push("name is required");
  } else if (room.name.trim().length > 120) {
    details.push("name must be 120 characters or fewer");
  }

  validateAssetPath(room.file, "file", details, { required: true });

  if (details.length) throw validationError("Invalid room data", details);
}

function validateRooms(rooms) {
  if (!Array.isArray(rooms)) {
    throw validationError("Rooms payload must be an array");
  }

  const seenIds = new Set();
  const details = [];

  rooms.forEach((room, index) => {
    try {
      validateRoom(room, { requireId: true });
    } catch (error) {
      details.push(...(error.details || [error.message]).map((detail) => `rooms[${index}].${detail}`));
    }

    if (seenIds.has(room.id)) {
      details.push(`rooms[${index}].id duplicates another room`);
    }
    seenIds.add(room.id);
  });

  if (details.length) throw validationError("Invalid rooms data", details);
}

function validateSettings(settings) {
  const details = [];

  if (!isPlainObject(settings)) {
    throw validationError("Settings payload must be an object");
  }

  const camera = settings.camera;
  const controls = settings.controls;
  const hotspot = settings.hotspot;
  const pano = settings.pano;

  if (!isPlainObject(camera)) details.push("camera must be an object");
  if (!isPlainObject(controls)) details.push("controls must be an object");
  if (!isPlainObject(hotspot)) details.push("hotspot must be an object");
  if (!isPlainObject(pano)) details.push("pano must be an object");

  if (isPlainObject(camera)) {
    ["fov", "zoom", "near", "far"].forEach((field) => {
      if (!isFiniteNumber(camera[field]) || camera[field] <= 0) details.push(`camera.${field} must be a positive number`);
    });
    if (camera.near >= camera.far) details.push("camera.near must be less than camera.far");
  }

  if (isPlainObject(controls)) {
    if (typeof controls.lockHorizontal !== "boolean") details.push("controls.lockHorizontal must be a boolean");
    if (typeof controls.enableZoom !== "boolean") details.push("controls.enableZoom must be a boolean");
    ["rotateSpeed", "autoRotateSpeed"].forEach((field) => {
      if (!isFiniteNumber(controls[field])) details.push(`controls.${field} must be a number`);
    });
  }

  if (isPlainObject(hotspot)) {
    ["yawOffset", "frontDotThreshold", "showMarginPx"].forEach((field) => {
      if (!isFiniteNumber(hotspot[field])) details.push(`hotspot.${field} must be a number`);
    });
    if (typeof hotspot.invertYaw !== "boolean") details.push("hotspot.invertYaw must be a boolean");
  }

  if (isPlainObject(pano)) {
    if (!["auto", "sphere", "cylinder"].includes(pano.mode)) details.push("pano.mode must be auto, sphere, or cylinder");
    if (!isPlainObject(pano.sphere)) details.push("pano.sphere must be an object");
    if (!isPlainObject(pano.cylinder)) details.push("pano.cylinder must be an object");

    if (isPlainObject(pano.sphere)) {
      ["radius", "hotspotRadius", "widthSegments", "heightSegments"].forEach((field) => {
        if (!isFiniteNumber(pano.sphere[field]) || pano.sphere[field] <= 0) details.push(`pano.sphere.${field} must be a positive number`);
      });
    }

    if (isPlainObject(pano.cylinder)) {
      ["radius", "height", "radialSegments", "hotspotRadius"].forEach((field) => {
        if (!isFiniteNumber(pano.cylinder[field]) || pano.cylinder[field] <= 0) details.push(`pano.cylinder.${field} must be a positive number`);
      });
    }
  }

  if (details.length) throw validationError("Invalid settings data", details);
}

function validateModel(model, details, prefix) {
  if (model === undefined || model === null) return;
  if (!isPlainObject(model)) {
    details.push(`${prefix}.model must be an object or null`);
    return;
  }

  validateAssetPath(model.src, `${prefix}.model.src`, details, { required: true });
  if (model.format !== undefined && !["glb", "obj"].includes(model.format)) {
    details.push(`${prefix}.model.format must be glb or obj`);
  }
  if (model.sourceFormat !== undefined && typeof model.sourceFormat !== "string") {
    details.push(`${prefix}.model.sourceFormat must be a string`);
  }
  if (model.converted !== undefined && typeof model.converted !== "boolean") {
    details.push(`${prefix}.model.converted must be a boolean`);
  }
  validateAssetPath(model.mtl, `${prefix}.model.mtl`, details);
  validateAssetPath(model.resourcePath, `${prefix}.model.resourcePath`, details);
  if (model.textures !== undefined) {
    if (!Array.isArray(model.textures)) {
      details.push(`${prefix}.model.textures must be an array`);
    } else {
      model.textures.forEach((texturePath, index) => validateAssetPath(texturePath, `${prefix}.model.textures[${index}]`, details));
    }
  }
}

function validateHotspot(hotspot, details, prefix) {
  if (!isPlainObject(hotspot)) {
    details.push(`${prefix} must be an object`);
    return;
  }

  if (typeof hotspot.id !== "string" || !hotspot.id.trim()) details.push(`${prefix}.id is required`);
  if (typeof hotspot.label !== "string" || !hotspot.label.trim()) details.push(`${prefix}.label is required`);
  if (!isFiniteNumber(hotspot.yaw)) details.push(`${prefix}.yaw must be a number`);
  if (!isFiniteNumber(hotspot.pitch)) details.push(`${prefix}.pitch must be a number`);

  if (
    hotspot.targetScene !== undefined &&
    hotspot.targetScene !== null &&
    hotspot.targetScene !== "none" &&
    !["string", "number"].includes(typeof hotspot.targetScene)
  ) {
    details.push(`${prefix}.targetScene must be a room ID, null, or "none"`);
  }

  if (hotspot.title !== undefined && typeof hotspot.title !== "string") details.push(`${prefix}.title must be a string`);
  if (hotspot.text !== undefined && typeof hotspot.text !== "string") details.push(`${prefix}.text must be a string`);
  if (hotspot.audio !== undefined) validateAssetPath(hotspot.audio, `${prefix}.audio`, details);

  if (hotspot.media !== undefined) {
    if (!Array.isArray(hotspot.media)) {
      details.push(`${prefix}.media must be an array`);
    } else {
      hotspot.media.forEach((mediaPath, index) => validateAssetPath(mediaPath, `${prefix}.media[${index}]`, details));
    }
  }

  validateModel(hotspot.model, details, prefix);
}

function validateHotspots(payload) {
  if (!isPlainObject(payload)) {
    throw validationError("Hotspots payload must be an object keyed by room ID");
  }

  const details = [];

  Object.entries(payload).forEach(([roomId, list]) => {
    if (!/^\d+$/.test(String(roomId))) details.push(`"${roomId}" is not a valid room ID key`);
    if (!Array.isArray(list)) {
      details.push(`hotspots["${roomId}"] must be an array`);
      return;
    }

    const seenIds = new Set();
    list.forEach((hotspot, index) => {
      validateHotspot(hotspot, details, `hotspots["${roomId}"][${index}]`);
      if (hotspot && seenIds.has(hotspot.id)) {
        details.push(`hotspots["${roomId}"][${index}].id duplicates another hotspot in the room`);
      }
      if (hotspot) seenIds.add(hotspot.id);
    });
  });

  if (details.length) throw validationError("Invalid hotspots data", details);
}

function sendError(res, fallbackMessage, error) {
  const status = error.statusCode || 500;
  res.status(status).json({
    ok: false,
    error: status === 400 ? error.message : fallbackMessage,
    details: error.details || undefined,
    detail: status === 400 ? undefined : String(error),
  });
}

function safeBaseName(input) {
  return decodeURIComponent(input).replace(/[^a-zA-Z0-9ก-๙_-]/g, "-");
}

function buildUniqueName(originalName, nextExt = "") {
  const ext = nextExt || path.extname(originalName);
  const base = path.basename(originalName, path.extname(originalName));
  return `${safeBaseName(base)}-${Date.now()}${ext}`;
}

function safeUploadFileName(name) {
  return path
    .basename(String(name || "upload.bin"))
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-");
}

function normalizeTextureReferenceName(name) {
  return safeUploadFileName(String(name || "").replace(/\\/g, "/").split("/").pop());
}

function getUploadExt(file) {
  return path.extname(file.originalname || "").toLowerCase();
}

function normalizeObjMtllibReferences(objText, mtlName) {
  let replaced = false;
  const nextText = objText.replace(/^(\s*mtllib\s+).+$/gim, (line, prefix) => {
    replaced = true;
    return `${prefix}${mtlName}`;
  });

  if (!replaced) {
    return `mtllib ${mtlName}\n${objText}`;
  }

  return nextText;
}

function normalizeMtlTextureReferences(mtlText, textureFiles, targetDir) {
  const textureNames = new Set(textureFiles.map((file) => file.originalname));
  const referencedTextures = new Set();
  const missingTextures = [];

  const normalizedText = mtlText
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(/^(\s*)(\S+)(\s+)(.*)$/);
      if (!match) return line;

      const [, leading, key, spacing, rest] = match;
      if (!MTL_TEXTURE_KEYS.has(key.toLowerCase())) return line;

      const suffixMatch = rest.match(/(\s*)$/);
      const suffix = suffixMatch ? suffixMatch[1] : "";
      const body = suffix ? rest.slice(0, -suffix.length) : rest;
      const tokens = body.trim().split(/\s+/).filter(Boolean);
      const textureIndex = tokens.findLastIndex((token) => TEXTURE_EXTENSIONS.has(path.extname(token).toLowerCase()));

      if (textureIndex === -1) {
        console.warn(`[model-upload] MTL texture directive has no supported texture path: ${line}`);
        return line;
      }

      let normalizedName = normalizeTextureReferenceName(tokens[textureIndex]);

      if (!textureNames.has(normalizedName)) {
        console.warn(`[model-upload] MTL references missing texture "${normalizedName}" in ${targetDir}`);
        missingTextures.push(normalizedName);
      }

      referencedTextures.add(normalizedName);
      tokens[textureIndex] = normalizedName;
      return `${leading}${key}${spacing}${tokens.join(" ")}${suffix}`;
    })
    .join("\n");

  if (missingTextures.length) {
    const uniqueMissing = [...new Set(missingTextures)];
    throw new Error(`MTL references missing texture file(s): ${uniqueMissing.join(", ")}`);
  }

  for (const textureFile of textureFiles) {
    if (!referencedTextures.has(textureFile.originalname)) {
      console.warn(`[model-upload] Uploaded texture not referenced by MTL: ${textureFile.originalname}`);
    }
  }

  return normalizedText;
}

async function removeIfExists(filePath) {
  try {
    await fsp.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function convertObjToGlb(sourcePath, targetPath) {
  const glb = await obj2gltf(sourcePath, { binary: true });
  await fsp.writeFile(targetPath, glb);
}

async function convertFbxToGlb(sourcePath, targetPath) {
  await fbx2gltf(sourcePath, targetPath, []);
}

async function saveSingleModelUpload(originalName, body) {
  const originalExt = path.extname(originalName).toLowerCase();
  const sourceName = buildUniqueName(originalName);
  const sourcePath = path.join(modelDir, sourceName);
  const targetName = buildUniqueName(originalName, ".glb");
  const targetPath = path.join(modelDir, targetName);

  await fsp.writeFile(sourcePath, body);

  try {
    if (originalExt === ".glb") {
      await fsp.rename(sourcePath, targetPath);
    } else if (originalExt === ".obj") {
      await convertObjToGlb(sourcePath, targetPath);
      await removeIfExists(sourcePath);
    } else if (originalExt === ".fbx") {
      await convertFbxToGlb(sourcePath, targetPath);
      await removeIfExists(sourcePath);
    } else {
      throw new Error("Unsupported 3D model format");
    }

    return {
      ok: true,
      url: `models/${targetName}`,
      format: "glb",
      sourceFormat: originalExt.replace(".", ""),
      converted: originalExt !== ".glb",
    };
  } catch (error) {
    await removeIfExists(sourcePath);
    await removeIfExists(targetPath);
    throw error;
  }
}

async function convertObjBundleToGlb(files, targetPath) {
  const tempDir = await fsp.mkdtemp(path.join(modelDir, "obj-upload-"));

  try {
    const savedFiles = [];
    for (const file of files) {
      const safeName = safeUploadFileName(file.originalname);
      const filePath = path.join(tempDir, safeName);
      await fsp.writeFile(filePath, file.buffer);
      savedFiles.push({
        name: safeName,
        ext: path.extname(safeName).toLowerCase(),
        path: filePath,
      });
    }

    const objFile = savedFiles.find((file) => file.ext === ".obj");
    const mtlFile = savedFiles.find((file) => file.ext === ".mtl");

    if (!objFile) {
      throw new Error("OBJ upload must include one .obj file");
    }
    if (!mtlFile) {
      throw new Error("OBJ upload must include one .mtl file");
    }

    const glb = await obj2gltf(objFile.path, { binary: true });
    await fsp.writeFile(targetPath, glb);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
}

async function saveObjBundleUpload(files) {
  const safeFiles = files.map((file) => ({
    ...file,
    originalname: safeUploadFileName(file.originalname),
  }));
  const objFile = safeFiles.find((file) => getUploadExt(file) === ".obj");
  const mtlFile = safeFiles.find((file) => getUploadExt(file) === ".mtl");
  const textureFiles = safeFiles.filter((file) => TEXTURE_EXTENSIONS.has(getUploadExt(file)));

  if (!objFile) throw new Error("OBJ upload must include one .obj file");
  if (!mtlFile) throw new Error("OBJ upload must include one .mtl file");
  if (textureFiles.length === 0) {
    console.warn("[model-upload] OBJ bundle has an MTL file but no texture images");
  }

  const folderBase = safeBaseName(path.basename(objFile.originalname, path.extname(objFile.originalname)));
  const folderName = `${folderBase}-${Date.now()}`;
  const targetDir = path.join(modelDir, folderName);

  await fsp.mkdir(targetDir, { recursive: true });

  try {
    for (const file of safeFiles) {
      const targetPath = path.join(targetDir, file.originalname);
      const ext = getUploadExt(file);

      if (file.originalname === objFile.originalname) {
        const objText = normalizeObjMtllibReferences(file.buffer.toString("utf-8"), mtlFile.originalname);
        await fsp.writeFile(targetPath, objText, "utf-8");
      } else if (file.originalname === mtlFile.originalname) {
        const mtlText = normalizeMtlTextureReferences(file.buffer.toString("utf-8"), textureFiles, targetDir);
        await fsp.writeFile(targetPath, mtlText, "utf-8");
      } else if (TEXTURE_EXTENSIONS.has(ext)) {
        await fsp.writeFile(targetPath, file.buffer);
      } else {
        console.warn(`[model-upload] Preserving unrecognized OBJ companion file: ${file.originalname}`);
        await fsp.writeFile(targetPath, file.buffer);
      }
    }

    return {
      ok: true,
      url: `models/${folderName}/${objFile.originalname}`,
      mtl: `models/${folderName}/${mtlFile.originalname}`,
      resourcePath: `models/${folderName}/`,
      textures: textureFiles.map((file) => `models/${folderName}/${file.originalname}`),
      format: "obj",
      sourceFormat: "obj",
      converted: false,
    };
  } catch (error) {
    await fsp.rm(targetDir, { recursive: true, force: true });
    throw error;
  }
}

async function saveMultipartModelUpload(files) {
  const normalizedFiles = (files || []).map((file) => ({
    ...file,
    originalname: safeUploadFileName(file.originalname),
  }));

  if (!normalizedFiles.length) {
    throw new Error("No model files uploaded");
  }

  const objFiles = normalizedFiles.filter((file) => path.extname(file.originalname).toLowerCase() === ".obj");
  const fbxFiles = normalizedFiles.filter((file) => path.extname(file.originalname).toLowerCase() === ".fbx");
  const glbFiles = normalizedFiles.filter((file) => path.extname(file.originalname).toLowerCase() === ".glb");

  if (objFiles.length > 1) {
    throw new Error("Please upload only one .obj file at a time");
  }

  if (objFiles.length === 1) {
    return saveObjBundleUpload(normalizedFiles);
  }

  if (fbxFiles.length === 1 && normalizedFiles.length === 1) {
    return saveSingleModelUpload(fbxFiles[0].originalname, fbxFiles[0].buffer);
  }

  if (glbFiles.length === 1 && normalizedFiles.length === 1) {
    return saveSingleModelUpload(glbFiles[0].originalname, glbFiles[0].buffer);
  }

  throw new Error("Upload one .glb/.fbx file, or an OBJ set with .obj + .mtl + texture files");
}

function cleanupHotspotsForRooms(hotspots, rooms) {
  const validRoomIds = new Set(rooms.map((room) => String(room.id)));
  const nextHotspots = {};

  Object.entries(hotspots || {}).forEach(([roomId, list]) => {
    if (!validRoomIds.has(String(roomId))) return;

    nextHotspots[String(roomId)] = (Array.isArray(list) ? list : []).map((item) => {
      const targetRoomId = item && item.targetScene;
      const keepTarget =
        targetRoomId !== undefined &&
        targetRoomId !== null &&
        validRoomIds.has(String(targetRoomId));

      return {
        ...item,
        targetScene: keepTarget ? String(targetRoomId) : null,
      };
    });
  });

  return nextHotspots;
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    status: "healthy",
    timestamp: new Date().toISOString(),
    project: {
      name: "musim",
      purpose: "360 virtual museum viewer and hotspot admin",
      port: PORT,
    },
  });
});

app.get("/api/settings", (req, res) => {
  try {
    res.json(readJSON(SETTINGS_PATH));
  } catch (e) {
    res.status(500).json({ error: "อ่าน settings.json ไม่ได้", detail: String(e) });
  }
});

app.get("/api/hotspots", (req, res) => {
  try {
    res.json(readJSON(HOTSPOTS_PATH));
  } catch (e) {
    res.status(500).json({ error: "อ่าน hotspots.json ไม่ได้", detail: String(e) });
  }
});

app.get("/api/rooms", (req, res) => {
  try {
    res.json(readJSON(ROOMS_PATH));
  } catch (e) {
    res.status(500).json({ error: "อ่าน rooms.json ไม่ได้", detail: String(e) });
  }
});

app.post("/api/settings", (req, res) => {
  try {
    validateSettings(req.body);
    safeWriteJSON(SETTINGS_PATH, req.body);
    res.json({ ok: true });
  } catch (e) {
    sendError(res, "Write settings.json failed", e);
  }
});

app.post("/api/hotspots", (req, res) => {
  try {
    validateHotspots(req.body);
    safeWriteJSON(HOTSPOTS_PATH, req.body);
    res.json({ ok: true });
  } catch (e) {
    sendError(res, "Write hotspots.json failed", e);
  }
});

app.post("/api/rooms", (req, res) => {
  try {
    const rooms = readJSON(ROOMS_PATH);
    const newRoom = normalizeRoomPayload(req.body);

    validateRooms(rooms);
    validateRoom(newRoom);

    const maxId = rooms.length > 0 ? Math.max(...rooms.map((room) => room.id)) : -1;
    newRoom.id = maxId + 1;

    rooms.push(newRoom);
    validateRooms(rooms);
    safeWriteJSON(ROOMS_PATH, rooms);

    res.json({ ok: true, room: newRoom });
  } catch (e) {
    sendError(res, "Create room failed", e);
  }
});

app.put("/api/rooms/:id", (req, res) => {
  try {
    const roomId = Number(req.params.id);
    if (!Number.isInteger(roomId) || roomId < 0) {
      throw validationError("Invalid room ID", ["id must be a non-negative integer"]);
    }

    const rooms = readJSON(ROOMS_PATH);
    const roomPatch = normalizeRoomPayload(req.body);
    validateRooms(rooms);

    const roomIndex = rooms.findIndex((room) => room.id === roomId);
    if (roomIndex === -1) {
      return res.status(404).json({ ok: false, error: "ไม่พบห้องนี้" });
    }

    validateRoom(roomPatch);

    rooms[roomIndex] = { ...rooms[roomIndex], ...roomPatch, id: roomId };
    validateRooms(rooms);
    safeWriteJSON(ROOMS_PATH, rooms);

    res.json({ ok: true, room: rooms[roomIndex] });
  } catch (e) {
    sendError(res, "Update room failed", e);
  }
});

app.delete("/api/rooms/:id", (req, res) => {
  try {
    const roomId = Number(req.params.id);
    if (!Number.isInteger(roomId) || roomId < 0) {
      throw validationError("Invalid room ID", ["id must be a non-negative integer"]);
    }

    const rooms = readJSON(ROOMS_PATH);
    const hotspots = readJSON(HOTSPOTS_PATH);
    validateRooms(rooms);
    validateHotspots(hotspots);

    const roomIndex = rooms.findIndex((room) => room.id === roomId);
    if (roomIndex === -1) {
      return res.status(404).json({ ok: false, error: "ไม่พบห้องนี้" });
    }

    rooms.splice(roomIndex, 1);
    validateRooms(rooms);
    safeWriteJSON(ROOMS_PATH, rooms);
    const cleanHotspots = cleanupHotspotsForRooms(hotspots, rooms);
    validateHotspots(cleanHotspots);
    safeWriteJSON(HOTSPOTS_PATH, cleanHotspots);

    res.json({ ok: true, message: "ลบห้องสำเร็จ" });
  } catch (e) {
    sendError(res, "Delete room failed", e);
  }
});

app.post("/api/upload", (req, res) => {
  try {
    const originalName = req.query.name || "upload.bin";
    const ext = path.extname(originalName);
    const uniqueName = buildUniqueName(originalName, ext);
    const targetPath = path.join(imgDir, uniqueName);

    fs.writeFileSync(targetPath, req.body);
    res.json({ ok: true, url: `img/${uniqueName}` });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: String(e) });
  }
});

app.post("/api/upload-model", uploadModelForm.any(), async (req, res) => {
  try {
    if (Array.isArray(req.files) && req.files.length > 0) {
      const result = await saveMultipartModelUpload(req.files);
      return res.json(result);
    }

    const originalName = String(req.query.name || "model.glb");
    const ext = path.extname(originalName).toLowerCase();

    if (![".glb", ".obj", ".fbx"].includes(ext)) {
      return res.status(400).json({
        ok: false,
        error: "รองรับเฉพาะ .glb, .obj และ .fbx",
      });
    }

    const result = await saveSingleModelUpload(originalName, req.body);
    res.json(result);
  } catch (e) {
    console.error(e);
    const message = e && e.message ? e.message : String(e);
    const expectedUploadError =
      /OBJ upload|Upload one|Unsupported|No model files|missing texture|Please upload|รองรับ/.test(message);
    res.status(expectedUploadError ? 400 : 500).json({ ok: false, error: message });
  }
});

app.listen(PORT, () => {
  console.log(`Server running: http://localhost:${PORT}`);
  console.log(`Admin:  http://localhost:${PORT}/hotspot-admin.html`);
  console.log(`View:   http://localhost:${PORT}/index.html`);
});
