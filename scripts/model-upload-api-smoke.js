const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.MODEL_UPLOAD_SMOKE_PORT || 8014);
const BASE_URL = `http://localhost:${PORT}`;
const FIXTURE_DIR = path.join(ROOT, "test-fixtures", "obj-texture-smoke");

function request(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${BASE_URL}${pathname}`, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(new Error(`Timed out requesting ${pathname}`)));
  });
}

async function waitForServer() {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    try {
      if ((await request("/api/health")) === 200) return;
    } catch (_) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("Server did not become ready");
}

async function uploadFiles(names) {
  const form = new FormData();
  for (const name of names) {
    const filePath = path.join(FIXTURE_DIR, name);
    const blob = new Blob([fs.readFileSync(filePath)]);
    form.append("files", blob, name);
  }

  const response = await fetch(`${BASE_URL}/api/upload-model?name=${encodeURIComponent(names[0])}`, {
    method: "POST",
    body: form,
  });
  const body = await response.json();
  return { status: response.status, body };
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

    const good = await uploadFiles(["textured-smoke.obj", "textured-smoke.mtl", "checker.png"]);
    if (good.status !== 200 || !good.body.ok || !good.body.url || !good.body.mtl || !Array.isArray(good.body.textures) || good.body.textures.length !== 1) {
      throw new Error(`Expected valid OBJ upload metadata, got ${JSON.stringify(good)}`);
    }

    for (const url of [good.body.url, good.body.mtl, good.body.textures[0]]) {
      const status = await request(`/${url}`);
      if (status !== 200) throw new Error(`Uploaded asset ${url} returned HTTP ${status}`);
    }

    const missingMtl = await uploadFiles(["textured-smoke.obj", "checker.png"]);
    if (missingMtl.status !== 400 || !String(missingMtl.body.error || "").includes(".mtl")) {
      throw new Error(`Expected missing MTL rejection, got ${JSON.stringify(missingMtl)}`);
    }

    const missingTexture = await uploadFiles(["textured-smoke.obj", "textured-smoke.mtl"]);
    if (missingTexture.status !== 400 || !String(missingTexture.body.error || "").includes("missing texture")) {
      throw new Error(`Expected missing texture rejection, got ${JSON.stringify(missingTexture)}`);
    }

    console.log(JSON.stringify({
      status: "PASS",
      goodUpload: {
        url: good.body.url,
        mtl: good.body.mtl,
        textures: good.body.textures,
      },
      missingMtlStatus: missingMtl.status,
      missingTextureStatus: missingTexture.status,
    }, null, 2));
  } finally {
    server.kill();
    if (serverLogs.trim() && process.env.MODEL_UPLOAD_SMOKE_VERBOSE) console.error(serverLogs.trim());
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
