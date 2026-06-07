const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.SMOKE_PORT || 8011);
const URL = `http://localhost:${PORT}/test-fixtures/obj-texture-smoke/render-smoke.html`;

function request(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://localhost:${PORT}${pathname}`, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error(`Timed out requesting ${pathname}`));
    });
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

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);

  return candidates.find((candidate) => fs.existsSync(candidate));
}

async function waitForDebugTarget(debugPort) {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page" && target.url === URL);
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (_) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("Browser debug target did not become ready");
}

function cdpCall(socket, method, params = {}) {
  const id = cdpCall.nextId++;
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;

      socket.removeEventListener("message", onMessage);
      if (message.error) reject(new Error(message.error.message || JSON.stringify(message.error)));
      else resolve(message.result);
    };

    socket.addEventListener("message", onMessage);
    socket.send(JSON.stringify({ id, method, params }));
  });
}
cdpCall.nextId = 1;

async function readBrowserSmokeResult(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  try {
    await cdpCall(socket, "Runtime.enable");

    const started = Date.now();
    while (Date.now() - started < 20000) {
      const result = await cdpCall(socket, "Runtime.evaluate", {
        expression: "window.__OBJ_TEXTURE_SMOKE__ || null",
        returnByValue: true,
      });

      if (result.result && result.result.value) return result.result.value;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const title = await cdpCall(socket, "Runtime.evaluate", {
      expression: "document.title",
      returnByValue: true,
    });
    throw new Error(`Timed out waiting for OBJ smoke result. Current title: ${title.result.value}`);
  } finally {
    socket.close();
  }
}

async function runBrowser(browserPath) {
  const profile = path.join(ROOT, ".chrome-obj-browser-smoke");
  fs.rmSync(profile, { recursive: true, force: true });
  fs.mkdirSync(profile, { recursive: true });
  const debugPort = Number(process.env.SMOKE_DEBUG_PORT || 9225);
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${debugPort}`,
    URL,
  ];

  const browser = spawn(browserPath, args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let browserLogs = "";
  browser.stdout.on("data", (chunk) => { browserLogs += chunk.toString(); });
  browser.stderr.on("data", (chunk) => { browserLogs += chunk.toString(); });

  try {
    const webSocketUrl = await waitForDebugTarget(debugPort);
    const result = await readBrowserSmokeResult(webSocketUrl);
    return { result, browserLogs };
  } finally {
    browser.kill();
  }
}

async function main() {
  const browserPath = findBrowser();
  if (!browserPath) {
    throw new Error("Chrome or Edge was not found. Set CHROME_PATH to run this smoke test.");
  }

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

    const requiredPaths = [
      "/vendor/three/build/three.module.js",
      "/vendor/three/examples/jsm/loaders/OBJLoader.js",
      "/vendor/three/examples/jsm/loaders/MTLLoader.js",
      "/test-fixtures/obj-texture-smoke/textured-smoke.obj",
      "/test-fixtures/obj-texture-smoke/textured-smoke.mtl",
      "/test-fixtures/obj-texture-smoke/checker.png",
    ];

    for (const pathname of requiredPaths) {
      const status = await request(pathname);
      if (status !== 200) throw new Error(`${pathname} returned HTTP ${status}`);
    }

    const browserRun = await runBrowser(browserPath);
    const result = browserRun.result;

    console.log(JSON.stringify({
      browserPath,
      url: URL,
      ...result,
    }, null, 2));
    if (browserRun.browserLogs.trim()) console.error(browserRun.browserLogs.trim());

    if (result.status !== "PASS") {
      throw new Error("OBJ browser smoke test failed");
    }
  } finally {
    server.kill();
    if (serverLogs.trim()) {
      console.error(serverLogs.trim());
    }
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
