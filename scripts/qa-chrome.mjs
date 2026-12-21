import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS_DIR = path.join(REPO_ROOT, "docs", "assets");
const SITE_DIR = path.join(REPO_ROOT, "site");
const DIST_INDEX = path.join(REPO_ROOT, "dist", "index.js");
const CHROME_PATH =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".png", "image/png"],
  [".json", "application/json; charset=utf-8"],
]);

function startStaticServer(htmlFixtures = new Map()) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      let filePath;
      if (urlPath === "/__qa_host__") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;}</style></head><body><div id="host"></div></body></html>`,
        );
        return;
      }
      if (urlPath.startsWith("/__qa_html__/")) {
        const key = urlPath.slice("/__qa_html__/".length).replace(/\.html$/, "");
        const html = htmlFixtures.get(key);
        if (!html) {
          res.writeHead(404);
          res.end("Fixture not found");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(html);
        return;
      }
      if (urlPath.startsWith("/assets/")) {
        filePath = path.join(ASSETS_DIR, urlPath.slice("/assets/".length));
      } else if (urlPath.startsWith("/site/")) {
        const sub = urlPath.slice("/site/".length) || "index.html";
        filePath = path.join(SITE_DIR, sub);
      } else {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const resolved = path.resolve(filePath);
      if (
        !resolved.startsWith(ASSETS_DIR + path.sep) &&
        !resolved.startsWith(SITE_DIR + path.sep)
      ) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME.get(ext) || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      fs.createReadStream(resolved).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function launchChrome(userDataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      CHROME_PATH,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--remote-debugging-port=0",
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Timed out waiting for Chrome DevTools endpoint.\n${stderr}`));
    }, 20_000);

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, wsUrl: m[1] });
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely with code ${code}.\n${stderr}`));
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener("error", (e) => reject(e), { once: true });
    });
    this.ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP error (${entry.method}): ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) {
          for (const fn of list) fn(msg.params, msg.sessionId);
        }
      }
    });
  }

  on(method, fn) {
    let list = this.listeners.get(method);
    if (!list) {
      list = [];
      this.listeners.set(method, list);
    }
    list.push(fn);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    this.ws.close();
  }
}

async function createPageClient(cdp) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Log.enable", {}, sessionId);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1400, height: 1000, deviceScaleFactor: 2, mobile: false },
    sessionId,
  );
  return { sessionId, targetId };
}

async function evaluate(cdp, sessionId, expression, awaitPromise = true) {
  const res = await cdp.send(
    "Runtime.evaluate",
    { expression, awaitPromise, returnByValue: true },
    sessionId,
  );
  if (res.exceptionDetails) {
    const desc =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      "Unknown evaluation exception";
    throw new Error(`Browser eval failed: ${desc}`);
  }
  return res.result?.value;
}

async function waitForLoad(cdp, sessionId, url) {
  const loaded = new Promise((resolve) => {
    const handler = (_params, sid) => {
      if (sid === sessionId) {
        resolve();
      }
    };
    cdp.on("Page.loadEventFired", handler);
  });
  await cdp.send("Page.navigate", { url }, sessionId);
  await loaded;
}

async function auditGallerySvg(cdp, sessionId, baseUrl, fileName) {
  const svgUrl = `${baseUrl}/assets/${encodeURIComponent(fileName)}`;
  const report = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      const resp = await fetch(${JSON.stringify(svgUrl)});
      const raw = await resp.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(raw, "image/svg+xml");
      const parseErr = doc.querySelector("parsererror");
      if (parseErr) {
        return { ok: false, error: "XML parse error: " + parseErr.textContent.slice(0, 200) };
      }
      const host = document.getElementById("host");
      host.replaceChildren();
      const svg = document.importNode(doc.documentElement, true);
      const vbRaw = (svg.getAttribute("viewBox") || "").trim().split(/[\\s,]+/).map(Number);
      if (vbRaw.length !== 4 || vbRaw.some((n) => !Number.isFinite(n))) {
        return { ok: false, error: "Invalid or missing viewBox: " + svg.getAttribute("viewBox") };
      }
      const [vbX, vbY, vbW, vbH] = vbRaw;
      svg.style.width = vbW + "px";
      svg.style.height = vbH + "px";
      svg.style.display = "block";
      host.appendChild(svg);

      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const svgRect = svg.getBoundingClientRect();
      const scaleX = svgRect.width / vbW;
      const scaleY = svgRect.height / vbH;

      const textNodes = Array.from(svg.querySelectorAll("text"));
      const boxes = [];
      const clips = [];
      const overlaps = [];

      const isVisible = (el) => {
        let cur = el;
        while (cur && cur !== svg.parentElement) {
          const cs = getComputedStyle(cur);
          if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) {
            return false;
          }
          cur = cur.parentElement;
        }
        return true;
      };

      const getTextBox = (t) => {
        const hasTextPath = Boolean(t.querySelector("textPath"));
        if (hasTextPath) {
          const count = t.getNumberOfChars();
          const charBoxes = [];
          let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
          for (let i = 0; i < count; i++) {
            try {
              const ext = t.getExtentOfChar(i);
              if (ext.width === 0 && ext.height === 0) continue;
              minL = Math.min(minL, ext.x);
              minT = Math.min(minT, ext.y);
              maxR = Math.max(maxR, ext.x + ext.width);
              maxB = Math.max(maxB, ext.y + ext.height);
              charBoxes.push({ l: ext.x, t: ext.y, r: ext.x + ext.width, b: ext.y + ext.height });
            } catch {}
          }
          if (!Number.isFinite(minL)) return null;
          return { l: minL, t: minT, r: maxR, b: maxB, curved: true, charBoxes };
        }
        const r = t.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return null;
        return {
          l: (r.left - svgRect.left) / scaleX + vbX,
          t: (r.top - svgRect.top) / scaleY + vbY,
          r: (r.right - svgRect.left) / scaleX + vbX,
          b: (r.bottom - svgRect.top) / scaleY + vbY,
          curved: false,
        };
      };

      const intersectArea = (a, b) => {
        const ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ix <= 0 || iy <= 0) return 0;
        return ix * iy;
      };

      for (const t of textNodes) {
        if (!isVisible(t)) continue;
        const txt = (t.textContent || "").replace(/\\s+/g, " ").trim();
        if (!txt) continue;
        const box = getTextBox(t);
        if (!box) continue;
        const cs = getComputedStyle(t);
        const item = {
          text: txt,
          fontSize: parseFloat(cs.fontSize) || 12,
          fill: cs.fill,
          pointerEvents: cs.pointerEvents,
          ...box,
        };
        if (
          box.l < vbX - 1 ||
          box.t < vbY - 1 ||
          box.r > vbX + vbW + 1 ||
          box.b > vbY + vbH + 1
        ) {
          clips.push({
            text: txt,
            l: Number(box.l.toFixed(1)),
            t: Number(box.t.toFixed(1)),
            r: Number(box.r.toFixed(1)),
            b: Number(box.b.toFixed(1)),
            vbW,
            vbH,
          });
        }
        boxes.push(item);
      }

      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j];
          // Skip identical stroke/halo duplicate pairs stacked at same coords
          if (
            a.text === b.text &&
            Math.abs(a.l - b.l) <= 1.5 &&
            Math.abs(a.t - b.t) <= 1.5 &&
            (a.pointerEvents === "none" || b.pointerEvents === "none")
          ) {
            continue;
          }
          // Skip tiny sub-pixel font-metric vertical descender/ascender slack <= 0px strictly
          let area = 0;
          if (a.curved || b.curved) {
            const listA = a.curved ? a.charBoxes : [a];
            const listB = b.curved ? b.charBoxes : [b];
            for (const ca of listA) {
              for (const cb of listB) {
                area += intersectArea(ca, cb);
              }
            }
          } else {
            area = intersectArea(a, b);
          }
          if (area > 0) {
            overlaps.push({
              a: a.text,
              b: b.text,
              area: Number(area.toFixed(1)),
              aBox: [Number(a.l.toFixed(1)), Number(a.t.toFixed(1)), Number(a.r.toFixed(1)), Number(a.b.toFixed(1))],
              bBox: [Number(b.l.toFixed(1)), Number(b.t.toFixed(1)), Number(b.r.toFixed(1)), Number(b.b.toFixed(1))],
            });
          }
        }
      }

      return {
        ok: true,
        viewBox: [vbX, vbY, vbW, vbH],
        textCount: boxes.length,
        clips,
        overlaps,
      };
    })()`,
  );
  return report;
}

