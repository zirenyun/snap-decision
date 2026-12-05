(() => {
  "use strict";

  const STORAGE_KEY = "gemini_api_key";
  const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions";
  const MODEL = "gemini-decision-1";
  const MAX_WIDTH = 1280;
  const JPEG_QUALITY = 0.78;
  const MAX_HISTORY = 5;
  const BLUR_THRESHOLD = 0.60;
  const REQUEST_TIMEOUT_MS = 30000;

  const els = {
    keyStatusBadge: document.getElementById("keyStatusBadge"),
    openSettingsBtn: document.getElementById("openSettingsBtn"),
    errorBox: document.getElementById("errorBox"),
    errorText: document.getElementById("errorText"),
    closeErrorBtn: document.getElementById("closeErrorBtn"),
    idleState: document.getElementById("idleState"),
    loadingState: document.getElementById("loadingState"),
    loadingPreview: document.getElementById("loadingPreview"),
    loadingText: document.getElementById("loadingText"),
    answerState: document.getElementById("answerState"),
    answerLetter: document.getElementById("answerLetter"),
    confidenceBadge: document.getElementById("confidenceBadge"),
    latencyBadge: document.getElementById("latencyBadge"),
    metaBadge: document.getElementById("metaBadge"),
    blurWarning: document.getElementById("blurWarning"),
    blurWarningText: document.getElementById("blurWarningText"),
    probStrip: document.getElementById("probStrip"),
    resultThumb: document.getElementById("resultThumb"),
    historyCount: document.getElementById("historyCount"),
    historyList: document.getElementById("historyList"),
    sharpModeToggle: document.getElementById("sharpModeToggle"),
    cameraBtn: document.getElementById("cameraBtn"),
    galleryBtn: document.getElementById("galleryBtn"),
    cameraInput: document.getElementById("cameraInput"),
    galleryInput: document.getElementById("galleryInput"),
    settingsModal: document.getElementById("settingsModal"),
    closeModalBtn: document.getElementById("closeModalBtn"),
    apiKeyInput: document.getElementById("apiKeyInput"),
    toggleKeyVisibilityBtn: document.getElementById("toggleKeyVisibilityBtn"),
    modalFeedback: document.getElementById("modalFeedback"),
    testSaveKeyBtn: document.getElementById("testSaveKeyBtn"),
    clearKeyBtn: document.getElementById("clearKeyBtn")
  };

  let sessionHistory = [];
  let activeHistoryId = null;
  let isBusy = false;

  function getApiKey() {
    try {
      return (localStorage.getItem(STORAGE_KEY) || "").trim();
    } catch (_) {
      return "";
    }
  }

  function updateKeyStatusUI() {
    const hasKey = getApiKey().length > 0;
    els.keyStatusBadge.textContent = hasKey ? "Siap" : "Isi Key";
    els.keyStatusBadge.classList.toggle("status-ready", hasKey);
    els.keyStatusBadge.classList.toggle("status-missing", !hasKey);
    els.clearKeyBtn.hidden = !hasKey;
  }

  function showError(message) {
    els.errorText.textContent = message;
    els.errorBox.hidden = false;
  }

  function clearError() {
    els.errorBox.hidden = true;
    els.errorText.textContent = "";
  }

  function setBusy(busy) {
    isBusy = busy;
    els.cameraBtn.disabled = busy;
    els.galleryBtn.disabled = busy;
  }

  function showViewState(stateName) {
    els.idleState.hidden = stateName !== "idle";
    els.loadingState.hidden = stateName !== "loading";
    els.answerState.hidden = stateName !== "answer";
  }

  function setModalFeedback(message, type) {
    if (!message) {
      els.modalFeedback.hidden = true;
      els.modalFeedback.textContent = "";
      els.modalFeedback.className = "modal-feedback";
      return;
    }
    els.modalFeedback.textContent = message;
    els.modalFeedback.className = `modal-feedback is-${type}`;
    els.modalFeedback.hidden = false;
  }

  function openSettingsModal(hintMessage) {
    els.apiKeyInput.value = getApiKey();
    els.apiKeyInput.type = "password";
    els.toggleKeyVisibilityBtn.textContent = "Lihat";
    updateKeyStatusUI();
    if (hintMessage) {
      setModalFeedback(hintMessage, "info");
    } else {
      setModalFeedback("", "info");
    }
    els.settingsModal.hidden = false;
    els.apiKeyInput.focus();
  }

  function closeSettingsModal() {
    els.settingsModal.hidden = true;
    setModalFeedback("", "info");
  }

  async function extractApiError(response, rawText) {
    const statusLine = `HTTP ${response.status}${response.statusText ? ` (${response.statusText})` : ""}`;
    if (!rawText) {
      return `${statusLine}: Respons error kosong dari server.`;
    }
    try {
      const parsed = JSON.parse(rawText);
      const googleMessage = parsed?.error?.message || parsed?.message || "";
      const googleStatus = parsed?.error?.status ? ` [${parsed.error.status}]` : "";
      const prettyJson = JSON.stringify(parsed, null, 2);
      if (googleMessage) {
        return `${statusLine}${googleStatus}\n${googleMessage}\n\n${prettyJson}`;
      }
      return `${statusLine}\n${prettyJson}`;
    } catch (_) {
      return `${statusLine}\n${rawText}`;
    }
  }

  async function postDecisionRequest(payload, apiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const startMs = performance.now();

    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const latencyMs = Math.round(performance.now() - startMs);
      const rawText = await response.text();

      if (!response.ok) {
        const errorMessage = await extractApiError(response, rawText);
        throw new Error(errorMessage);
      }

      let data;
      try {
        data = JSON.parse(rawText);
      } catch (_) {
        throw new Error(`HTTP ${response.status}: Respons bukan JSON valid.\n${rawText}`);
      }

      return { data, latencyMs };
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(`Timeout (${REQUEST_TIMEOUT_MS / 1000}s): Permintaan ke Gemini Decision 1 terlalu lama.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function decodeImageFallback(file) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Gagal membaca file gambar."));
        image.src = objectUrl;
      });
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        close: () => {}
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function decodeImageWithExif(file) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: () => bitmap.close()
        };
      } catch (_) {
        return decodeImageFallback(file);
      }
    }
    return decodeImageFallback(file);
  }

  async function preprocessImage(file, sharpMode) {
    const decoded = await decodeImageWithExif(file);
    try {
      const scale = decoded.width > MAX_WIDTH ? MAX_WIDTH / decoded.width : 1;
      const targetWidth = Math.max(1, Math.round(decoded.width * scale));
      const targetHeight = Math.max(1, Math.round(decoded.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Canvas 2D context tidak tersedia di browser ini.");
      }

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.filter = sharpMode ? "contrast(1.25) grayscale(1)" : "none";
      ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);
      ctx.filter = "none";

      const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
      const commaIdx = dataUrl.indexOf(",");
      const base64StringTanpaPrefix = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const sizeKb = Math.max(1, Math.round((base64StringTanpaPrefix.length * 3) / 4 / 1024));

      // Thumbnail kecil untuk riwayat sesi
      const thumbMax = 112;
      const thumbScale = Math.min(1, thumbMax / Math.max(targetWidth, targetHeight));
      const thumbW = Math.max(1, Math.round(targetWidth * thumbScale));
      const thumbH = Math.max(1, Math.round(targetHeight * thumbScale));

      const thumbCanvas = document.createElement("canvas");
      thumbCanvas.width = thumbW;
      thumbCanvas.height = thumbH;
      const thumbCtx = thumbCanvas.getContext("2d");
      let thumbDataUrl = dataUrl;
      if (thumbCtx) {
        thumbCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
        thumbDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.65);
      }

      return {
        base64StringTanpaPrefix,
        thumbDataUrl,
        sizeKb,
        width: targetWidth,
        height: targetHeight
      };
    } finally {
      decoded.close();
    }
  }

  async function analyzeQuestionImage(base64StringTanpaPrefix, apiKey) {
    const payload = {
      model: MODEL,
      input: [
        {
          type: "text",
          text: "Baca gambar soal pilihan ganda ini dan tentukan jawaban yang paling benar."
        },
        {
          type: "image",
          data: base64StringTanpaPrefix,
          mime_type: "image/jpeg"
        }
      ],
      questions: {
        jawaban: {
          type: "choice",
          instructions: "Pilih satu huruf opsi jawaban yang paling benar.",
          criteria: {
            A: "Opsi A benar",
            B: "Opsi B benar",
            C: "Opsi C benar",
            D: "Opsi D benar",
            E: "Opsi E benar"
          }
        },
        terbaca: {
          type: "noul",
          instructions: "Apakah teks soal dan opsi jawaban pada gambar cukup jelas terbaca?"
        }
      }
    };

    const { data, latencyMs } = await postDecisionRequest(payload, apiKey);

    const choice = data?.answers?.jawaban?.choice;
    const confidence = data?.answers?.jawaban?.confidence;
    const readability = data?.answers?.terbaca?.noul;
    const probabilities = data?.answers?.jawaban?.probabilities || null;

    if (!choice) {
      if (data?.prompt_feedback?.block_reason) {
        throw new Error(
          `Permintaan diblokir oleh filter konten (${data.prompt_feedback.block_reason}).\n${JSON.stringify(data, null, 2)}`
        );
      }
      throw new Error(`Respons tidak memuat answers.jawaban.choice:\n${JSON.stringify(data, null, 2)}`);
    }

    return {
      choice,
      confidence: typeof confidence === "number" ? confidence : 0,
      readability: typeof readability === "number" ? readability : null,
      probabilities,
      latencyMs
    };
  }

  function renderProbabilities(probabilities, winnerChoice) {
    els.probStrip.replaceChildren();
    if (!probabilities || typeof probabilities !== "object") {
      els.probStrip.hidden = true;
      return;
    }

    const keys = ["A", "B", "C", "D", "E"].filter((k) => k in probabilities);
    if (keys.length === 0) {
      els.probStrip.hidden = true;
      return;
    }

    for (const key of keys) {
      const pct = Math.round(Number(probabilities[key] || 0) * 100);
      const cell = document.createElement("div");
      cell.className = `prob-item${key === winnerChoice ? " is-winner" : ""}`;

      const kSpan = document.createElement("span");
      kSpan.className = "prob-key";
      kSpan.textContent = key;

      const vSpan = document.createElement("span");
      vSpan.className = "prob-val";
      vSpan.textContent = `${pct}%`;

      cell.append(kSpan, vSpan);
      els.probStrip.appendChild(cell);
    }

    els.probStrip.hidden = false;
  }

  function renderResult(item) {
    activeHistoryId = item.id;

    els.answerLetter.textContent = item.choice;

    const confPct = Math.round(item.confidence * 100);
    els.confidenceBadge.textContent = `${confPct}%`;
    els.confidenceBadge.classList.remove("tier-high", "tier-mid", "tier-low");
    if (item.confidence >= 0.8) {
      els.confidenceBadge.classList.add("tier-high");
    } else if (item.confidence >= 0.6) {
      els.confidenceBadge.classList.add("tier-mid");
    } else {
      els.confidenceBadge.classList.add("tier-low");
    }

    els.latencyBadge.textContent = `${item.latencyMs} ms`;

    const readText =
      typeof item.readability === "number"
        ? `Jelas ${Math.round(item.readability * 100)}%`
        : "Jelas -";
    els.metaBadge.textContent = `${readText} · ${item.sizeKb} KB`;

    if (typeof item.readability === "number" && item.readability < BLUR_THRESHOLD) {
      const readPct = Math.round(item.readability * 100);
      els.blurWarningText.textContent = `Foto agak buram, disarankan jepret ulang (skor terbaca ${readPct}%)`;
      els.blurWarning.hidden = false;
    } else {
      els.blurWarning.hidden = true;
    }

    renderProbabilities(item.probabilities, item.choice);
    els.resultThumb.src = item.thumbDataUrl;

    showViewState("answer");
    renderHistory();
  }

  function renderHistory() {
    els.historyCount.textContent = `${sessionHistory.length}/${MAX_HISTORY}`;
    els.historyList.replaceChildren();

    if (sessionHistory.length === 0) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = "Belum ada jepretan pada sesi ini.";
      els.historyList.appendChild(empty);
      return;
    }

    for (const item of sessionHistory) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `history-item${item.id === activeHistoryId ? " is-active" : ""}`;
      btn.addEventListener("click", () => {
        clearError();
        renderResult(item);
      });

      const img = document.createElement("img");
      img.className = "history-thumb";
      img.src = item.thumbDataUrl;
      img.alt = `Soal ${item.choice}`;

      const info = document.createElement("div");
      info.className = "history-info";

      const choiceEl = document.createElement("span");
      choiceEl.className = "history-choice";
      choiceEl.textContent = item.choice;

      const confEl = document.createElement("span");
      confEl.className = "history-conf";
      confEl.textContent = `${Math.round(item.confidence * 100)}%`;

      info.append(choiceEl, confEl);
      btn.append(img, info);
      els.historyList.appendChild(btn);
    }
  }

  async function handleFileSelected(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file || isBusy) {
      return;
    }

    const apiKey = getApiKey();
    if (!apiKey) {
      openSettingsModal("Masukkan Gemini API Key terlebih dahulu.");
      return;
    }

    clearError();
    setBusy(true);
    els.loadingPreview.hidden = true;
    els.loadingText.textContent = "Memproses & meresize gambar...";
    showViewState("loading");

    try {
      const sharpMode = Boolean(els.sharpModeToggle.checked);
      const processed = await preprocessImage(file, sharpMode);

      els.loadingPreview.src = processed.thumbDataUrl;
      els.loadingPreview.hidden = false;
      els.loadingText.textContent = `Mengirim (${processed.sizeKb} KB) ke Gemini Decision 1...`;

      const result = await analyzeQuestionImage(processed.base64StringTanpaPrefix, apiKey);

      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        choice: result.choice,
        confidence: result.confidence,
        readability: result.readability,
        probabilities: result.probabilities,
        latencyMs: result.latencyMs,
        sizeKb: processed.sizeKb,
        sharpMode,
        thumbDataUrl: processed.thumbDataUrl,
        timestamp: Date.now()
      };

      sessionHistory = [entry, ...sessionHistory].slice(0, MAX_HISTORY);
      renderResult(entry);
    } catch (err) {
      showError(err && err.message ? err.message : String(err));
      if (sessionHistory.length > 0) {
        const current = sessionHistory.find((h) => h.id === activeHistoryId) || sessionHistory[0];
        renderResult(current);
      } else {
        showViewState("idle");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAndSaveKey() {
    const candidateKey = els.apiKeyInput.value.trim();
    if (!candidateKey) {
      setModalFeedback("API Key tidak boleh kosong.", "error");
      els.apiKeyInput.focus();
      return;
    }

    els.testSaveKeyBtn.disabled = true;
    els.clearKeyBtn.disabled = true;
    setModalFeedback("Menguji koneksi ke v1beta/decisions...", "info");

    try {
      const pingPayload = {
        model: MODEL,
        input: "Tes koneksi singkat: apakah 1 + 1 = 2?",
        questions: {
          koneksi: {
            type: "noul",
            instructions: "Apakah pernyataan matematika tersebut benar?"
          }
        }
      };

      const { latencyMs } = await postDecisionRequest(pingPayload, candidateKey);
      localStorage.setItem(STORAGE_KEY, candidateKey);
      updateKeyStatusUI();
      setModalFeedback(`Koneksi berhasil (${latencyMs} ms). API Key disimpan.`, "success");

      setTimeout(() => {
        if (!els.settingsModal.hidden) {
          closeSettingsModal();
        }
      }, 650);
    } catch (err) {
      setModalFeedback(err && err.message ? err.message : String(err), "error");
    } finally {
      els.testSaveKeyBtn.disabled = false;
      els.clearKeyBtn.disabled = false;
    }
  }

  function handleClearKey() {
    localStorage.removeItem(STORAGE_KEY);
    els.apiKeyInput.value = "";
    updateKeyStatusUI();
    setModalFeedback("API Key dihapus dari browser.", "info");
  }

  function triggerPicker(inputEl) {
    if (isBusy) {
      return;
    }
    if (!getApiKey()) {
      openSettingsModal("Isi Gemini API Key terlebih dahulu sebelum memfoto soal.");
      return;
    }
    inputEl.click();
  }

  function registerEvents() {
    els.keyStatusBadge.addEventListener("click", () => openSettingsModal());
    els.openSettingsBtn.addEventListener("click", () => openSettingsModal());
    els.closeModalBtn.addEventListener("click", closeSettingsModal);
    els.closeErrorBtn.addEventListener("click", clearError);

    els.settingsModal.addEventListener("click", (event) => {
      if (event.target === els.settingsModal) {
        closeSettingsModal();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.settingsModal.hidden) {
        closeSettingsModal();
      }
    });

    els.toggleKeyVisibilityBtn.addEventListener("click", () => {
      const isPassword = els.apiKeyInput.type === "password";
      els.apiKeyInput.type = isPassword ? "text" : "password";
      els.toggleKeyVisibilityBtn.textContent = isPassword ? "Sembunyi" : "Lihat";
    });

    els.testSaveKeyBtn.addEventListener("click", handleTestAndSaveKey);
    els.clearKeyBtn.addEventListener("click", handleClearKey);

    els.cameraBtn.addEventListener("click", () => triggerPicker(els.cameraInput));
    els.galleryBtn.addEventListener("click", () => triggerPicker(els.galleryInput));

    els.cameraInput.addEventListener("change", handleFileSelected);
    els.galleryInput.addEventListener("change", handleFileSelected);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  function init() {
    updateKeyStatusUI();
    renderHistory();
    registerEvents();
    registerServiceWorker();
  }

  init();
})();
