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
      if (urlPath === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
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

async function auditMultiChartReport(cdp, sessionId, baseUrl, fixtureKey = "report-v020", expectedLang = null) {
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
  const onLog = (params, sid) => {
    if (sid === sessionId && params.entry?.level === "error") {
      errors.push(`[${params.entry.source}] ${params.entry.text}`);
    }
  };
  cdp.on("Runtime.consoleAPICalled", onConsole);
  cdp.on("Runtime.exceptionThrown", onExc);
  cdp.on("Log.entryAdded", onLog);

  await waitForLoad(cdp, sessionId, `${baseUrl}/__qa_html__/${fixtureKey}.html`);

  const probe = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      const violations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        violations.push(e.violatedDirective + ": " + e.blockedURI);
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const failures = [];
      const allScriptText = Array.from(document.querySelectorAll("script"))
        .filter((s) => s.type !== "application/json")
        .map((s) => s.textContent || "")
        .join("\\n");
      if (/\\.innerHTML\\s*=/.test(allScriptText)) {
        failures.push("Inline script contains innerHTML assignment");
      }

      // 1. Check zero duplicate id attributes across the entire document (HTML + all SVG variants)
      const idCounts = new Map();
      const allWithId = document.querySelectorAll("[id]");
      for (const el of allWithId) {
        const id = el.getAttribute("id");
        if (!id) continue;
        idCounts.set(id, (idCounts.get(id) || 0) + 1);
      }
      const duplicateIds = [];
      for (const [id, count] of idCounts.entries()) {
        if (count > 1) duplicateIds.push({ id, count });
      }
      if (duplicateIds.length > 0) {
        failures.push("Duplicate DOM/XML IDs found: " + JSON.stringify(duplicateIds.slice(0, 10)));
      }

      const tabs = Array.from(document.querySelectorAll('.pp-tab-btn'));
      const sections = Array.from(document.querySelectorAll('.pp-report-section'));
      const themeBtns = Array.from(document.querySelectorAll('.pp-theme-btn'));
      const expandBtn = document.getElementById('pp-expand-btn');
      const tooltip = document.getElementById('pp-tooltip');

      if (tabs.length !== 3 || sections.length !== 3 || themeBtns.length < 2 || !expandBtn || !tooltip) {
        failures.push("Missing expected report chrome elements");
        return { ok: false, failures, duplicateIds, violations };
      }

      const expectedLangVal = ${JSON.stringify(expectedLang)};
      if (expectedLangVal && document.documentElement.lang !== expectedLangVal) {
        failures.push("Expected <html lang=" + expectedLangVal + "> got " + document.documentElement.lang);
      }

      // Initially only first section is visible
      const initialHiddenOk = !sections[0].hidden && sections[1].hidden && sections[2].hidden;
      if (!initialHiddenOk) failures.push("Initial tab visibility incorrect");

      // 2. Tab click switch
      tabs[1].click();
      await new Promise((r) => requestAnimationFrame(r));
      const tabClickOk =
        tabs[1].getAttribute("aria-selected") === "true" &&
        sections[0].hidden &&
        !sections[1].hidden &&
        sections[2].hidden;
      if (!tabClickOk) failures.push("Tab click switch failed");

      // 3. Keyboard ArrowRight switch from tab 1 -> tab 2
      tabs[1].focus();
      tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      await new Promise((r) => requestAnimationFrame(r));
      const arrowKeyOk =
        tabs[2].getAttribute("aria-selected") === "true" &&
        sections[0].hidden &&
        sections[1].hidden &&
        !sections[2].hidden;
      if (!arrowKeyOk) failures.push("Keyboard ArrowRight tab switch failed");

      // 4. Expand All Plates
      expandBtn.click();
      await new Promise((r) => requestAnimationFrame(r));
      const expandOk =
        expandBtn.getAttribute("aria-pressed") === "true" &&
        sections.every((s) => !s.hidden);
      if (!expandOk) failures.push("All Plates expand failed");

      // 5. Audit ALL embedded SVG variants (both themes) for real getBoundingClientRect() clips & overlaps
      const svgAudits = [];
      const svgTextIssues = [];
      const measureVisibleSvgs = async (themeLabel) => {
        const variants = Array.from(document.querySelectorAll('.pp-plate-variant:not([hidden])'));
        for (let vi = 0; vi < variants.length; vi++) {
          const svg = variants[vi].querySelector('svg');
          if (!svg) continue;
          const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\\s,]+/).map(Number);
          if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n))) {
            svgTextIssues.push({ plate: vi, theme: themeLabel, error: "Invalid viewBox" });
            continue;
          }
          const [vbX, vbY, vbW, vbH] = vb;
          const svgRect = svg.getBoundingClientRect();
          if (svgRect.width <= 0 || svgRect.height <= 0) {
            svgTextIssues.push({ plate: vi, theme: themeLabel, error: "Zero-sized SVG" });
            continue;
          }
          const scaleX = svgRect.width / vbW;
          const scaleY = svgRect.height / vbH;
          const isVisible = (el) => {
            let cur = el;
            while (cur && cur !== svg.parentElement) {
              const cs = getComputedStyle(cur);
              if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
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
            return ix > 0 && iy > 0 ? ix * iy : 0;
          };
          const boxes = [];
          const clips = [];
          const overlaps = [];
          for (const t of svg.querySelectorAll("text")) {
            if (!isVisible(t)) continue;
            const txt = (t.textContent || "").replace(/\\s+/g, " ").trim();
            if (!txt) continue;
            const box = getTextBox(t);
            if (!box) continue;
            const cs = getComputedStyle(t);
            if (box.l < vbX - 1 || box.t < vbY - 1 || box.r > vbX + vbW + 1 || box.b > vbY + vbH + 1) {
              clips.push({ text: txt, box: [Number(box.l.toFixed(1)), Number(box.t.toFixed(1)), Number(box.r.toFixed(1)), Number(box.b.toFixed(1))], vbW, vbH });
            }
            boxes.push({ text: txt, pointerEvents: cs.pointerEvents, ...box });
          }
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i], b = boxes[j];
              if (a.text === b.text && Math.abs(a.l - b.l) <= 1.5 && Math.abs(a.t - b.t) <= 1.5 && (a.pointerEvents === "none" || b.pointerEvents === "none")) continue;
              let area = 0;
              if (a.curved || b.curved) {
                const listA = a.curved ? a.charBoxes : [a];
                const listB = b.curved ? b.charBoxes : [b];
                for (const ca of listA) for (const cb of listB) area += intersectArea(ca, cb);
              } else {
                area = intersectArea(a, b);
              }
              if (area > 0) {
                overlaps.push({ a: a.text, b: b.text, area: Number(area.toFixed(1)) });
              }
            }
          }
          svgAudits.push({ plate: vi, theme: themeLabel, textCount: boxes.length, clips: clips.length, overlaps: overlaps.length });
          if (clips.length > 0 || overlaps.length > 0) {
            svgTextIssues.push({ plate: vi, theme: themeLabel, clips: clips.slice(0, 5), overlaps: overlaps.slice(0, 5) });
          }
        }
      };

      const initialTheme = document.body.getAttribute("data-report-theme");
      const initialIsDark = document.body.getAttribute("data-is-dark");
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await measureVisibleSvgs(initialTheme);

      // 6. Theme toggle Light <-> Dark
      const altThemeBtn = themeBtns.find((b) => b.getAttribute("data-target-theme") !== initialTheme);
      let themeSwitchOk = false;
      if (altThemeBtn) {
        const altId = altThemeBtn.getAttribute("data-target-theme");
        altThemeBtn.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const nextTheme = document.body.getAttribute("data-report-theme");
        const nextIsDark = document.body.getAttribute("data-is-dark");
        const expectedPlateCount = document.querySelectorAll('.pp-plate').length;
        const visibleVariants = Array.from(document.querySelectorAll('.pp-plate-variant:not([hidden])'));
        const allMatchAlt = visibleVariants.length === expectedPlateCount && visibleVariants.every((v) => v.getAttribute("data-theme-id") === altId);
        themeSwitchOk = nextTheme === altId && nextIsDark !== initialIsDark && allMatchAlt;
        if (!themeSwitchOk) failures.push("Theme switch to dark variant failed");
        await measureVisibleSvgs(nextTheme);
        // Switch back to initial theme
        const origBtn = themeBtns.find((b) => b.getAttribute("data-target-theme") === initialTheme);
        if (origBtn) {
          origBtn.click();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
      } else {
        failures.push("No alternate theme button found");
      }

      if (svgTextIssues.length > 0) {
        failures.push("Report SVG text issues: " + JSON.stringify(svgTextIssues));
      }

      // 7. Cross-plate shared tooltip & highlight linking while expanded
      const stages = Array.from(document.querySelectorAll('.pp-plate-stage'));
      const hoverResults = [];
      for (let si = 0; si < stages.length; si++) {
        const stage = stages[si];
        const visibleVariant = stage.querySelector('.pp-plate-variant:not([hidden])');
        const marks = visibleVariant
          ? Array.from(visibleVariant.querySelectorAll('svg [data-interactive]:not([data-interactive=""])'))
          : [];
        if (marks.length === 0) continue;
        const target = marks[0];
        const rect = target.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        await new Promise((r) => requestAnimationFrame(r));
        const tipVisible = tooltip.classList.contains("pp-visible");
        const tipText = (tooltip.textContent || "").trim();
        const focusing = stage.classList.contains("pp-focusing");
        const dimCount = visibleVariant.querySelectorAll(".pp-dim").length;
        stage.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, clientX: 0, clientY: 0 }));
        await new Promise((r) => requestAnimationFrame(r));
        const cleared = !tooltip.classList.contains("pp-visible") && !stage.classList.contains("pp-focusing") && visibleVariant.querySelectorAll(".pp-dim").length === 0;
        hoverResults.push({ plate: si, tipVisible, tipLen: tipText.length, focusing, dimCount, cleared });
        if (!tipVisible || tipText.length === 0 || !focusing || !cleared) {
          failures.push("Tooltip/hover failed on plate " + si + ": " + JSON.stringify({ tipVisible, tipLen: tipText.length, focusing, dimCount, cleared }));
        }
      }
      if (hoverResults.length < 2) {
        failures.push("Expected hover checks on >=2 plates, got " + hoverResults.length);
      }

      // 8. Collapse back to Tab 0 (so tabs 1 & 2 are [hidden] for the @media print check!)
      tabs[0].click();
      await new Promise((r) => requestAnimationFrame(r));
      const collapsedBeforePrint = !sections[0].hidden && sections[1].hidden && sections[2].hidden;
      if (!collapsedBeforePrint) failures.push("Could not collapse back to tab 0 before print check");

      return {
        ok: failures.length === 0,
        failures,
        duplicateIds,
        tabClickOk,
        arrowKeyOk,
        expandOk,
        themeSwitchOk,
        svgVariantsChecked: svgAudits.length,
        totalReportTexts: svgAudits.reduce((sum, x) => sum + x.textCount, 0),
        svgTextIssues,
        hoverResults,
        collapsedBeforePrint,
        violations,
      };
    })()`,
  );

  // 9. Emulate @media print and verify ALL [hidden] tab sections become visible!
  await cdp.send("Emulation.setEmulatedMedia", { media: "print" }, sessionId);
  const printCheck = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const sections = Array.from(document.querySelectorAll('.pp-report-section'));
      const hiddenAttrCount = sections.filter((s) => s.hidden).length;
      const statuses = sections.map((s, idx) => ({
        index: idx,
        hasHiddenAttr: s.hidden,
        display: getComputedStyle(s).display,
      }));
      const allVisible = statuses.every((s) => s.display !== "none");
      return { hiddenAttrCount, allVisible, statuses };
    })()`,
  );
  await cdp.send("Emulation.setEmulatedMedia", { media: "" }, sessionId);

  if (!printCheck.allVisible || printCheck.hiddenAttrCount < 2) {
    probe.ok = false;
    probe.failures = [...(probe.failures || []), `Print media check failed: ${JSON.stringify(printCheck)}`];
  }
  if (Array.isArray(probe.violations)) {
    cspViolations.push(...probe.violations);
  }
  return {
    ...probe,
    printCheck,
    errors,
    cspViolations,
  };
}

