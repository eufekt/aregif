import { GIF_WORKER_SOURCE } from "./vendor/gif-worker-source.js";

const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;
const MIME = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const ARENA_IMAGE_CAP = 100;
const ARENA_DEFAULT_URL = "https://www.are.na/la-src/localhost-3000";
const ARENA_MAX_PAGES = 5;
const ARENA_API = "https://api.are.na/v3";

const workerUrl = URL.createObjectURL(
  new Blob([GIF_WORKER_SOURCE], { type: "application/javascript" })
);

const state = {
  frames: [],
  playing: false,
  frameIndex: 0,
  lastSwitch: 0,
  encoding: false,
  exportUrl: null,
  exportBytes: 0,
  exportKey: "",
};

const previewState = {
  worker: null,
  key: "",
  token: 0,
  busy: false,
  timer: 0,
  cache: new Map(),
  offscreen: null,
  offCtx: null,
};

const ui = {};
let libsReady = Promise.resolve();

function injectStyles() {
  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      background: #000;
      color: #fff;
      font-family: system-ui, sans-serif;
      font-size: 14px;
    }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #app {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 14px;
      padding: 24px 0;
      width: min(480px, calc(100vw - 32px));
    }
    #app > * {
      width: 100%;
    }
    header {
      text-align: center;
    }
    h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      letter-spacing: 0.02em;
    }
    header p {
      margin: 4px 0 0;
      color: #aaa;
    }
    .preview {
      display: flex;
      flex-direction: column;
    }
    .preview-stage {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
    }
    .preview-stage canvas,
    .preview-stage img {
      display: block;
      width: auto;
      height: auto;
      max-width: 100%;
      max-height: 480px;
      border: 1px solid #fff;
      background: #000;
    }
    .preview-stage [hidden] {
      display: none;
    }
    .preview-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-top: 2px;
      font-size: 10px;
      line-height: 1.3;
      min-height: 1.3em;
      color: #aaa;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
    }
    label.field {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .row {
      display: flex;
      gap: 16px;
      align-items: center;
    }
    input[type="number"],
    input[type="file"],
    input[type="color"],
    input[type="text"] {
      background: #000;
      color: #fff;
      border: 1px solid #fff;
      padding: 4px 6px;
    }
    .field input[type="file"] { width: auto; flex: 1; min-width: 0; }
    input[type="number"] { width: 88px; }
    input[type="color"] { width: 88px; height: 28px; padding: 2px; }
    input[type="text"] { flex: 1; width: auto; min-width: 0; }
    input[type="range"] { flex: 1; min-width: 0; accent-color: #fff; }
    input[type="radio"] { accent-color: #fff; }
    .arena {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .arena-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .arena-row button { flex-shrink: 0; }
    .field .row {
      flex: 1;
      min-width: 0;
      justify-content: flex-end;
      gap: 8px;
    }
    button {
      background: #000;
      color: #fff;
      border: 1px solid #fff;
      padding: 6px 16px;
      cursor: pointer;
    }
    #app > button { width: 100%; }
    button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .status {
      min-height: 1.3em;
      text-align: center;
    }
    .about {
      margin: 4px 0 0;
      text-align: center;
      color: #888;
      font-size: 12px;
      line-height: 1.5;
    }
    .credit {
      margin: 0;
      text-align: center;
      color: #aaa;
    }
    .credit a {
      color: inherit;
      text-decoration: none;
    }
    .credit a:hover {
      color: #fff;
    }
    .counter {
      text-align: right;
      color: #fff;
    }
  `;
  document.head.appendChild(style);
}

function field(labelText, input) {
  const label = document.createElement("label");
  label.className = "field";
  const span = document.createElement("span");
  span.textContent = labelText;
  label.append(span, input);
  return label;
}

function numberInput(id, value, min, max) {
  const input = document.createElement("input");
  input.type = "number";
  input.id = id;
  input.value = String(value);
  input.min = String(min);
  if (max != null) input.max = String(max);
  input.addEventListener("input", onSettingsChange);
  return input;
}

function buildUi() {
  const root = document.getElementById("app");

  ui.files = document.createElement("input");
  ui.files.type = "file";
  ui.files.multiple = true;
  ui.files.accept =
    ".zip,.jpg,.jpeg,.png,.webp,.gif,application/zip,image/jpeg,image/png,image/webp,image/gif";
  ui.files.setAttribute("aria-label", "Images (folder or zip)");
  ui.files.addEventListener("change", onFilesChosen);

  ui.arenaUrl = document.createElement("input");
  ui.arenaUrl.type = "text";
  ui.arenaUrl.placeholder = ARENA_DEFAULT_URL;
  ui.arenaUrl.setAttribute("aria-label", "Are.na channel");
  ui.arenaUrl.autocomplete = "off";
  ui.arenaUrl.spellcheck = false;
  ui.arenaUrl.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onArenaLoad();
    }
  });

  ui.arenaLoad = document.createElement("button");
  ui.arenaLoad.type = "button";
  ui.arenaLoad.textContent = "Load";
  ui.arenaLoad.addEventListener("click", onArenaLoad);

  const arenaRow = document.createElement("div");
  arenaRow.className = "arena-row";
  arenaRow.append(ui.arenaUrl, ui.arenaLoad);

  ui.arenaLimit = numberInput("arenaLimit", ARENA_IMAGE_CAP, 1, ARENA_IMAGE_CAP);
  ui.arenaLimit.addEventListener("change", () => {
    ui.arenaLimit.value = String(readImportLimit());
  });

  ui.arenaStatus = document.createElement("div");
  ui.arenaStatus.className = "status";

  const arena = document.createElement("div");
  arena.className = "arena";
  const arenaLabel = document.createElement("span");
  arenaLabel.textContent = "Are.na channel";
  arena.append(arenaLabel, arenaRow, field("Import limit", ui.arenaLimit), ui.arenaStatus);

  ui.exportMeta = document.createElement("div");
  ui.exportMeta.className = "export-meta";

  ui.counter = document.createElement("div");
  ui.counter.className = "counter";
  ui.counter.textContent = "0/" + ARENA_IMAGE_CAP;

  const previewMeta = document.createElement("div");
  previewMeta.className = "preview-meta";
  previewMeta.append(ui.exportMeta, ui.counter);

  ui.canvas = document.createElement("canvas");
  ui.canvas.width = 480;
  ui.canvas.height = 480;
  ui.ctx = ui.canvas.getContext("2d");

  ui.exportImg = document.createElement("img");
  ui.exportImg.alt = "Exported GIF preview";
  ui.exportImg.hidden = true;

  const previewStage = document.createElement("div");
  previewStage.className = "preview-stage";
  previewStage.append(ui.canvas, ui.exportImg);

  const preview = document.createElement("div");
  preview.className = "preview";
  preview.append(previewStage, previewMeta);

  ui.play = document.createElement("button");
  ui.play.type = "button";
  ui.play.textContent = "Play";
  ui.play.disabled = true;
  ui.play.addEventListener("click", togglePlay);

  ui.width = numberInput("width", 480, 1, 4096);
  ui.height = numberInput("height", 480, 1, 4096);
  ui.duration = numberInput("duration", 200, 10, 60000);
  ui.padding = numberInput("padding", 0, 0, 2000);
  ui.background = document.createElement("input");
  ui.background.type = "color";
  ui.background.id = "background";
  ui.background.value = "#000000";
  ui.background.addEventListener("input", onSettingsChange);

  ui.fit = document.createElement("input");
  ui.fit.type = "radio";
  ui.fit.name = "fitMode";
  ui.fit.value = "fit";
  ui.fit.checked = true;
  ui.fit.addEventListener("change", onSettingsChange);

  ui.fill = document.createElement("input");
  ui.fill.type = "radio";
  ui.fill.name = "fitMode";
  ui.fill.value = "fill";
  ui.fill.addEventListener("change", onSettingsChange);

  const fitLabel = document.createElement("label");
  fitLabel.append(ui.fit, document.createTextNode(" Fit"));
  const fillLabel = document.createElement("label");
  fillLabel.append(ui.fill, document.createTextNode(" Fill"));
  const modeRow = document.createElement("div");
  modeRow.className = "row";
  modeRow.append(fitLabel, fillLabel);

  ui.quality = document.createElement("input");
  ui.quality.type = "range";
  ui.quality.min = "1";
  ui.quality.max = "100";
  ui.quality.value = "80";
  ui.quality.addEventListener("input", onSettingsChange);

  ui.qualityValue = document.createElement("span");
  ui.qualityValue.textContent = "80";
  const qualityRow = document.createElement("label");
  qualityRow.className = "field";
  const qualityLabel = document.createElement("span");
  qualityLabel.textContent = "Quality";
  const qualityWrap = document.createElement("span");
  qualityWrap.className = "row";
  qualityWrap.append(ui.quality, ui.qualityValue);
  qualityRow.append(qualityLabel, qualityWrap);

  ui.download = document.createElement("button");
  ui.download.type = "button";
  ui.download.textContent = "Download GIF";
  ui.download.disabled = true;
  ui.download.addEventListener("click", downloadGif);

  ui.status = document.createElement("div");
  ui.status.className = "status";
  ui.status.textContent = "Upload a folder or zip, or paste an Are.na channel";

  root.append(
    field("Images (folder or zip)", ui.files),
    arena,
    preview,
    ui.play,
    field("Width (px)", ui.width),
    field("Height (px)", ui.height),
    field("Duration (ms)", ui.duration),
    field("Padding (px)", ui.padding),
    field("Background", ui.background),
    modeRow,
    qualityRow,
    ui.download,
    ui.status
  );
  const about = root.querySelector(".about");
  if (about) root.append(about);
  const credit = root.querySelector(".credit");
  if (credit) root.append(credit);
}

function setStatus(text) {
  ui.status.textContent = text;
}

function readImportLimit() {
  if (!ui.arenaLimit) return ARENA_IMAGE_CAP;
  const n = Math.round(Number(ui.arenaLimit.value));
  if (!Number.isFinite(n)) return ARENA_IMAGE_CAP;
  return Math.max(1, Math.min(ARENA_IMAGE_CAP, n));
}

function updateCounter(n) {
  if (!ui.counter) return;
  const shown = n != null ? n : state.frames.length ? state.frameIndex + 1 : 0;
  ui.counter.textContent = shown + "/" + readImportLimit();
}

function readSettings() {
  const width = Math.max(1, Math.min(4096, Number(ui.width.value) || 1));
  const height = Math.max(1, Math.min(4096, Number(ui.height.value) || 1));
  const duration = Math.max(10, Number(ui.duration.value) || 10);
  const padding = Math.max(0, Number(ui.padding.value) || 0);
  const quality = Math.max(1, Math.min(100, Number(ui.quality.value) || 80));
  const fitMode = ui.fill.checked ? "fill" : "fit";
  const background = ui.background.value || "#000000";
  return { width, height, duration, padding, quality, fitMode, background };
}

function gifEncoderQuality(userQuality) {
  return Math.max(1, Math.min(30, Math.round(31 - (userQuality / 100) * 30)));
}

function gifDelayMs(duration) {
  return Math.max(10, Math.round(duration / 10) * 10);
}

function pixelSettingsKey(s) {
  return [s.width, s.height, s.padding, s.fitMode, s.background, s.quality].join("|");
}

function exportSettingsKey(s) {
  return pixelSettingsKey(s) + "|" + gifDelayMs(s.duration);
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function updateExportMeta() {
  if (!ui.exportMeta) return;
  const s = readSettings();
  const delay = gifDelayMs(s.duration);
  const parts = [s.width + "x" + s.height, delay + "ms"];
  if (state.exportUrl && !ui.exportImg.hidden) {
    parts.push(formatBytes(state.exportBytes), "GIF");
  } else if (state.frames.length && previewState.cache.size) {
    let total = 0;
    for (const entry of previewState.cache.values()) total += entry.bytes;
    const est = Math.round((total / previewState.cache.size) * state.frames.length);
    parts.push("~" + formatBytes(est));
  }
  ui.exportMeta.textContent = parts.join(" · ");
}

function pagesToGifBlob(frame) {
  const lastIdx = frame.data.length - 1;
  const len = lastIdx * frame.pageSize + frame.cursor;
  const bytes = new Uint8Array(len);
  let offset = 0;
  for (let i = 0; i < frame.data.length; i++) {
    const page = frame.data[i];
    if (i === lastIdx) {
      bytes.set(page.subarray(0, frame.cursor), offset);
    } else {
      bytes.set(page, offset);
      offset += frame.pageSize;
    }
  }
  return new Blob([bytes], { type: "image/gif" });
}

async function decodeGifBlob(blob) {
  try {
    return await createImageBitmap(blob);
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function resetPreviewWorker() {
  if (previewState.worker) {
    previewState.worker.terminate();
    previewState.worker = null;
  }
  previewState.busy = false;
}

function clearPreviewCache() {
  if (previewState.timer) {
    clearTimeout(previewState.timer);
    previewState.timer = 0;
  }
  previewState.token += 1;
  for (const entry of previewState.cache.values()) {
    if (entry.bitmap && typeof entry.bitmap.close === "function") entry.bitmap.close();
  }
  previewState.cache.clear();
  previewState.key = "";
}

function clearExportPreview(resumePlayback) {
  const wasShowingExport = Boolean(state.exportUrl && ui.exportImg && !ui.exportImg.hidden);
  if (state.exportUrl) {
    URL.revokeObjectURL(state.exportUrl);
    state.exportUrl = null;
    state.exportBytes = 0;
    state.exportKey = "";
  }
  if (ui.exportImg) {
    ui.exportImg.hidden = true;
    ui.exportImg.removeAttribute("src");
  }
  if (ui.canvas) ui.canvas.hidden = false;
  if (wasShowingExport && resumePlayback && state.frames.length > 1) {
    state.playing = true;
    state.lastSwitch = 0;
    ui.play.textContent = "Pause";
  }
}

function previewCacheLimit(width, height) {
  const frameBytes = Math.max(1, width * height * 4);
  return Math.max(2, Math.min(state.frames.length || 2, Math.floor((32 * 1024 * 1024) / frameBytes)));
}

function schedulePreviewEncode(delayMs = 120) {
  if (previewState.timer) clearTimeout(previewState.timer);
  previewState.timer = setTimeout(() => {
    previewState.timer = 0;
    if (!state.frames.length || state.encoding || (state.exportUrl && !ui.exportImg.hidden)) return;
    if (previewState.busy) resetPreviewWorker();
    encodePreviewFrame(state.frameIndex);
  }, delayMs);
}

function nextUncachedFrame(startIndex) {
  const total = state.frames.length;
  for (let offset = 1; offset <= total; offset++) {
    const idx = (startIndex + offset) % total;
    if (!previewState.cache.has(idx)) return idx;
  }
  return -1;
}

function encodePreviewFrame(frameIndex) {
  if (!state.frames.length || state.encoding || previewState.busy) return;
  if (frameIndex < 0 || frameIndex >= state.frames.length) return;

  const s = readSettings();
  const key = pixelSettingsKey(s);
  if (previewState.key !== key) {
    for (const entry of previewState.cache.values()) {
      if (entry.bitmap && typeof entry.bitmap.close === "function") entry.bitmap.close();
    }
    previewState.cache.clear();
    previewState.key = key;
  }
  if (previewState.cache.has(frameIndex)) return;

  if (!previewState.offscreen) {
    previewState.offscreen = document.createElement("canvas");
    previewState.offCtx = previewState.offscreen.getContext("2d", { willReadFrequently: true });
  }
  if (previewState.offscreen.width !== s.width) previewState.offscreen.width = s.width;
  if (previewState.offscreen.height !== s.height) previewState.offscreen.height = s.height;

  drawFrame(
    previewState.offCtx,
    state.frames[frameIndex],
    s.width,
    s.height,
    s.padding,
    s.fitMode,
    s.background
  );
  const imageData = previewState.offCtx.getImageData(0, 0, s.width, s.height);

  if (!previewState.worker) {
    previewState.worker = new Worker(workerUrl);
  }

  const token = previewState.token;
  previewState.busy = true;

  previewState.worker.onmessage = async (event) => {
    previewState.busy = false;
    if (token !== previewState.token || key !== previewState.key) {
      if (state.frames.length && !state.encoding && !previewState.timer) {
        encodePreviewFrame(state.frameIndex);
      }
      return;
    }

    try {
      const blob = pagesToGifBlob(event.data);
      const bitmap = await decodeGifBlob(blob);
      if (token !== previewState.token || key !== previewState.key) {
        if (typeof bitmap.close === "function") bitmap.close();
        return;
      }

      const maxEntries = previewCacheLimit(s.width, s.height);
      while (previewState.cache.size >= maxEntries) {
        const oldestKey = previewState.cache.keys().next().value;
        const oldest = previewState.cache.get(oldestKey);
        previewState.cache.delete(oldestKey);
        if (oldest && oldest.bitmap && typeof oldest.bitmap.close === "function") {
          oldest.bitmap.close();
        }
      }

      previewState.cache.set(frameIndex, { bitmap, bytes: blob.size });
      if (state.frameIndex === frameIndex && !ui.canvas.hidden) {
        draw();
      } else {
        updateExportMeta();
      }

      if (
        state.playing &&
        !state.encoding &&
        !previewState.timer &&
        s.width * s.height <= 640 * 640 &&
        previewState.cache.size < maxEntries
      ) {
        const nextIdx = nextUncachedFrame(state.frameIndex);
        if (nextIdx !== -1) encodePreviewFrame(nextIdx);
      }
    } catch {
      // Keep crisp canvas fallback if preview decode fails
    }
  };

  previewState.worker.onerror = () => {
    resetPreviewWorker();
  };

  previewState.worker.postMessage(
    {
      index: 0,
      last: true,
      delay: gifDelayMs(s.duration),
      transparent: null,
      width: s.width,
      height: s.height,
      quality: gifEncoderQuality(s.quality),
      dither: false,
      globalPalette: false,
      repeat: 0,
      canTransfer: false,
      data: imageData.data,
    },
    [imageData.data.buffer]
  );
}

function drawFrame(ctx, img, width, height, padding, fitMode, background) {
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const pad = Math.max(
    0,
    Math.min(padding, Math.floor((width - 1) / 2), Math.floor((height - 1) / 2))
  );
  const boxW = width - pad * 2;
  const boxH = height - pad * 2;
  const scale =
    fitMode === "fill"
      ? Math.max(boxW / img.width, boxH / img.height)
      : Math.min(boxW / img.width, boxH / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  const dx = pad + (boxW - dw) / 2;
  const dy = pad + (boxH - dh) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, boxW, boxH);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

function draw() {
  const s = readSettings();
  const { width, height, padding, fitMode, background } = s;
  if (ui.canvas.width !== width) ui.canvas.width = width;
  if (ui.canvas.height !== height) ui.canvas.height = height;
  ui.canvas.style.aspectRatio = width + " / " + height;

  if (!state.frames.length) {
    ui.ctx.fillStyle = background;
    ui.ctx.fillRect(0, 0, width, height);
    updateCounter(0);
    updateExportMeta();
    return;
  }

  const key = pixelSettingsKey(s);
  const cached = previewState.key === key ? previewState.cache.get(state.frameIndex) : null;
  if (cached) {
    ui.ctx.clearRect(0, 0, width, height);
    ui.ctx.drawImage(cached.bitmap, 0, 0);
  } else {
    const img = state.frames[state.frameIndex];
    drawFrame(ui.ctx, img, width, height, padding, fitMode, background);
    if (!previewState.busy && !previewState.timer && !state.encoding && !ui.canvas.hidden) {
      encodePreviewFrame(state.frameIndex);
    }
  }
  updateCounter();
  updateExportMeta();
}

function onSettingsChange() {
  const s = readSettings();
  ui.qualityValue.textContent = String(s.quality);

  const nextExportKey = exportSettingsKey(s);
  if (state.exportUrl && nextExportKey !== state.exportKey) {
    clearExportPreview(true);
  }

  const nextPixelKey = pixelSettingsKey(s);
  const pixelChanged = previewState.key !== nextPixelKey;
  if (previewState.key && pixelChanged) {
    clearPreviewCache();
  }

  if (
    state.frames.length &&
    !state.encoding &&
    !ui.canvas.hidden &&
    (pixelChanged || !previewState.cache.has(state.frameIndex))
  ) {
    schedulePreviewEncode(120);
  }

  draw();
}

function togglePlay() {
  if (!state.frames.length) return;
  if (state.exportUrl && !ui.exportImg.hidden) {
    ui.exportImg.hidden = true;
    ui.canvas.hidden = false;
    state.playing = false;
    state.lastSwitch = 0;
    ui.play.textContent = "Play";
    draw();
    return;
  }
  state.playing = !state.playing;
  state.lastSwitch = 0;
  ui.play.textContent = state.playing ? "Pause" : "Play";
  if (state.playing && !previewState.busy && !previewState.timer) {
    const nextIdx = nextUncachedFrame(state.frameIndex);
    if (nextIdx !== -1) encodePreviewFrame(nextIdx);
  }
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!state.playing || !state.frames.length) return;
  const delay = gifDelayMs(readSettings().duration);
  if (!state.lastSwitch) state.lastSwitch = now;
  if (now - state.lastSwitch >= delay) {
    state.frameIndex = (state.frameIndex + 1) % state.frames.length;
    state.lastSwitch = now;
    draw();
  }
}

function clearFrames() {
  clearExportPreview(false);
  clearPreviewCache();
  resetPreviewWorker();
  for (const frame of state.frames) {
    if (typeof frame.close === "function") frame.close();
  }
  state.frames = [];
  state.frameIndex = 0;
  state.playing = false;
  state.lastSwitch = 0;
  ui.play.textContent = "Play";
  ui.play.disabled = true;
  ui.download.disabled = true;
  if (ui.arenaStatus) ui.arenaStatus.textContent = "";
  updateCounter(0);
  updateExportMeta();
}

function isImagePath(name) {
  if (!name) return false;
  if (name.startsWith("__MACOSX/") || name.includes("__MACOSX/")) return false;
  const base = name.split("/").pop();
  if (!base || base.startsWith(".") || base === ".DS_Store") return false;
  return IMAGE_EXT.test(base);
}

function isImageEntry(name, entry) {
  if (!entry || entry.dir) return false;
  return isImagePath(name);
}

function sortNames(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

async function loadZip(file) {
  clearFrames();
  setStatus("Reading zip…");
  const zip = await window.JSZip.loadAsync(file);
  const names = Object.keys(zip.files)
    .filter((name) => isImageEntry(name, zip.files[name]))
    .sort(sortNames);

  if (!names.length) {
    draw();
    setStatus("No images found in zip");
    return;
  }

  const frames = [];
  for (const name of names) {
    const ext = name.split(".").pop().toLowerCase();
    const buffer = await zip.files[name].async("arraybuffer");
    const blob = new Blob([buffer], { type: MIME[ext] || "application/octet-stream" });
    frames.push(await createImageBitmap(blob));
  }

  setFrames(frames, frames.length + " image" + (frames.length === 1 ? "" : "s"));
}

function isZipFile(file) {
  if (!file) return false;
  if (/\.zip$/i.test(file.name)) return true;
  return file.type === "application/zip" || file.type === "application/x-zip-compressed";
}

async function onFilesChosen(event) {
  const list = event.target.files;
  if (!list || !list.length) return;
  const files = Array.from(list);
  try {
    if (files.length === 1 && isZipFile(files[0])) {
      await libsReady;
      await loadZip(files[0]);
    } else {
      await loadFolder(files);
    }
  } catch (err) {
    clearFrames();
    draw();
    setStatus(err && err.message ? err.message : "Could not read files");
  }
}

async function loadFolder(fileList) {
  clearFrames();
  setStatus("Reading folder…");
  const files = Array.from(fileList)
    .filter((file) => isImagePath(file.webkitRelativePath || file.name))
    .sort((a, b) => sortNames(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));

  if (!files.length) {
    draw();
    setStatus("No images found in folder");
    return;
  }

  const frames = [];
  for (const file of files) {
    frames.push(await createImageBitmap(file));
  }

  setFrames(frames, frames.length + " image" + (frames.length === 1 ? "" : "s"));
}

function parseChannelSlug(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;

  let path = trimmed;
  if (/are\.na/i.test(trimmed)) {
    try {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : "https://" + trimmed.replace(/^\/+/, "");
      const url = new URL(href);
      path = url.pathname;
    } catch {
      return null;
    }
  }

  const parts = path.split("/").filter(Boolean);
  if (!parts.length) return null;
  try {
    return decodeURIComponent(parts[parts.length - 1]);
  } catch {
    return parts[parts.length - 1];
  }
}

function arenaImageSrc(block) {
  const image = block && block.image;
  if (!image) return null;
  return (image.large && image.large.src) || (image.medium && image.medium.src) || image.src || null;
}

async function fetchChannelImageUrls(slug, limit) {
  const urls = [];
  let capped = false;
  const cap = Math.max(1, Math.min(ARENA_IMAGE_CAP, limit || ARENA_IMAGE_CAP));

  for (let page = 1; page <= ARENA_MAX_PAGES; page++) {
    const res = await fetch(
      ARENA_API +
        "/channels/" +
        encodeURIComponent(slug) +
        "/contents?per=100&page=" +
        page +
        "&sort=position_desc"
    );

    if (res.status === 401 || res.status === 403) {
      throw new Error("Channel is private");
    }
    if (res.status === 404) {
      throw new Error("Channel not found");
    }
    if (!res.ok) {
      throw new Error("Could not load channel");
    }

    const json = await res.json();
    const data = json.data || [];
    for (const block of data) {
      if (block.type !== "Image" || block.state !== "available") continue;
      const src = arenaImageSrc(block);
      if (!src) continue;
      if (urls.length >= cap) {
        capped = true;
        break;
      }
      urls.push(src);
    }

    const hasMore = json.meta && json.meta.has_more_pages;
    if (urls.length >= cap) {
      if (hasMore) capped = true;
      break;
    }
    if (!hasMore) break;
  }

  return { urls, capped };
}

async function bitmapFromUrl(url) {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error("image fetch failed");
  const blob = await res.blob();
  return createImageBitmap(blob);
}

function setFrames(frames, status, target) {
  clearExportPreview(false);
  clearPreviewCache();
  state.frames = frames;
  state.frameIndex = 0;
  state.lastSwitch = 0;
  state.playing = frames.length > 1;
  ui.play.disabled = false;
  ui.play.textContent = state.playing ? "Pause" : "Play";
  ui.download.disabled = false;
  schedulePreviewEncode(0);
  draw();
  (target || ui.status).textContent = status;
}

async function loadArenaChannel(slug) {
  clearFrames();
  draw();
  ui.arenaStatus.textContent = "Loading channel…";

  const { urls, capped } = await fetchChannelImageUrls(slug, readImportLimit());
  if (!urls.length) {
    ui.arenaStatus.textContent = "No images found";
    return;
  }

  const frames = [];
  let failed = 0;
  for (let i = 0; i < urls.length; i++) {
    ui.arenaStatus.textContent = "Loading channel… " + (i + 1) + "/" + urls.length;
    updateCounter(i + 1);
    try {
      frames.push(await bitmapFromUrl(urls[i]));
    } catch {
      failed += 1;
    }
  }

  if (!frames.length) {
    draw();
    ui.arenaStatus.textContent = "Could not load images";
    return;
  }

  let status = frames.length + " image" + (frames.length === 1 ? "" : "s");
  if (capped) status += " (capped)";
  if (failed) status += ", " + failed + " failed";
  setFrames(frames, status, ui.arenaStatus);
}

async function onArenaLoad() {
  if (state.encoding) return;
  const raw = (ui.arenaUrl.value || "").trim() || ARENA_DEFAULT_URL;
  const slug = parseChannelSlug(raw);
  if (!slug) {
    ui.arenaStatus.textContent = "Paste a public Are.na channel link";
    return;
  }

  ui.arenaLoad.disabled = true;
  try {
    await loadArenaChannel(slug);
  } catch (err) {
    clearFrames();
    draw();
    ui.arenaStatus.textContent = err && err.message ? err.message : "Could not load channel";
  } finally {
    ui.arenaLoad.disabled = false;
  }
}

function triggerGifDownload(url) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "aregif.gif";
  a.click();
}

function downloadGif() {
  if (!state.frames.length || state.encoding) return;

  const settings = readSettings();
  const { width, height, duration, padding, quality, fitMode, background } = settings;
  const currentExportKey = exportSettingsKey(settings);

  if (state.exportUrl && state.exportKey === currentExportKey) {
    triggerGifDownload(state.exportUrl);
    return;
  }

  clearExportPreview(false);
  resetPreviewWorker();
  if (previewState.timer) {
    clearTimeout(previewState.timer);
    previewState.timer = 0;
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const gif = new window.GIF({
    workers: 2,
    quality: gifEncoderQuality(quality),
    width,
    height,
    workerScript: workerUrl,
    repeat: 0,
    background,
  });

  for (const img of state.frames) {
    drawFrame(ctx, img, width, height, padding, fitMode, background);
    gif.addFrame(ctx, { delay: duration, copy: true });
  }

  state.encoding = true;
  ui.download.disabled = true;
  setStatus("Encoding…");

  gif.on("progress", (p) => {
    setStatus("Encoding " + Math.round(p * 100) + "%");
  });

  gif.on("finished", (blob) => {
    state.encoding = false;
    ui.download.disabled = false;
    const url = URL.createObjectURL(blob);
    triggerGifDownload(url);

    if (state.frames.length && exportSettingsKey(readSettings()) === currentExportKey) {
      state.exportUrl = url;
      state.exportBytes = blob.size;
      state.exportKey = currentExportKey;

      ui.exportImg.src = url;
      ui.exportImg.style.aspectRatio = width + " / " + height;
      ui.exportImg.hidden = false;
      ui.canvas.hidden = true;
      state.playing = false;
      ui.play.textContent = state.frames.length > 1 ? "Pause" : "Play";
      updateExportMeta();
    } else {
      URL.revokeObjectURL(url);
    }

    setStatus(
      state.frames.length +
        " image" +
        (state.frames.length === 1 ? "" : "s") +
        " · " +
        formatBytes(blob.size)
    );
  });

  gif.on("error", (err) => {
    state.encoding = false;
    ui.download.disabled = false;
    setStatus(err && err.message ? err.message : "Encode failed");
  });

  gif.render();
}

function loadScript(href) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = href;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load " + href));
    document.head.appendChild(script);
  });
}

async function main() {
  injectStyles();
  const base = import.meta.url;
  libsReady = Promise.all([
    loadScript(new URL("./vendor/jszip.min.js", base).href),
    loadScript(new URL("./vendor/gif.js", base).href),
  ]);
  buildUi();
  draw();
  requestAnimationFrame(tick);
  await libsReady;
}

main().catch((err) => {
  setStatus(err && err.message ? err.message : "Failed to start");
});
