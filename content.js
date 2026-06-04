/**
 * VocabSnap - Content Script
 * Detects text selection, shows translate button, calls DeepSeek API directly.
 */

(function () {
  "use strict";

  if (window.__dictTranslatorLoaded) return;
  window.__dictTranslatorLoaded = true;

  const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";
  const DEFAULT_MODEL = "deepseek-v4-flash";
  const CACHE_TTL = 5 * 60 * 1000;
  const BUTTON_SIZE = 38;
  const BUTTON_GAP = 10;

  const WORD_PROMPT = `You are an English translation assistant. For the given English word or phrase, return strictly in this format (leave blank if not applicable):

单词: <word>
音标: <phonetic>
词性: <pos>
释义:
- <Chinese definition>
例句:
- <English example> | <Chinese translation>`;

  const SENTENCE_PROMPT =
    "You are an English translation assistant. Translate the given English sentence into natural Chinese. Return only the Chinese translation, no explanations, no bullet points, no labels.";

  let translateBtn = null;
  let popup = null;
  let popupContent = null;
  let popupStatus = null;
  let popupSaveBtn = null;
  let popupCloseBtn = null;
  let lastSelectedText = "";
  let lastSelectionRect = null;
  let lastSelectionType = "word";
  let mouseX = 0;
  let mouseY = 0;
  let isLoading = false;
  let isDragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let autoSave = true;
  let sentenceModeEnabled = true;
  let apiKey = "";
  let model = DEFAULT_MODEL;
  let streamTarget = null;
  let latestStreamText = "";
  let streamRenderPending = false;
  let currentSelectionType = "word";

  const cache = new Map();

  init();

  async function init() {
    await loadSettings();
    chrome.storage.onChanged.addListener(handleStorageChange);
    bindGlobalEvents();
  }

  async function loadSettings() {
    const syncSettings = await getStorage("sync", {
      model: DEFAULT_MODEL,
      autoSave: true,
      sentenceModeEnabled: true,
    });
    const localSettings = await getStorage("local", {
      apiKey: "",
    });

    apiKey = localSettings.apiKey || "";
    model = syncSettings.model || DEFAULT_MODEL;
    autoSave = Boolean(syncSettings.autoSave);
    sentenceModeEnabled = syncSettings.sentenceModeEnabled !== false;
  }

  function handleStorageChange(changes, areaName) {
    if (areaName === "local") {
      if (changes.apiKey) apiKey = changes.apiKey.newValue || "";
    }
    if (areaName === "sync") {
      if (changes.model) model = changes.model.newValue || DEFAULT_MODEL;
      if (changes.autoSave) autoSave = Boolean(changes.autoSave.newValue);
      if (changes.sentenceModeEnabled)
        sentenceModeEnabled = changes.sentenceModeEnabled.newValue !== false;
    }
  }

  function getStorage(area, defaults) {
    return new Promise((resolve) => {
      chrome.storage[area].get(defaults, resolve);
    });
  }

  function createTranslateBtn() {
    const btn = document.createElement("div");
    btn.className = "dict-translate-btn";
    btn.title = "Translate selected text (Alt+T)";
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 6h9"></path>
      <path d="M7 6c0 4-2 7-4 9"></path>
      <path d="M4 11c1.2 0 2.4.2 3.4.6"></path>
      <path d="M14 5l5 12"></path>
      <path d="M12.5 14h7"></path>
    </svg>`;
    document.body.appendChild(btn);
    return btn;
  }

  function createPopup() {
    const container = document.createElement("div");
    container.className = "dict-popup";
    container.style.display = "none";
    document.body.appendChild(container);
    return container;
  }

  function resetPopup(originalText, selectionType = "word") {
    if (!popup) popup = createPopup();
    popup.replaceChildren();

    const header = document.createElement("div");
    header.className = "dict-header";
    header.addEventListener("mousedown", startDragging);

    const headerTitle = document.createElement("span");
    headerTitle.className = "dict-header-title";
    headerTitle.textContent = "📖 VocabSnap";

    popupCloseBtn = document.createElement("button");
    popupCloseBtn.className = "dict-header-close";
    popupCloseBtn.title = "Close";
    popupCloseBtn.textContent = "×";
    popupCloseBtn.addEventListener("click", hidePopup);

    header.appendChild(headerTitle);
    header.appendChild(popupCloseBtn);

    popupContent = document.createElement("div");
    popupContent.className = "dict-content";

    const actions = document.createElement("div");
    actions.className = "dict-actions";

    popupSaveBtn = document.createElement("button");
    popupSaveBtn.className = "dict-btn dict-btn-save";
    popupSaveBtn.type = "button";

    const closeBtn = document.createElement("button");
    closeBtn.className = "dict-btn dict-btn-close";
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", hidePopup);

    actions.appendChild(popupSaveBtn);
    actions.appendChild(closeBtn);

    popupStatus = document.createElement("div");
    popupStatus.className = "dict-status";
    popupStatus.style.display = "none";

    popup.appendChild(header);
    popup.appendChild(popupContent);
    popup.appendChild(actions);
    popup.appendChild(popupStatus);
    popup.style.display = "block";
    positionPopup(mouseX, mouseY);
  }

  function positionBtn(x, y) {
    if (!translateBtn) return;
    let left = x + 8;
    let top = y - 40;
    if (left + BUTTON_SIZE > window.innerWidth - 10)
      left = x - (BUTTON_SIZE + 8);
    if (top < 10) top = y + 16;
    translateBtn.style.left = `${left + window.scrollX}px`;
    translateBtn.style.top = `${top + window.scrollY}px`;
  }

  function getSelectionRect() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return null;
    }

    const range = selection.getRangeAt(0);
    const rects = Array.from(range.getClientRects()).filter(
      (rect) => rect.width > 0 && rect.height > 0,
    );
    if (rects.length === 0) {
      const rect = range.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0 ? rect : null;
    }

    const bounds = rects.reduce(
      (acc, rect) => ({
        left: Math.min(acc.left, rect.left),
        top: Math.min(acc.top, rect.top),
        right: Math.max(acc.right, rect.right),
        bottom: Math.max(acc.bottom, rect.bottom),
      }),
      {
        left: rects[0].left,
        top: rects[0].top,
        right: rects[0].right,
        bottom: rects[0].bottom,
      },
    );

    return {
      ...bounds,
      x: bounds.left,
      y: bounds.top,
      width: Math.max(0, bounds.right - bounds.left),
      height: Math.max(0, bounds.bottom - bounds.top),
      toJSON() {
        return bounds;
      },
    };
  }

  function positionBtnNearSelection(selectionRect, fallbackX, fallbackY) {
    if (!translateBtn || !selectionRect) {
      positionBtn(fallbackX, fallbackY);
      return;
    }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const candidates = [
      {
        left: selectionRect.right + BUTTON_GAP,
        top: selectionRect.top + (selectionRect.height - BUTTON_SIZE) / 2,
      },
      {
        left: selectionRect.right - BUTTON_SIZE,
        top: selectionRect.bottom + BUTTON_GAP,
      },
      {
        left: selectionRect.right - BUTTON_SIZE,
        top: selectionRect.top - BUTTON_SIZE - BUTTON_GAP,
      },
      {
        left: selectionRect.left - BUTTON_SIZE - BUTTON_GAP,
        top: selectionRect.top + (selectionRect.height - BUTTON_SIZE) / 2,
      },
      {
        left: selectionRect.left,
        top: selectionRect.bottom + BUTTON_GAP,
      },
    ];

    const overlapsSelection = (candidate) => {
      const btnRect = {
        left: candidate.left,
        top: candidate.top,
        right: candidate.left + BUTTON_SIZE,
        bottom: candidate.top + BUTTON_SIZE,
      };
      return !(
        btnRect.right <= selectionRect.left ||
        btnRect.left >= selectionRect.right ||
        btnRect.bottom <= selectionRect.top ||
        btnRect.top >= selectionRect.bottom
      );
    };

    const fitsViewport = (candidate) =>
      candidate.left >= 8 &&
      candidate.top >= 8 &&
      candidate.left + BUTTON_SIZE <= viewportWidth - 8 &&
      candidate.top + BUTTON_SIZE <= viewportHeight - 8;

    const chosen =
      candidates.find(
        (candidate) => fitsViewport(candidate) && !overlapsSelection(candidate),
      ) || candidates.find((candidate) => fitsViewport(candidate));

    if (!chosen) {
      positionBtn(fallbackX, fallbackY);
      return;
    }

    translateBtn.style.left = `${chosen.left + window.scrollX}px`;
    translateBtn.style.top = `${chosen.top + window.scrollY}px`;
  }

  function positionPopup(x, y) {
    if (!popup) return;
    let left = x - 190;
    let top = y + 16;
    if (left < 10) left = 10;
    if (left + 380 > window.innerWidth - 10) left = window.innerWidth - 390;
    if (top + 400 > window.innerHeight + window.scrollY - 10) {
      top = y - 420;
    }
    popup.style.left = `${left + window.scrollX}px`;
    popup.style.top = `${top + window.scrollY}px`;
  }

  function showBtn() {
    if (!translateBtn) translateBtn = createTranslateBtn();
    translateBtn.title =
      lastSelectionType === "sentence"
        ? "Translate sentence (Alt+T)"
        : "Translate & save to vocabulary (Alt+T)";
    translateBtn.style.display = "flex";
    positionBtnNearSelection(lastSelectionRect, mouseX, mouseY);
  }

  function hideBtn() {
    if (translateBtn) translateBtn.style.display = "none";
  }

  function hidePopup() {
    if (popup) {
      popup.style.display = "none";
      popup.replaceChildren();
    }
    popupContent = null;
    popupStatus = null;
    popupSaveBtn = null;
    popupCloseBtn = null;
    streamTarget = null;
    latestStreamText = "";
    streamRenderPending = false;
    isLoading = false;
  }

  function showLoading(selectionType) {
    resetPopup(lastSelectedText, selectionType);
    setSaveButtonState(
      selectionType === "sentence" ? "Sentence mode" : "Translating...",
      true,
      selectionType !== "sentence",
    );

    const loading = document.createElement("div");
    loading.className = "dict-loading";

    const spinner = document.createElement("div");
    spinner.className = "dict-spinner";

    const text = document.createElement("div");
    text.className = "dict-loading-text";
    text.textContent = "Translating...";

    loading.appendChild(spinner);
    loading.appendChild(text);
    popupContent.appendChild(loading);
  }

  function showStreamingPopup(originalText, selectionType) {
    resetPopup(originalText, selectionType);
    setSaveButtonState(
      selectionType === "sentence" ? "Sentence mode" : "Translating...",
      true,
      selectionType !== "sentence",
    );

    streamTarget = document.createElement("div");
    streamTarget.className = "dict-translation";
    popupContent.appendChild(streamTarget);

    if (selectionType === "sentence") {
      popupContent.appendChild(createSentenceModeNote());
    }
  }

  async function translateText(text, selectionType, onProgress) {
    const normalizedText = (text || "").trim();
    const cacheKey = `${selectionType}:${normalizedText.toLowerCase()}`;
    const cached = cache.get(cacheKey);

    if (cached && Date.now() - cached.time < CACHE_TTL) {
      if (typeof onProgress === "function") {
        onProgress(cached.result);
      }
      return cached.result;
    }

    if (!apiKey) {
      throw new Error("Please configure your DeepSeek API Key in extension settings");
    }

    const systemPrompt =
      selectionType === "sentence" ? SENTENCE_PROMPT : WORD_PROMPT;
    const response = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: normalizedText },
        ],
        temperature: 0.3,
        thinking: {
          type: "disabled",
        },
        max_tokens: 500,
        frequency_penalty: 0.1,
        stream: true,
      }),
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(
        errData.error?.message || `API request failed (${response.status})`,
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = "";
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data: ")) continue;
        const data = trimmed.slice(6);
        if (!data || data === "[DONE]") continue;

        try {
          const json = JSON.parse(data);
          const content = json.choices?.[0]?.delta?.content || "";
          if (content) {
            fullText += content;
            if (typeof onProgress === "function") {
              onProgress(fullText);
            }
          }
        } catch {
          // Ignore individual chunk parse errors
        }
      }
    }

    if (!fullText) {
      throw new Error("Translation result is empty");
    }

    cache.set(cacheKey, { result: fullText, time: Date.now() });
    return fullText;
  }

  async function doTranslate(text) {
    const word = (text || "").trim();
    if (isLoading || !word) return;

    isLoading = true;
    lastSelectedText = word;
    currentSelectionType = detectSelectionType(word);
    const shouldSave = autoSave && currentSelectionType !== "sentence";

    showLoading(currentSelectionType);
    showStreamingPopup(word, currentSelectionType);

    try {
      const fullText = await translateText(
        word,
        currentSelectionType,
        (partial) => {
          latestStreamText = partial;
          scheduleStreamRender();
        },
      );

      isLoading = false;
      showResult(fullText, word, currentSelectionType);

      if (shouldSave) {
        await saveToVocab(word, fullText);
      }
    } catch (err) {
      isLoading = false;
      showError(err.message || "翻译失败");
    }
  }

  function scheduleStreamRender() {
    if (streamRenderPending || !streamTarget) return;
    streamRenderPending = true;

    requestAnimationFrame(() => {
      streamRenderPending = false;
      if (!streamTarget) return;
      if (currentSelectionType === "sentence") {
        renderSentenceResult(streamTarget, latestStreamText);
      } else {
        const parsed = parseTranslation(latestStreamText);
        renderTranslation(streamTarget, parsed);
      }
    });
  }

  function detectSelectionType(text) {
    const normalized = (text || "").replace(/\s+/g, " ").trim();
    if (!normalized) return "word";
    if (!sentenceModeEnabled) {
      return normalized.split(" ").length <= 1 ? "word" : "phrase";
    }
    if (isSentenceText(normalized)) {
      return "sentence";
    }
    return normalized.split(" ").length <= 1 ? "word" : "phrase";
  }

  function isSentenceText(text) {
    const normalized = text.replace(/["'“”‘’()[\]]/g, "").trim();
    const tokens = normalized.split(/\s+/).filter(Boolean);
    if (/[.!?。！？]$/.test(normalized)) return true;
    if (normalized.includes("\n")) return true;
    if (tokens.length >= 6) return true;
    return normalized.length >= 60 && tokens.length >= 4;
  }

  function parseTranslation(text) {
    const normalizedText = typeof text === "string" ? text : "";
    const wordMatch = normalizedText.match(/单词:\s*(.+)/);
    const phoneticMatch = normalizedText.match(/音标:\s*(.+)/);
    const posMatch = normalizedText.match(/词性:\s*(.+)/);
    const defsMatch = normalizedText.match(/释义:\s*\n?([\s\S]*?)(?=例句:|$)/);
    const exampleMatch = normalizedText.match(/例句:\s*\n?([\s\S]*?)$/);

    const definitions = defsMatch
      ? defsMatch[1]
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.startsWith("-"))
          .map((line) => line.replace(/^-\s*/, ""))
      : [];

    const examples = exampleMatch
      ? exampleMatch[1]
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.startsWith("-"))
          .map((line) => {
            const [source = "", translation = ""] = line
              .replace(/^-\s*/, "")
              .split("|");
            return { source: source.trim(), translation: translation.trim() };
          })
      : [];

    const plainLines = normalizedText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    return {
      word: wordMatch ? wordMatch[1].trim() : "",
      phonetic: phoneticMatch ? phoneticMatch[1].trim() : "",
      pos: posMatch ? posMatch[1].trim() : "",
      definitions,
      examples,
      plainLines,
    };
  }

  function renderTranslation(container, parsed) {
    container.replaceChildren();

    const hasStructured =
      parsed.definitions.length > 0 ||
      parsed.examples.length > 0 ||
      parsed.word ||
      parsed.phonetic ||
      parsed.pos;
    if (!hasStructured) {
      parsed.plainLines.forEach((line) => {
        const div = document.createElement("div");
        div.style.padding = "2px 0";
        div.textContent = line;
        container.appendChild(div);
      });
      return;
    }

    if (parsed.word) {
      const wordEl = document.createElement("strong");
      wordEl.style.fontSize = "18px";
      wordEl.style.color = "#1a1a2e";
      wordEl.textContent = parsed.word;
      container.appendChild(wordEl);
    }

    if (parsed.phonetic) {
      const phoneticEl = document.createElement("div");
      phoneticEl.className = "phonetic";
      phoneticEl.textContent = parsed.phonetic;
      container.appendChild(phoneticEl);
    }

    if (parsed.pos) {
      const posEl = document.createElement("span");
      posEl.className = "pos";
      posEl.textContent = parsed.pos;
      container.appendChild(posEl);
    }

    if (parsed.definitions.length > 0) {
      const defsEl = document.createElement("div");
      defsEl.className = "defs";
      parsed.definitions.forEach((definition) => {
        const item = document.createElement("div");
        item.className = "def-item";
        item.textContent = definition;
        defsEl.appendChild(item);
      });
      container.appendChild(defsEl);
    }

    if (parsed.examples.length > 0) {
      const examplesEl = document.createElement("div");
      examplesEl.className = "examples";
      parsed.examples.forEach((example) => {
        const source = document.createElement("div");
        source.className = "example";
        source.textContent = example.source;
        examplesEl.appendChild(source);

        if (example.translation) {
          const translation = document.createElement("div");
          translation.className = "example-trans";
          translation.textContent = example.translation;
          examplesEl.appendChild(translation);
        }
      });
      container.appendChild(examplesEl);
    }
  }

  function renderSentenceResult(container, text) {
    container.replaceChildren();
    const paragraph = document.createElement("div");
    paragraph.className = "dict-sentence-result";
    paragraph.textContent = String(text || "").trim();
    container.appendChild(paragraph);
  }

  function createSentenceModeNote() {
    const note = document.createElement("div");
    note.className = "dict-mode-note";
    note.textContent = "Sentence mode: translation only, not saved to vocabulary";
    return note;
  }

  function showResult(text, originalText, selectionType) {
    resetPopup(originalText, selectionType);

    const translationEl = document.createElement("div");
    translationEl.className = "dict-translation";
    if (selectionType === "sentence") {
      renderSentenceResult(translationEl, text);
      popupContent.appendChild(translationEl);
      popupContent.appendChild(createSentenceModeNote());
      setSaveButtonState("Not saved", true, false);
      return;
    }

    renderTranslation(translationEl, parseTranslation(text));
    popupContent.appendChild(translationEl);

    if (autoSave) {
      setSaveButtonState("Auto-saved ✓", true, true);
    } else {
      setSaveButtonState("Save to vocabulary", false, false);
      popupSaveBtn.addEventListener(
        "click",
        () => {
          saveToVocab(originalText, text);
        },
        { once: true },
      );
    }
  }

  function showError(message) {
    resetPopup(lastSelectedText, currentSelectionType);
    setSaveButtonState("关闭", true, false);
    popupSaveBtn.style.display = "none";

    const errorEl = document.createElement("div");
    errorEl.style.color = "#e74c3c";
    errorEl.style.padding = "10px 0";
    errorEl.style.fontSize = "14px";
    errorEl.style.whiteSpace = "pre-line";
    errorEl.textContent = `❌ ${message}`;
    popupContent.appendChild(errorEl);
  }

  async function saveToVocab(word, translation) {
    try {
      const data = await sendMessage("save-vocab", {
        word,
        translation,
        url: window.location.href,
        title: document.title,
      });

      setSaveButtonState(`Saved ✓ (${data.count} words)`, true, true);
      showStatus("");
    } catch (err) {
      showStatus(`Save failed: ${err.message}`);
      if (popupSaveBtn && !autoSave) {
        setSaveButtonState("Retry save", false, false);
        popupSaveBtn.addEventListener(
          "click",
          () => {
            saveToVocab(word, translation);
          },
          { once: true },
        );
      }
    }
  }

  function sendMessage(type, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        if (!response?.success) {
          reject(new Error(response?.error || "Request failed"));
          return;
        }

        resolve(response.data);
      });
    });
  }

  function setSaveButtonState(label, disabled, saved) {
    if (!popupSaveBtn) return;
    popupSaveBtn.textContent = label;
    popupSaveBtn.disabled = disabled;
    popupSaveBtn.className = `dict-btn dict-btn-save${saved ? " saved" : ""}${disabled && !saved ? " muted" : ""}`;
    popupSaveBtn.style.opacity = disabled && !saved ? "0.5" : "";
  }

  function showStatus(message) {
    if (!popupStatus) return;

    if (!message) {
      popupStatus.style.display = "none";
      popupStatus.textContent = "";
      popupStatus.className = "dict-status";
      return;
    }

    popupStatus.style.display = "block";
    popupStatus.className = "dict-status error";
    popupStatus.textContent = `⚠️ ${message}`;
  }

  function startDragging(e) {
    if (e.target === popupCloseBtn || !popup) return;
    isDragging = true;
    const rect = popup.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    popup.classList.add("dict-dragging");
    document.addEventListener("mousemove", handleDragging);
    document.addEventListener("mouseup", stopDragging, { once: true });
    e.preventDefault();
  }

  function handleDragging(e) {
    if (!isDragging || !popup) return;
    popup.style.left = `${e.clientX - dragOffsetX + window.scrollX}px`;
    popup.style.top = `${e.clientY - dragOffsetY + window.scrollY}px`;
  }

  function stopDragging() {
    isDragging = false;
    document.removeEventListener("mousemove", handleDragging);
    if (popup) popup.classList.remove("dict-dragging");
  }

  function bindGlobalEvents() {
    document.addEventListener("mouseup", handleSelectionMouseUp);
    document.addEventListener("click", handleTranslateBtnClick);
    document.addEventListener("mousedown", handleDocumentMouseDown);
    document.addEventListener("keydown", handleKeydown);
    window.addEventListener("message", handlePageBridgeMessage);
  }

  async function handlePageBridgeMessage(event) {
    const data = event.data;
    if (event.source !== window) return;
    if (
      !data ||
      data.source !== "vocabsnap-vocab-page" ||
      data.type !== "translate-request"
    )
      return;

    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (!text) {
      window.postMessage(
        {
          source: "vocabsnap-content-script",
          requestId: data.requestId,
          success: false,
          error: "Please enter text to translate",
        },
        "*",
      );
      return;
    }

    try {
      const selectionType = detectSelectionType(text);
      const translation = await translateText(text, selectionType);
      window.postMessage(
        {
          source: "vocabsnap-content-script",
          requestId: data.requestId,
          success: true,
          data: {
            selectionType,
            translation,
          },
        },
        "*",
      );
    } catch (err) {
      window.postMessage(
        {
          source: "vocabsnap-content-script",
          requestId: data.requestId,
          success: false,
          error: err.message || "Translation failed",
        },
        "*",
      );
    }
  }

  function handleSelectionMouseUp(e) {
    mouseX = e.clientX;
    mouseY = e.clientY;

    if (popup?.contains(e.target) || translateBtn?.contains(e.target)) return;

    const immediateText = getSelectedText();
    const immediateRect = getSelectionRect();

    setTimeout(() => {
      const text = getSelectedText() || immediateText;
      const rect = getSelectionRect() || immediateRect;

      if (!shouldShowTranslateBtn(text)) {
        lastSelectionRect = null;
        hideBtn();
        return;
      }
      lastSelectionType = detectSelectionType(text);
      lastSelectionRect = rect;
      lastSelectedText = text;
      showBtn();
    }, 10);
  }

  function handleTranslateBtnClick(e) {
    if (!e.target.closest(".dict-translate-btn")) return;
    e.preventDefault();
    e.stopPropagation();

    if (lastSelectedText) {
      hideBtn();
      doTranslate(lastSelectedText);
    }
  }

  function handleDocumentMouseDown(e) {
    if (
      popup?.style.display === "block" &&
      !popup.contains(e.target) &&
      !translateBtn?.contains(e.target)
    ) {
      hidePopup();
    }
  }

  function handleKeydown(e) {
    if (e.key === "Escape") {
      hidePopup();
      hideBtn();
      return;
    }

    if (e.altKey && e.key.toLowerCase() === "t") {
      const text = getSelectedText();
      if (!text) return;
      e.preventDefault();
      lastSelectionRect = getSelectionRect();
      lastSelectionType = detectSelectionType(text);
      lastSelectedText = text;
      doTranslate(text);
    }
  }

  function getSelectedText() {
    return window.getSelection()?.toString().replace(/\s+/g, " ").trim() || "";
  }

  function shouldShowTranslateBtn(text) {
    return Boolean(text) && text.length < 800 && /[a-zA-Z]/.test(text);
  }
})();