async function auditPlayground(cdp, sessionId, baseUrl) {
  const errors = [];
  const cspViolations = [];
  cdp.on("Runtime.consoleAPICalled", (params, sid) => {
    if (sid === sessionId && params.type === "error") {
      errors.push(params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  });
  cdp.on("Runtime.exceptionThrown", (params, sid) => {
    if (sid === sessionId) {
      errors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "exception");
    }
  });
  cdp.on("Log.entryAdded", (params, sid) => {
    if (sid === sessionId && params.entry?.level === "error") {
      errors.push(`[${params.entry.source}] ${params.entry.text}`);
    }
  });

  await waitForLoad(cdp, sessionId, `${baseUrl}/site/index.html`);
  await evaluate(
    cdp,
    sessionId,
    `(async () => {
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__ppCspViolations = window.__ppCspViolations || [];
        window.__ppCspViolations.push(e.violatedDirective + ": " + e.blockedURI);
      });
      const start = Date.now();
      while (Date.now() - start < 8000) {
        if (document.querySelector("#preview-mount svg") && document.querySelectorAll("#preset-groups button").length >= 17) {
          break;
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      return true;
    })()`,
  );

  const sweep = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      const presetBtns = Array.from(document.querySelectorAll("#preset-groups button"));
      const themeBtns = Array.from(document.querySelectorAll("#theme-strip button"));
      const failures = [];
      let combinations = 0;

      for (const pb of presetBtns) {
        pb.click();
        await new Promise((r) => setTimeout(r, 25));
        for (const tb of themeBtns) {
          tb.click();
          await new Promise((r) => setTimeout(r, 20));
          // Wait briefly for debounced render
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          combinations++;
          const svg = document.querySelector("#preview-mount svg");
          if (!svg) {
            // Allow extra wait for debounced render
            await new Promise((r) => setTimeout(r, 180));
          }
          const finalSvg = document.querySelector("#preview-mount svg");
          if (!finalSvg) {
            failures.push((pb.dataset.presetId || pb.textContent) + " × " + (tb.dataset.themeId || tb.textContent) + ": no SVG");
          }
        }
      }
      return {
        presetCount: presetBtns.length,
        themeCount: themeBtns.length,
        combinations,
        failures,
        cspViolations: window.__ppCspViolations || [],
      };
    })()`,
  );

  if (Array.isArray(sweep.cspViolations)) {
    cspViolations.push(...sweep.cspViolations);
  }
  return { ...sweep, errors, cspViolations };
}

async function auditInteractiveHtml(cdp, sessionId, baseUrl, chartType) {
  const errors = [];
  const cspViolations = [];
  const onConsole = (params, sid) => {
    if (sid === sessionId && params.type === "error") {
      errors.push(params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  };
  const onExc = (params, sid) => {
    if (sid === sessionId) {
      errors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "exception");
    }
  };
  cdp.on("Runtime.consoleAPICalled", onConsole);
  cdp.on("Runtime.exceptionThrown", onExc);

  await waitForLoad(cdp, sessionId, `${baseUrl}/__qa_html__/${encodeURIComponent(chartType)}.html`);
  const probe = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      const violations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        violations.push(e.violatedDirective + ": " + e.blockedURI);
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const card = document.querySelector(".pp-card");
      const tooltip = document.getElementById("pp-tooltip");
      const marks = Array.from(document.querySelectorAll('.pp-card svg [data-interactive]:not([data-interactive=""])'));
      if (!card || !tooltip || marks.length < 2) {
        return { ok: false, error: "Missing card/tooltip/marks", markCount: marks.length, violations };
      }

      // Prefer a chord arc node (data-node) so bidirectional ribbon linking is verified directly
      const target = marks.find((m) => m.hasAttribute("data-node")) || marks[0];
      const rect = target.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
      await new Promise((r) => requestAnimationFrame(r));

      const tipVisible = tooltip.classList.contains("pp-visible");
      const tipText = (tooltip.textContent || "").trim();
      const focusing = card.classList.contains("pp-focusing");
      const dimCount = card.querySelectorAll('.pp-card svg .pp-dim, svg .pp-dim').length;

      let bidirectionalOk = true;
      let linkedRibbons = 0;
      if (target.hasAttribute("data-node")) {
        const nodeId = target.getAttribute("data-node");
        const connected = marks.filter((m) => {
          const ns = (m.getAttribute("data-nodes") || "").split(/[\\s,]+/).filter(Boolean);
          return ns.indexOf(nodeId) !== -1;
        });
        linkedRibbons = connected.length;
        bidirectionalOk = connected.length > 0 && connected.every((m) => !m.classList.contains("pp-dim"));
      }

      card.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, clientX: 0, clientY: 0 }));
      await new Promise((r) => requestAnimationFrame(r));
      const clearedAfterLeave =
        !tooltip.classList.contains("pp-visible") &&
        !card.classList.contains("pp-focusing") &&
        card.querySelectorAll(".pp-dim").length === 0;

      return {
        ok: tipVisible && tipText.length > 0 && focusing && dimCount > 0 && bidirectionalOk && clearedAfterLeave,
        markCount: marks.length,
        tipVisible,
        tipTextLength: tipText.length,
        focusing,
        dimCount,
        bidirectionalOk,
        linkedRibbons,
        clearedAfterLeave,
        violations,
      };
    })()`,
  );

  if (Array.isArray(probe.violations)) {
    cspViolations.push(...probe.violations);
  }
  return { chartType, ...probe, errors, cspViolations };
}