async function auditPlaygroundReportMode(cdp, sessionId, targetId, baseUrl) {
  const errors = [];
  const cspViolations = [];
  const watchedSessions = new Set([sessionId]);
  const onConsole = (params, sid) => {
    if (watchedSessions.has(sid) && params.type === "error") {
      errors.push(params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  };
  const onExc = (params, sid) => {
    if (watchedSessions.has(sid)) {
      errors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "exception");
    }
  };
  const onLog = (params, sid) => {
    if (watchedSessions.has(sid) && params.entry?.level === "error") {
      errors.push(`[${params.entry.source}] ${params.entry.text}`);
    }
  };
  cdp.on("Runtime.consoleAPICalled", onConsole);
  cdp.on("Runtime.exceptionThrown", onExc);
  cdp.on("Log.entryAdded", onLog);

  await waitForLoad(cdp, sessionId, `${baseUrl}/site/index.html`);

  // Wait for playground core to boot and switch to Report Mode
  const setup = await evaluate(
    cdp,
    sessionId,
    `(async () => {
      window.__ppParentViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__ppParentViolations.push("parent:" + e.violatedDirective + ": " + e.blockedURI);
      });

      const start = Date.now();
      while (Date.now() - start < 8000) {
        if (document.querySelector("#preview-mount svg") && document.getElementById("mode-report")) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      const modeReportBtn = document.getElementById("mode-report");
      if (!modeReportBtn) return { ok: false, error: "Missing #mode-report button" };
      modeReportBtn.click();
      await new Promise((r) => setTimeout(r, 450));

      const frame = document.getElementById("report-preview-frame");
      if (!frame) return { ok: false, error: "Missing #report-preview-frame" };
      return {
        ok: true,
        sandboxAttr: frame.getAttribute("sandbox") || "",
        usesSrcdoc: frame.hasAttribute("srcdoc") && (frame.getAttribute("srcdoc") || "").length > 0,
        usesBlobSrc: (frame.getAttribute("src") || "").startsWith("blob:"),
        metaText: (document.getElementById("report-meta") || {}).textContent || "",
        parentViolations: window.__ppParentViolations,
      };
    })()`,
  );

  if (!setup.ok) {
    return { ...setup, errors, cspViolations: [...(setup.parentViolations || [])] };
  }

  // Locate the sandboxed iframe OOPIF target via Target.getTargets (opaque sandbox origin!)
  let iframeTarget = null;
  const fStart = Date.now();
  while (Date.now() - fStart < 6000) {
    const targetsRes = await cdp.send("Target.getTargets");
    const list = targetsRes.targetInfos || [];
    iframeTarget = list.find((t) => t.type === "iframe" && t.parentId === targetId);
    if (iframeTarget) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!iframeTarget) {
    return {
      ...setup,
      ok: false,
      error: "Child report iframe OOPIF target not found",
      errors,
      cspViolations: [...(setup.parentViolations || [])],
    };
  }

  const { sessionId: iframeSessionId } = await cdp.send("Target.attachToTarget", {
    targetId: iframeTarget.targetId,
    flatten: true,
  });
  watchedSessions.add(iframeSessionId);
  await cdp.send("Runtime.enable", {}, iframeSessionId);
  await cdp.send("Log.enable", {}, iframeSessionId);
  await new Promise((r) => setTimeout(r, 250));

  const iframeProbe = await evaluate(
    cdp,
    iframeSessionId,
    `(async () => {
      const iframeViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        iframeViolations.push("iframe:" + e.violatedDirective + ": " + e.blockedURI);
      });

      const svgCount = document.querySelectorAll(".pp-plate-stage svg").length;
      const tabs = Array.from(document.querySelectorAll(".pp-tab-btn"));
      const sections = Array.from(document.querySelectorAll(".pp-report-section"));
      const themeBtns = Array.from(document.querySelectorAll(".pp-theme-btn"));
      const tooltip = document.getElementById("pp-tooltip");

      let tabSwitchOk = false;
      if (tabs.length >= 2 && sections.length >= 2) {
        tabs[1].click();
        await new Promise((r) => setTimeout(r, 60));
        tabSwitchOk = tabs[1].getAttribute("aria-selected") === "true" && !sections[1].hidden && sections[0].hidden;
        tabs[0].click();
        await new Promise((r) => setTimeout(r, 60));
      }

      let themeSwitchOk = false;
      const initialTheme = document.body ? document.body.getAttribute("data-report-theme") : null;
      const altThemeBtn = themeBtns.find((b) => b.getAttribute("data-target-theme") !== initialTheme);
      if (altThemeBtn) {
        altThemeBtn.click();
        await new Promise((r) => setTimeout(r, 60));
        themeSwitchOk = document.body.getAttribute("data-report-theme") === altThemeBtn.getAttribute("data-target-theme");
      }

      let tooltipOk = false;
      let tipLen = 0;
      const firstMark = document.querySelector('.pp-plate-variant:not([hidden]) svg [data-interactive]:not([data-interactive=""])');
      if (firstMark && tooltip) {
        const rect = firstMark.getBoundingClientRect();
        firstMark.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
        await new Promise((r) => setTimeout(r, 60));
        tipLen = (tooltip.textContent || "").trim().length;
        tooltipOk = tooltip.classList.contains("pp-visible") && tipLen > 0;
      }

      return {
        svgCount,
        tabCount: tabs.length,
        themeBtnCount: themeBtns.length,
        tabSwitchOk,
        themeSwitchOk,
        tooltipOk,
        tipLen,
        iframeViolations,
      };
    })()`,
  );

  // Collect CSP errors emitted via Log.entryAdded / console / securitypolicyviolation
  const cspFromLogs = errors.filter((e) => /content security policy|csp/i.test(e));
  cspViolations.push(
    ...(setup.parentViolations || []),
    ...(iframeProbe.iframeViolations || []),
    ...cspFromLogs,
  );

  const ok =
    iframeProbe.svgCount >= 3 &&
    iframeProbe.tabSwitchOk === true &&
    iframeProbe.themeSwitchOk === true &&
    iframeProbe.tooltipOk === true &&
    errors.length === 0 &&
    cspViolations.length === 0;

  return {
    ...setup,
    ...iframeProbe,
    errors,
    cspViolations,
    ok,
  };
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

  // Build interactive HTML fixtures for bespoke P1 hover verification + 4-plate multi-chart report QA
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

    const lineEx = core.getExample("line");
    const sankeyEx = core.getExample("sankey");
    const marimekkoEx = core.getExample("marimekko");
    if (lineEx && sankeyEx && marimekkoEx && typeof core.renderReport === "function") {
      const reportRes = core.renderReport({
        kicker: "SYNTHETIC BRIEF · 合成简报",
        title: "Quarterly Reliability & Flow Digest / 季度稳定性与流转摘要",
        subtitle: "4-plate publication report (core + bespoke + duplicate spec ID collision guard)",
        theme: "editorial",
        themeSwitch: "pair",
        layout: "tabs",
        meta: [
          { label: "Period", value: "2026 Q1" },
          { label: "Edition", value: "Synthetic QA" },
        ],
        kpis: [
          { label: "Availability", value: "99.94%", delta: "+0.08%", trend: "positive" },
          { label: "P95 Latency", value: "24 ms", delta: "-11%", trend: "positive" },
          { label: "Error Rate", value: "0.06%", delta: "-0.02%", trend: "positive" },
        ],
        sections: [
          {
            id: "core-trend",
            title: "核心趋势 · Core Trend",
            intro: "Core line trend chart with bilingual annotations.",
            charts: [lineEx.spec],
            callout: {
              title: "Key finding / 核心结论",
              body: "Latency fell steadily while throughput scaled across all synthetic segments.",
              emphasis: "accent",
            },
          },
          {
            id: "flow-composition",
            title: "流转与结构 · Flow & Mix",
            intro: "Bespoke Sankey flow and Marimekko composition plates.",
            charts: [sankeyEx.spec, marimekkoEx.spec],
          },
          {
            id: "duplicate-id-guard",
            title: "重复图版 · Duplicate ID Guard",
            intro: "Intentional duplicate ChartSpec verifying zero XML ID collisions across variants.",
            charts: [lineEx.spec],
          },
        ],
        footer: {
          source: "PressPlot synthetic QA fixture",
          note: "Zero internal business data",
        },
      });
      htmlFixtures.set("report-v020", reportRes.html);

      const zhReportRes = core.renderReport({
        theme: "editorial",
        themeSwitch: "pair",
        layout: "tabs",
        kicker: "合成简报 · 2026 Q4",
        title: "连接池优化使核心接口 P95 延迟下降 61%",
        subtitle: "纯合成数据验证报告：覆盖时序趋势、瀑布拆解与结构占比",
        meta: [
          { label: "统计周期", value: "2026 Q4" },
          { label: "样本属性", value: "100% 合成数据" },
        ],
        kpis: [
          { label: "P95 延迟", value: "19 ms", delta: "−61%", trend: "positive", note: "较基线显著下降" },
          { label: "系统可用率", value: "99.96%", delta: "+0.04%", trend: "positive", note: "季度均值" },
          { label: "错误率", value: "0.04%", delta: "−0.03 pp", trend: "positive", note: "全链路合成监测" },
        ],
        sections: [
          {
            id: "latency-trend",
            kicker: "第一部分",
            title: "延迟趋势",
            summary: "接入连接池与本地缓存后，核心链路中位与分位延迟连续四个季度回落。",
            charts: [
              {
                type: "line",
                kicker: "趋势对比",
                title: "优化组 P95 延迟降至 20 毫秒以内",
                subtitle: "各季度响应延迟对比（ms）",
                source: "合成基准数据集",
                note: "数值越低越好",
                x: "q",
                y: "ms",
                series: "group",
                highlight: ["优化组"],
                yAxis: { format: "ms", includeZero: true },
                data: [
                  { q: "Q1", group: "优化组", ms: 49 },
                  { q: "Q2", group: "优化组", ms: 37 },
                  { q: "Q3", group: "优化组", ms: 26 },
                  { q: "Q4", group: "优化组", ms: 19 },
                  { q: "Q1", group: "对照组", ms: 54 },
                  { q: "Q2", group: "对照组", ms: 51 },
                  { q: "Q3", group: "对照组", ms: 48 },
                  { q: "Q4", group: "对照组", ms: 47 },
                ],
              },
            ],
            callout: {
              title: "核心结论",
              body: "连接池复用消除了建连抖动，使高并发波峰期的尾延迟保持平稳。",
              emphasis: "accent",
            },
          },
          {
            id: "latency-bridge",
            kicker: "第二部分",
            title: "归因拆解",
            summary: "瀑布图量化了各项改造对整体延迟下降的贡献，末尾自动生成中文合计柱。",
            charts: [
              {
                type: "waterfall",
                title: "延迟从 49ms 降至 19ms 的关键因素拆解",
                subtitle: "单次请求平均耗时变化（ms）",
                source: "合成归因模型",
                x: "step",
                y: "delta",
                stepType: "kind",
                yAxis: { format: "ms" },
                data: [
                  { step: "基线", delta: 49, kind: "start" },
                  { step: "连接池", delta: -14, kind: "delta" },
                  { step: "本地缓存", delta: -11, kind: "delta" },
                  { step: "序列化", delta: -5, kind: "delta" },
                ],
              },
            ],
          },
          {
            id: "traffic-mix",
            kicker: "第三部分",
            title: "流量结构",
            summary: "宽度与高度双维度展示各渠道规模与协议占比，长尾项自动合并为“其他”。",
            charts: [
              {
                type: "marimekko",
                title: "核心流量占总规模 75%，长尾项自动归并",
                subtitle: "列宽代表总流量份额，色块高度代表协议构成",
                source: "合成流量分布",
                x: "cat",
                series: "mode",
                y: "val",
                otherThreshold: 0.05,
                data: [
                  { cat: "核心流量", mode: "长连接", val: 50 },
                  { cat: "核心流量", mode: "短连接", val: 25 },
                  { cat: "常规通道", mode: "长连接", val: 8 },
                  { cat: "常规通道", mode: "短连接", val: 4 },
                  { cat: "实验分组", mode: "长连接", val: 4 },
                  { cat: "实验分组", mode: "短连接", val: 2 },
                  { cat: "灰测节点", mode: "长连接", val: 2 },
                  { cat: "灰测节点", mode: "短连接", val: 2 },
                  { cat: "备用链路", mode: "长连接", val: 2 },
                  { cat: "备用链路", mode: "短连接", val: 1 },
                ],
              },
            ],
          },
        ],
        footer: {
          source: "合成基准测试数据",
          note: "仅用于中文排版与交互验收",
        },
      });
      htmlFixtures.set("report-zh-v021", zhReportRes.html);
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
    for (const ct of htmlFixtureTypes) {
      if (!htmlFixtures.has(ct)) continue;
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

    // Multi-chart report QA (4-plate bilingual editorial report, pair theme, tabs, print media)
    let reportQa = null;
    const reportFailures = [];
    if (htmlFixtures.has("report-v020")) {
      const rp = await createPageClient(cdp);
      reportQa = await auditMultiChartReport(cdp, rp.sessionId, baseUrl, "report-v020", "en");
      if (!reportQa.ok || reportQa.errors.length > 0 || reportQa.cspViolations.length > 0) {
        reportFailures.push(reportQa);
        console.log(`\nFAIL multi-chart report QA (EN): ${JSON.stringify(reportQa, null, 2)}`);
      } else {
        console.log(
          `\nPASS multi-chart report QA (EN): variants=${reportQa.svgVariantsChecked}, texts=${reportQa.totalReportTexts}, ` +
            `dupIds=0, tabClick=${reportQa.tabClickOk}, arrowRight=${reportQa.arrowKeyOk}, expandAll=${reportQa.expandOk}, ` +
            `themeSwitch=${reportQa.themeSwitchOk}, hoveredPlates=${reportQa.hoverResults.length}, printAllVisible=${reportQa.printCheck.allVisible}, ` +
            `consoleErrors=0, cspViolations=0`,
        );
      }
    }
    if (htmlFixtures.has("report-zh-v021")) {
      const rpZh = await createPageClient(cdp);
      const reportZhQa = await auditMultiChartReport(cdp, rpZh.sessionId, baseUrl, "report-zh-v021", "zh-CN");
      if (!reportZhQa.ok || reportZhQa.errors.length > 0 || reportZhQa.cspViolations.length > 0) {
        reportFailures.push(reportZhQa);
        console.log(`\nFAIL multi-chart report QA (ZH): ${JSON.stringify(reportZhQa, null, 2)}`);
      } else {
        console.log(
          `PASS multi-chart report QA (ZH): variants=${reportZhQa.svgVariantsChecked}, texts=${reportZhQa.totalReportTexts}, ` +
            `dupIds=0, tabClick=${reportZhQa.tabClickOk}, arrowRight=${reportZhQa.arrowKeyOk}, expandAll=${reportZhQa.expandOk}, ` +
            `themeSwitch=${reportZhQa.themeSwitchOk}, hoveredPlates=${reportZhQa.hoverResults.length}, printAllVisible=${reportZhQa.printCheck.allVisible}, ` +
            `consoleErrors=0, cspViolations=0`,
        );
      }
    }

    // Playground audit
    const pg = await createPageClient(cdp);
    const pgReport = await auditPlayground(cdp, pg.sessionId, baseUrl);
    console.log(
      `\nPlayground audit: ${pgReport.presetCount} presets × ${pgReport.themeCount} themes = ${pgReport.combinations} combinations | ` +
        `failures=${pgReport.failures.length}, consoleErrors=${pgReport.errors.length}, cspViolations=${pgReport.cspViolations.length}`,
    );

    // Playground Report Mode audit (tests iframe sandbox + parent CSP interaction!)
    const pgRepPage = await createPageClient(cdp);
    const pgRepReport = await auditPlaygroundReportMode(cdp, pgRepPage.sessionId, pgRepPage.targetId, baseUrl);
    if (!pgRepReport.ok) {
      console.log(`\nFAIL Playground Report Mode audit: ${JSON.stringify(pgRepReport, null, 2)}`);
    } else {
      console.log(
        `PASS Playground Report Mode audit: srcdoc=${pgRepReport.usesSrcdoc}, blobSrc=${pgRepReport.usesBlobSrc}, sandbox="${pgRepReport.sandboxAttr}", ` +
          `svgs=${pgRepReport.svgCount}, tabs=${pgRepReport.tabCount}, tabSwitch=${pgRepReport.tabSwitchOk}, ` +
          `themeSwitch=${pgRepReport.themeSwitchOk}, tooltip=${pgRepReport.tooltipOk}, ` +
          `consoleErrors=${pgRepReport.errors.length}, cspViolations=${pgRepReport.cspViolations.length}`,
      );
    }

    const hasError =
      svgFailures.length > 0 ||
      consoleErrors.length > 0 ||
      htmlFailures.length > 0 ||
      reportFailures.length > 0 ||
      !pgRepReport.ok ||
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
