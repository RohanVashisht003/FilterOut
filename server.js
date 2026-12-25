import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import Busboy from "busboy";
import { fetchTodaysJobs } from "./fetch-from-gmail.js";
import { filterJobs, MIN_SCORE } from "./filter.js";
import { currentResumeStatus, saveUploadedResume } from "./parse-resume.js";
import { tailorAll } from "./tailor.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(ROOT, "public");
const OUTPUT_DIR = path.join(ROOT, "output");
const INPUT_DIR = path.join(ROOT, "input");

process.chdir(ROOT);

const state = {
  running: false,
  startedAt: null,
  finishedAt: null,
  error: null,
  log: [],
  result: null,
};

function log(message) {
  const line = `[${new Date().toLocaleTimeString()}] ${message}`;
  state.log.push(line);
  if (state.log.length > 500) state.log.shift();
  console.log(message);
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": typeof body === "string" || Buffer.isBuffer(body) ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, body) {
  send(res, status, body, { "Content-Type": "application/json; charset=utf-8" });
}

function contentType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".pdf")) return "application/pdf";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

function safeJoin(root, requestPath) {
  const decoded = decodeURIComponent(requestPath);
  const resolved = path.normalize(path.join(root, decoded));
  if (!resolved.startsWith(root)) return null;
  return resolved;
}

function serveFile(res, filePath, downloadName) {
  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    send(res, 404, "Not found");
    return;
  }
  const headers = { "Content-Type": contentType(filePath) };
  if (downloadName) headers["Content-Disposition"] = `attachment; filename="${downloadName}"`;
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseUpload(req) {
  return new Promise((resolve, reject) => {
    const busboy = Busboy({ headers: req.headers, limits: { files: 1, fileSize: 8 * 1024 * 1024 } });
    let file = null;
    busboy.on("file", (_name, stream, info) => {
      const chunks = [];
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("end", () => {
        file = { buffer: Buffer.concat(chunks), filename: info.filename, mimeType: info.mimeType };
      });
    });
    busboy.on("error", reject);
    busboy.on("finish", () => resolve(file));
    req.pipe(busboy);
  });
}

function clearRunFolders() {
  for (const dir of [INPUT_DIR, OUTPUT_DIR]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
}

async function runPipeline() {
  if (state.running) return;
  state.running = true;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.error = null;
  state.result = null;
  state.log = [];

  try {
    const resume = currentResumeStatus();
    if (!resume.uploaded && !fs.existsSync(path.join(ROOT, "resume", "base.json"))) {
      throw new Error("Upload your base resume PDF first.");
    }

    log("Starting today's LinkedIn job-alert run. Fetching the latest 100 jobs by posting time.");
    clearRunFolders();
    const fetched = await fetchTodaysJobs();
    log(`Fetched ${fetched.savedCount} job posting(s) from ${fetched.emailCount} email(s) on ${fetched.dateLabel}.`);

    const filtered = filterJobs();
    log(`Kept ${filtered.keptCount} role(s) scoring ${MIN_SCORE}% or higher.`);

    const tailored = await tailorAll();
    const jobs = (tailored.index || []).filter((item) => item.tailored);
    state.result = {
      dateLabel: fetched.dateLabel,
      emailCount: fetched.emailCount,
      fetchedCount: fetched.savedCount,
      keptCount: jobs.length,
      applyUrl: "/output/apply.html",
      jobs,
    };
    log(`Generated apply file with ${jobs.length} job(s).`);
  } catch (error) {
    state.error = error.message || String(error);
    log(`Run failed: ${state.error}`);
  } finally {
    state.running = false;
    state.finishedAt = new Date().toISOString();
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      serveFile(res, path.join(PUBLIC_DIR, "index.html"));
      return;
    }

    if (req.method === "GET" && url.pathname === "/app.js") {
      serveFile(res, path.join(PUBLIC_DIR, "app.js"));
      return;
    }

    if (req.method === "GET" && url.pathname === "/run") {
      if (!state.running) runPipeline();
      res.writeHead(302, { Location: "/" });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      let result = state.result;
      if (!result && !state.running) {
        const indexPath = path.join(OUTPUT_DIR, "index.json");
        if (fs.existsSync(indexPath)) {
          const jobs = JSON.parse(fs.readFileSync(indexPath, "utf8")).filter((item) => item.tailored);
          result = {
            dateLabel: new Date().toLocaleDateString("en-CA"),
            emailCount: null,
            fetchedCount: jobs.length,
            keptCount: jobs.length,
            applyUrl: "/output/apply.html",
            jobs,
          };
        }
      }
      sendJson(res, 200, {
        ...state,
        result,
        resume: currentResumeStatus(),
        minScore: MIN_SCORE,
        today: new Date().toLocaleDateString("en-CA"),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/resume") {
      const file = await parseUpload(req);
      if (!file?.buffer?.length) {
        sendJson(res, 400, { error: "Choose a PDF resume to upload." });
        return;
      }
      if (!/\.pdf$/i.test(file.filename || "") && file.mimeType !== "application/pdf") {
        sendJson(res, 400, { error: "Only PDF resumes are supported." });
        return;
      }
      const resume = await saveUploadedResume(file.buffer, file.filename || "base.pdf");
      sendJson(res, 200, { ok: true, resume: currentResumeStatus(), parsedName: resume.name });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/run") {
      if (state.running) {
        sendJson(res, 409, { error: "A run is already in progress." });
        return;
      }
      runPipeline();
      sendJson(res, 202, { ok: true, started: true });
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/output/")) {
      const filePath = safeJoin(OUTPUT_DIR, url.pathname.slice("/output/".length));
      const download = url.searchParams.get("download") === "1";
      serveFile(res, filePath, download ? path.basename(filePath) : null);
      return;
    }

    if (req.method === "GET" && url.pathname === "/resume/base.pdf") {
      serveFile(res, path.join(ROOT, "resume", "base.pdf"));
      return;
    }

    send(res, 404, "Not found");
  } catch (error) {
    sendJson(res, 500, { error: error.message || String(error) });
  }
});

if (!fs.existsSync(path.join(ROOT, "resume", "base.pdf")) && fs.existsSync(path.join(ROOT, "resume", "Rohan_Sharma_Resume.pdf"))) {
  fs.copyFileSync(path.join(ROOT, "resume", "Rohan_Sharma_Resume.pdf"), path.join(ROOT, "resume", "base.pdf"));
}

server.listen(PORT, HOST, () => {
  console.log(`Job automator running at http://${HOST}:${PORT}`);
  console.log(`Open http://localhost:${PORT}/run to fetch today's LinkedIn alerts.`);
});