async function auditInlineSvg(cdp, sessionId, svgMarkup, label) {
  const report = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      const host = document.getElementById("host");
      host.innerHTML = ${JSON.stringify(svgMarkup)};
      const svg = host.querySelector("svg");
      if (!svg) return { ok: false, error: "No <svg> root element" };
      const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\\s,]+/).map(Number);
      if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n))) {
        return { ok: false, error: "Invalid viewBox: " + svg.getAttribute("viewBox") };
      }
      const [vbX, vbY, vbW, vbH] = vb;
      svg.style.width = vbW + "px";
      svg.style.height = vbH + "px";
      svg.style.display = "block";
      await new Promise((r) => setTimeout(r, 25));
      const svgRect = svg.getBoundingClientRect();
      const scaleX = svgRect.width / vbW;
      const scaleY = svgRect.height / vbH;
      const textNodes = Array.from(svg.querySelectorAll("text"));
      const boxes = [];
      const clips = [];
      const overlaps = [];
      const isVisible = (el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.01;
      };
      const intersectArea = (a, b) => {
        const ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ix <= 0 || iy <= 0) return 0;
        return ix * iy;
      };
      for (const t of textNodes) {
        if (!isVisible(t)) continue;
        const txt = (t.textContent || "").replace(/\\s+/g, " ").trim();
        if (!txt) continue;
        const r = t.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const box = {
          text: txt,
          l: (r.left - svgRect.left) / scaleX + vbX,
          t: (r.top - svgRect.top) / scaleY + vbY,
          r: (r.right - svgRect.left) / scaleX + vbX,
          b: (r.bottom - svgRect.top) / scaleY + vbY,
        };
        if (box.l < vbX - 1 || box.t < vbY - 1 || box.r > vbX + vbW + 1 || box.b > vbY + vbH + 1) {
          clips.push({ text: txt, ...box, vbW, vbH });
        }
        boxes.push(box);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const area = intersectArea(boxes[i], boxes[j]);
          if (area > 0) {
            overlaps.push({ a: boxes[i].text, b: boxes[j].text, area: Number(area.toFixed(1)) });
          }
        }
      }
      return { ok: true, label: ${JSON.stringify(label)}, textCount: boxes.length, clips, overlaps };
    })()`,
  );
  return report;
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at "${CHROME_PATH}".`);
  }
  const svgFiles = fs
    .readdirSync(ASSETS_DIR)
    .filter((f) => f.endsWith(".svg"))
    .sort();
  if (svgFiles.length === 0) {
    throw new Error(`No SVG files found in ${ASSETS_DIR}. Run "npm run gallery" first.`);
  }

  // Build interactive HTML fixtures for bespoke P1 hover verification
  const htmlFixtureTypes = ["sankey", "chord", "sunburst", "focal-bubble"];
  const htmlFixtures = new Map();
  if (fs.existsSync(DIST_INDEX)) {
    const core = await import(pathToFileURL(DIST_INDEX).href);
    for (const ct of htmlFixtureTypes) {
      const ex = core.getExample(ct);
      if (ex) {
        const res = core.renderChart(ex.spec, { format: "html", theme: ex.defaultTheme });
        htmlFixtures.set(ct, res.html);
      }
    }
  }

  const { server, port } = await startStaticServer(htmlFixtures);
  const baseUrl = `http://127.0.0.1:${port}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-qa-chrome-"));
  let chromeChild = null;
  let cdp = null;

  try {
    const launched = await launchChrome(userDataDir);
    chromeChild = launched.child;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.open();

    const { sessionId } = await createPageClient(cdp);
    const consoleErrors = [];
    cdp.on("Runtime.consoleAPICalled", (params, sid) => {
      if (sid === sessionId && params.type === "error") {
        consoleErrors.push(params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });

    await waitForLoad(cdp, sessionId, `${baseUrl}/__qa_host__`);

    let totalTexts = 0;
    const svgFailures = [];

    for (const file of svgFiles) {
      const rep = await auditGallerySvg(cdp, sessionId, baseUrl, file);
      if (!rep.ok) {
        svgFailures.push({ file, error: rep.error });
        console.log(`FAIL ${file}: ${rep.error}`);
        continue;
      }
      totalTexts += rep.textCount;
      // hero-before.svg intentionally demonstrates AI slop overlapping labels!
      const isIntentionalSlop = file === "hero-before.svg";
      if (!isIntentionalSlop && (rep.clips.length > 0 || rep.overlaps.length > 0)) {
        svgFailures.push({ file, clips: rep.clips, overlaps: rep.overlaps });
        console.log(
          `FAIL ${file}: ${rep.clips.length} clips, ${rep.overlaps.length} overlaps`,
        );
        for (const c of rep.clips.slice(0, 5)) {
          console.log(`  CLIP "${c.text}" [${c.l}, ${c.t}, ${c.r}, ${c.b}] vs viewBox 0..${c.vbW} × 0..${c.vbH}`);
        }
        for (const o of rep.overlaps.slice(0, 5)) {
          console.log(`  OVERLAP (${o.area}px²) "${o.a}" ${JSON.stringify(o.aBox)} vs "${o.b}" ${JSON.stringify(o.bBox)}`);
        }
      } else {
        const tag = isIntentionalSlop ? "SKIP(slop-demo)" : "PASS";
        console.log(`${tag} ${file}: ${rep.textCount} texts, ${rep.clips.length} clips, ${rep.overlaps.length} overlaps`);
      }
    }

    // v0.1.2 synthetic Chrome QA scenarios (run on foreground tab before spawning extra tabs)
    if (fs.existsSync(DIST_INDEX)) {
      const core = await import(pathToFileURL(DIST_INDEX).href);
      const extraSpecs = [
        {
          label: "v012-line-cjk-callout",
          spec: {
            type: "line",
            theme: "editorial",
            kicker: "24ms · p99",
            title: "核心接口平均响应延迟在重构后显著下降",
            subtitle: "四个季度的成功率变化（%）",
            source: "Synthetic telemetry",
            x: "q",
            y: "v",
            series: "s",
            yAxis: { format: "percent" },
            directLabels: true,
            data: [
              { q: "Q1", s: "Series A", v: 62 },
              { q: "Q2", s: "Series A", v: 74 },
              { q: "Q3", s: "Series A", v: 83 },
              { q: "Q4", s: "Series A", v: 94 },
              { q: "Q1", s: "Series B", v: 58 },
              { q: "Q2", s: "Series B", v: 66 },
              { q: "Q3", s: "Series B", v: 75 },
              { q: "Q4", s: "Series B", v: 88 },
            ],
            annotations: [
              { x: "Q4", y: 94, text: "峰值 94%", kind: "callout" },
              { x: "Q1", y: 58, text: "基线起点", kind: "callout" },
            ],
          },
        },
        {
          label: "v012-marimekko-skewed-cjk",
          spec: {
            type: "marimekko",
            theme: "kyoto",
            kicker: "metric_group=14",
            title: "偏态分布下窄列标签自动在底部交错排布",
            subtitle: "列宽代表整体占比，尾列自动归并",
            source: "Synthetic sample",
            x: "cat",
            series: "mode",
            y: "val",
            otherThreshold: 0.05,
            data: [
              { cat: "核心流量", mode: "模式甲", val: 50 },
              { cat: "核心流量", mode: "模式乙", val: 25 },
              { cat: "常规通道", mode: "模式甲", val: 8 },
              { cat: "常规通道", mode: "模式乙", val: 4 },
              { cat: "实验分组", mode: "模式甲", val: 4 },
              { cat: "实验分组", mode: "模式乙", val: 2 },
              { cat: "灰测节点", mode: "模式甲", val: 2 },
              { cat: "灰测节点", mode: "模式乙", val: 2 },
              { cat: "备用链路", mode: "模式甲", val: 2 },
              { cat: "备用链路", mode: "模式乙", val: 1 },
            ],
          },
        },
        {
          label: "v012-bar-horizontal-monocle",
          spec: {
            type: "bar",
            theme: "monocle",
            title: "横向柱状图底部轴标题与页脚保持清晰间距",
            source: "Synthetic data",
            x: "cat",
            y: "val",
            orientation: "horizontal",
            yAxis: { label: "响应延迟 (ms)" },
            data: [
              { cat: "Category Alpha", val: 48 },
              { cat: "Category Beta", val: 31 },
              { cat: "Category Gamma", val: 19 },
            ],
          },
        },
        {
          label: "v012-dumbbell-horizontal-monocle",
          spec: {
            type: "dumbbell",
            theme: "monocle",
            title: "横向哑铃图底部轴标题留白与金线避让检查",
            source: "Synthetic data",
            x: "cat",
            yStart: "before",
            y: "after",
            orientation: "horizontal",
            yAxis: { label: "响应延迟 (ms)" },
            data: [
              { cat: "Category Alpha", before: 84, after: 48 },
              { cat: "Category Beta", before: 62, after: 31 },
            ],
          },
        },
        {
          label: "v012-risograph-title-badge",
          spec: {
            type: "bar",
            theme: "risograph",
            plate: "PLATE 099",
            title: "无眉题长标题在瑞士网格右上徽章前安全换行",
            source: "Synthetic data",
            x: "k",
            y: "v",
            data: [
              { k: "Alpha", v: 30 },
              { k: "Beta", v: 50 },
              { k: "Gamma", v: 40 },
            ],
          },
        },
      ];
      for (const item of extraSpecs) {
        const rendered = core.renderChart(item.spec);
        const rep = await auditInlineSvg(cdp, sessionId, rendered.svg, item.label);
        if (!rep.ok || rep.clips.length > 0 || rep.overlaps.length > 0) {
          svgFailures.push({ file: item.label, clips: rep.clips, overlaps: rep.overlaps, error: rep.error });
          console.log(`FAIL ${item.label}: ${rep.clips?.length ?? 0} clips, ${rep.overlaps?.length ?? 0} overlaps`);
          for (const c of (rep.clips || []).slice(0, 5)) console.log(`  CLIP "${c.text}"`);
          for (const o of (rep.overlaps || []).slice(0, 5)) console.log(`  OVERLAP (${o.area}px²) "${o.a}" vs "${o.b}"`);
        } else {
          console.log(`PASS ${item.label}: ${rep.textCount} texts, 0 clips, 0 overlaps`);
        }
      }
    }

    // Interactive HTML hover verification (bespoke P1 regression check)
    const htmlFailures = [];
    for (const [ct] of htmlFixtures.entries()) {
      const hp = await createPageClient(cdp);
      const hr = await auditInteractiveHtml(cdp, hp.sessionId, baseUrl, ct);
      if (!hr.ok || hr.errors.length > 0 || hr.cspViolations.length > 0) {
        htmlFailures.push(hr);
        console.log(`FAIL interactive HTML (${ct}): ${JSON.stringify(hr)}`);
      } else {
        const extra = ct === "chord" ? `, linkedRibbons=${hr.linkedRibbons}` : "";
        console.log(`PASS interactive HTML (${ct}): marks=${hr.markCount}, dim=${hr.dimCount}, tipLen=${hr.tipTextLength}${extra}, cleared=${hr.clearedAfterLeave}`);
      }
    }

    // Playground audit
    const pg = await createPageClient(cdp);
    const pgReport = await auditPlayground(cdp, pg.sessionId, baseUrl);
    console.log(
      `\nPlayground audit: ${pgReport.presetCount} presets × ${pgReport.themeCount} themes = ${pgReport.combinations} combinations | ` +
        `failures=${pgReport.failures.length}, consoleErrors=${pgReport.errors.length}, cspViolations=${pgReport.cspViolations.length}`,
    );

    const hasError =
      svgFailures.length > 0 ||
      consoleErrors.length > 0 ||
      htmlFailures.length > 0 ||
      pgReport.failures.length > 0 ||
      pgReport.errors.length > 0 ||
      pgReport.cspViolations.length > 0;

    if (consoleErrors.length > 0) {
      console.error("SVG audit console errors:", consoleErrors);
    }
    if (pgReport.failures.length > 0) {
      console.error("Playground failures:", pgReport.failures.slice(0, 10));
    }
    if (pgReport.errors.length > 0) {
      console.error("Playground console/page errors:", pgReport.errors.slice(0, 10));
    }
    if (pgReport.cspViolations.length > 0) {
      console.error("Playground CSP violations:", pgReport.cspViolations.slice(0, 10));
    }

    console.log(
      `\nChrome QA summary: ${svgFiles.length} SVGs (${totalTexts} <text> elements), ${svgFailures.length} SVG failures.`,
    );

    if (hasError) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {}
    }
    if (chromeChild) {
      try {
        chromeChild.kill("SIGKILL");
      } catch {}
    }
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
