/**
 * AutoCaptionID — Main Controller (Fase 5)
 * UI → ExtendScript → AI Service → Indo Processor → Preview/Edit → SRT → Timeline
 *
 * Fase 5 additions:
 *   - API key format validation (gsk_ for Groq, AIza for Gemini)
 *   - Network connectivity pre-check before transcription
 *   - Premiere version compatibility check on load
 *   - Audio size guard with bitrate suggestion
 *   - Progress elapsed time counter
 *   - Keyboard shortcut: Ctrl+Enter to insert
 */

/* global CSInterface, GroqService, GeminiService, AssistantService, IndoProcessor, SrtBuilder */

(function () {
    "use strict";

    const csInterface = new CSInterface();

    // ========== DOM ==========
    const DOM = {
        engineSelect:       document.getElementById("engineSelect"),
        groqKeyField:       document.getElementById("groqKeyField"),
        geminiKeyField:     document.getElementById("geminiKeyField"),
        groqApiKey:         document.getElementById("groqApiKey"),
        geminiApiKey:       document.getElementById("geminiApiKey"),
        customPrompt:       document.getElementById("customPrompt"),
        maxWords:           document.getElementById("maxWords"),
        maxChars:           document.getElementById("maxChars"),
        stylePreset:        document.getElementById("stylePreset"),
        removeFiller:       document.getElementById("removeFiller"),
        exportScope:        document.getElementById("exportScope"),
        btnGenerate:        document.getElementById("btnGenerate"),
        btnTestExport:      document.getElementById("btnTestExport"),
        btnRefreshSeq:      document.getElementById("btnRefreshSeq"),
        statusBar:          document.getElementById("statusBar"),
        statusText:         document.getElementById("statusText"),
        seqInfoContent:     document.getElementById("seqInfoContent"),
        exportResultSection:document.getElementById("exportResultSection"),
        exportResultContent:document.getElementById("exportResultContent"),
        previewSection:     document.getElementById("previewSection"),
        previewList:        document.getElementById("previewList"),
        previewStats:       document.getElementById("previewStats"),
        btnInsert:          document.getElementById("btnInsert"),
        btnExportSrt:       document.getElementById("btnExportSrt"),
        btnDiscard:         document.getElementById("btnDiscard"),
        btnMergeSelected:   document.getElementById("btnMergeSelected"),
        btnSplitSelected:   document.getElementById("btnSplitSelected"),
        btnDeleteSelected:  document.getElementById("btnDeleteSelected"),
        btnSelectAll:       document.getElementById("btnSelectAll"),
        progressTrack:      document.getElementById("progressTrack"),
        progressFill:       document.getElementById("progressFill"),
    };

    // ========== State ==========
    let currentSegments = [];   // Array of { index, start, end, text }
    let selectedIndices = new Set(); // Indices of selected preview items
    let originalTexts   = {};   // Track edits: index → original text

    // ========== Utilities ==========

    function setStatus(message, type) {
        DOM.statusBar.className = "status-bar" + (type !== "idle" ? " " + type : "");
        DOM.statusText.textContent = message;
    }

    function lockUI(locked) {
        DOM.btnGenerate.disabled    = locked;
        DOM.btnTestExport.disabled  = locked;
        DOM.btnRefreshSeq.disabled  = locked;
        DOM.engineSelect.disabled   = locked;
    }

    function getSettings() {
        return {
            engine:       DOM.engineSelect.value,
            groqKey:      DOM.groqApiKey.value.trim(),
            geminiKey:    DOM.geminiApiKey.value.trim(),
            customPrompt: DOM.customPrompt.value.trim(),
            maxWords:     parseInt(DOM.maxWords.value, 10),
            maxChars:     parseInt(DOM.maxChars.value, 10),
            style:        DOM.stylePreset.value,
            removeFiller: DOM.removeFiller.checked,
            exportScope:  DOM.exportScope.value,
        };
    }

    function saveKeysToStorage() {
        try {
            localStorage.setItem("autocaption_groq_key", DOM.groqApiKey.value);
            localStorage.setItem("autocaption_gemini_key", DOM.geminiApiKey.value);
        } catch (_) {}
    }

    function loadKeysFromStorage() {
        try {
            const gk = localStorage.getItem("autocaption_groq_key");
            const mk = localStorage.getItem("autocaption_gemini_key");
            if (gk) DOM.groqApiKey.value = gk;
            if (mk) DOM.geminiApiKey.value = mk;
        } catch (_) {}
    }

    function formatTimecode(seconds) {
        const min = Math.floor(seconds / 60);
        const sec = Math.floor(seconds % 60);
        return String(min).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
    }

    function reindexSegments() {
        currentSegments.forEach((seg, i) => { seg.index = i + 1; });
    }

    // ========== Validation Helpers (Fase 5) ==========

    /**
     * Validate API key format before sending requests.
     * Groq keys start with "gsk_", Gemini keys start with "AIza".
     */
    function validateApiKey(engine, key) {
        if (!key || key.trim().length === 0) {
            return { valid: false, error: "API Key tidak boleh kosong." };
        }
        const trimmed = key.trim();
        if (engine === "groq") {
            if (!trimmed.startsWith("gsk_")) {
                return { valid: false, error: "Groq API Key harus diawali dengan \"gsk_\". Periksa kembali key Anda." };
            }
            if (trimmed.length < 20) {
                return { valid: false, error: "Groq API Key terlalu pendek. Pastikan Anda menyalin key yang lengkap." };
            }
        } else if (engine === "gemini") {
            if (!trimmed.startsWith("AIza") && !trimmed.startsWith("AQ.")) {
                return { valid: false, error: "Gemini API Key harus diawali dengan \"AIza\" atau \"AQ.\". Periksa kembali key Anda." };
            }
            if (trimmed.length < 30) {
                return { valid: false, error: "Gemini API Key terlalu pendek. Pastikan Anda menyalin key yang lengkap." };
            }
        }
        return { valid: true };
    }

    /**
     * Quick network connectivity check by pinging the target API.
     * Returns { ok: boolean, error?: string }
     */
    async function checkNetwork(engine) {
        const url = engine === "groq"
            ? "https://api.groq.com/"
            : "https://generativelanguage.googleapis.com/";
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            await fetch(url, { method: "HEAD", mode: "no-cors", signal: controller.signal });
            clearTimeout(timer);
            return { ok: true };
        } catch (err) {
            return {
                ok: false,
                error: `Tidak bisa terhubung ke ${engine === "groq" ? "Groq" : "Gemini"} API. ` +
                       "Periksa koneksi internet Anda."
            };
        }
    }

    /** Elapsed time counter for progress display */
    let _elapsedTimer = null;
    let _elapsedStart = 0;

    function startElapsedTimer() {
        _elapsedStart = Date.now();
        _elapsedTimer = setInterval(() => {
            const elapsed = Math.floor((Date.now() - _elapsedStart) / 1000);
            const statusEl = DOM.statusText;
            const baseText = statusEl.textContent.replace(/\s*\(\d+s\)$/, "");
            statusEl.textContent = `${baseText} (${elapsed}s)`;
        }, 1000);
    }

    function stopElapsedTimer() {
        if (_elapsedTimer) {
            clearInterval(_elapsedTimer);
            _elapsedTimer = null;
        }
    }

    /** Progress bar: set percentage or indeterminate */
    function setProgress(percent) {
        if (percent === "indeterminate") {
            DOM.progressFill.className = "progress-fill indeterminate";
            DOM.progressFill.style.width = "";
        } else if (percent === "hide") {
            DOM.progressFill.className = "progress-fill";
            DOM.progressFill.style.width = "0%";
        } else {
            DOM.progressFill.className = "progress-fill";
            DOM.progressFill.style.width = Math.min(100, Math.max(0, percent)) + "%";
        }
    }

    // ========== ExtendScript Bridge ==========

    function evalScript(script) {
        return new Promise((resolve, reject) => {
            csInterface.evalScript(script, (result) => {
                if (result === "EvalScript error.") {
                    reject(new Error("ExtendScript eval error"));
                } else {
                    resolve(result);
                }
            });
        });
    }

    // ========== Sequence Info ==========

    async function refreshSequenceInfo() {
        try {
            const raw = await evalScript("getSequenceInfo()");
            let info;
            try { info = JSON.parse(raw); } catch (_) {
                DOM.seqInfoContent.innerHTML =
                    '<span class="text-muted" style="font-size:11px;">⚠️ Gagal membaca info.</span>';
                return;
            }
            if (!info.success) {
                DOM.seqInfoContent.innerHTML =
                    '<span class="text-muted" style="font-size:11px;">❌ ' + info.error + '</span>';
                return;
            }
            DOM.seqInfoContent.innerHTML = `
                <div class="seq-info-grid">
                    <span class="seq-label">Nama:</span>
                    <span class="seq-value highlight">${info.name}</span>
                    <span class="seq-label">Durasi:</span>
                    <span class="seq-value">${info.durationFormatted} (${info.duration.toFixed(1)}s)</span>
                    <span class="seq-label">Tracks:</span>
                    <span class="seq-value">${info.videoTrackCount}V / ${info.audioTrackCount}A</span>
                    <span class="seq-label">In/Out:</span>
                    <span class="seq-value ${info.hasInOut ? 'highlight' : ''}">${
                        info.hasInOut
                            ? "✅ " + formatTimecode(info.inPoint) + " → " + formatTimecode(info.outPoint)
                            : "— belum diset"
                    }</span>
                </div>`;
        } catch (err) {
            console.error("[AutoCaptionID]", err);
            DOM.seqInfoContent.innerHTML =
                '<span class="text-muted" style="font-size:11px;">⚠️ CEP belum terhubung.</span>';
        }
    }

    // ========== Test Export ==========

    async function testExportAudio() {
        const settings = getSettings();
        lockUI(true);
        DOM.exportResultSection.classList.add("hidden");
        try {
            setStatus("🔧 Testing export audio…", "working");
            const useInOut = settings.exportScope === "inout" ? "true" : "false";
            const raw = await evalScript(`exportSequenceAudio(${useInOut})`);
            const result = JSON.parse(raw);
            if (!result.success) throw new Error(result.error);

            let warningHtml = result.warning
                ? `<span class="seq-label"></span><span class="seq-value warning">⚠️ ${result.warning}</span>`
                : "";
            DOM.exportResultContent.innerHTML = `
                <div class="export-result-grid">
                    <span class="seq-label">Status:</span><span class="seq-value success">✅ Berhasil</span>
                    <span class="seq-label">File:</span><span class="seq-value">${result.fileSizeMB} MB</span>
                    <span class="seq-label">Durasi:</span><span class="seq-value">${result.durationDisplay}</span>
                    <span class="seq-label">Offset:</span><span class="seq-value">${result.startOffset.toFixed(2)}s</span>
                    ${warningHtml}
                </div>
                <div class="file-path-display">📁 ${result.audioPath}</div>`;
            DOM.exportResultSection.classList.remove("hidden");
            setStatus("✅ Test export selesai!", "success");
        } catch (err) {
            setStatus("❌ " + err.message, "error");
            DOM.exportResultContent.innerHTML = `<div style="font-size:11px;color:var(--danger);">❌ ${err.message}</div>`;
            DOM.exportResultSection.classList.remove("hidden");
        } finally {
            lockUI(false);
        }
    }

    // ========== Core Pipeline ==========

    async function runPipeline() {
        const settings = getSettings();

        // ── Fase 5: API key format validation ──
        if (settings.engine === "groq") {
            const v = validateApiKey("groq", settings.groqKey);
            if (!v.valid) { setStatus("❌ " + v.error, "error"); return; }
        }
        if (settings.engine === "gemini") {
            const v = validateApiKey("gemini", settings.geminiKey);
            if (!v.valid) { setStatus("❌ " + v.error, "error"); return; }
        }

        saveKeysToStorage();
        lockUI(true);
        hidePreview();
        DOM.exportResultSection.classList.add("hidden");

        try {
            // ── Fase 5: Network pre-check ──
            setStatus("0/3 🌐 Mengecek koneksi…", "working");
            setProgress(5);
            const net = await checkNetwork(settings.engine);
            if (!net.ok) throw new Error(net.error);

            // ── STEP 1: Export Audio ──
            setStatus("1/3 ⏳ Mengekspor audio…", "working");
            setProgress(15);
            startElapsedTimer();
            const useInOut = settings.exportScope === "inout" ? "true" : "false";
            const exportRaw = await evalScript(`exportSequenceAudio(${useInOut})`);
            const exportResult = JSON.parse(exportRaw);
            if (!exportResult.success) throw new Error(exportResult.error);

            const audioPath   = exportResult.audioPath;
            const startOffset = exportResult.startOffset || 0;
            const fileSizeMB  = exportResult.fileSizeMB || 0;

            if (settings.engine === "groq" && fileSizeMB > 25) {
                throw new Error(
                    `Audio ${fileSizeMB} MB > 25 MB limit Groq. ` +
                    "Gunakan In-to-Out untuk membagi per bagian, " +
                    "atau turunkan bitrate preset ke 32 kbps Mono."
                );
            }
            if (settings.engine === "gemini" && fileSizeMB > 20) {
                throw new Error(
                    `Audio ${fileSizeMB} MB > 20 MB limit Gemini. ` +
                    "Gunakan In-to-Out untuk membagi per bagian."
                );
            }

            // ── STEP 2: Transkripsi ──
            stopElapsedTimer();
            setStatus("2/3 🤖 Mentranskripsi…", "working");
            setProgress("indeterminate");
            startElapsedTimer();
            let wordTimestamps;
            if (settings.engine === "groq") {
                wordTimestamps = await GroqService.transcribe(audioPath, settings.groqKey, settings.customPrompt);
            } else {
                wordTimestamps = await GeminiService.transcribe(audioPath, settings.geminiKey, settings.customPrompt);
            }
            if (!wordTimestamps || wordTimestamps.length === 0) {
                throw new Error("Transkripsi menghasilkan 0 kata. Pastikan audio mengandung suara manusia.");
            }

            // ── STEP 3: Post-Processing ──
            stopElapsedTimer();
            setStatus("3/3 ✍️ Memproses…", "working");
            setProgress(85);
            const segments = IndoProcessor.process(wordTimestamps, {
                maxWords: settings.maxWords, maxChars: settings.maxChars,
                style: settings.style, removeFiller: settings.removeFiller,
            });

            currentSegments = segments.map((seg, i) => ({
                index: i + 1,
                start: seg.start + startOffset,
                end:   seg.end + startOffset,
                text:  seg.text,
            }));

            // Store originals for edit tracking
            originalTexts = {};
            currentSegments.forEach(seg => { originalTexts[seg.index] = seg.text; });

            showPreview();
            setProgress(100);
            setStatus(`✅ ${currentSegments.length} blok subtitle siap. Edit lalu Insert.`, "success");

        } catch (err) {
            console.error("[AutoCaptionID]", err);
            // Fase 5: Friendly error messages for common failures
            let msg = err.message || String(err);
            if (msg.includes("401") || msg.includes("Unauthorized")) {
                msg = "API Key salah atau kadaluarsa. Periksa kembali key Anda.";
            } else if (msg.includes("429") || msg.includes("rate limit")) {
                msg = "Rate limit tercapai. Tunggu beberapa menit lalu coba lagi.";
            } else if (msg.includes("timeout") || msg.includes("Timeout")) {
                msg = "Request timeout. Periksa koneksi internet Anda atau coba lagi.";
            } else if (msg.includes("NetworkError") || msg.includes("Failed to fetch")) {
                msg = "Koneksi gagal. Periksa koneksi internet Anda.";
            }
            setStatus("❌ " + msg, "error");
        } finally {
            stopElapsedTimer();
            setProgress("hide");
            lockUI(false);
        }
    }

    // ===================================================================
    //  PREVIEW UI (Fase 4 — Enhanced)
    // ===================================================================

    function showPreview() {
        selectedIndices.clear();
        renderPreviewList();
        updatePreviewStats();
        updateToolbarState();
        DOM.previewSection.style.display = "";
    }

    function hidePreview() {
        DOM.previewSection.style.display = "none";
        DOM.previewList.innerHTML = "";
        currentSegments = [];
        selectedIndices.clear();
        originalTexts = {};
    }

    function renderPreviewList() {
        DOM.previewList.innerHTML = "";

        currentSegments.forEach((seg, i) => {
            const item = document.createElement("div");
            item.className = "preview-item" + (selectedIndices.has(i) ? " selected" : "");
            item.dataset.idx = i;

            // Index badge (click to select)
            const indexEl = document.createElement("span");
            indexEl.className = "preview-index";
            indexEl.textContent = seg.index;
            indexEl.title = "Klik untuk memilih";
            indexEl.addEventListener("click", (e) => {
                e.stopPropagation();
                toggleSelect(i);
            });

            // Timecode
            const timeEl = document.createElement("span");
            timeEl.className = "preview-time";
            timeEl.textContent = SrtBuilder.formatTime(seg.start) + " → " +
                                 SrtBuilder.formatTime(seg.end);
            timeEl.title = "Klik untuk seek di timeline";
            timeEl.addEventListener("click", (e) => {
                e.stopPropagation();
                seekToTime(seg.start);
            });

            // Editable text
            const textEl = document.createElement("span");
            textEl.className = "preview-text";
            if (originalTexts[seg.index] && seg.text !== originalTexts[seg.index]) {
                textEl.classList.add("edited");
            }
            textEl.contentEditable = "true";
            textEl.spellcheck = false;
            textEl.textContent = seg.text;
            textEl.addEventListener("input", () => {
                currentSegments[i].text = textEl.textContent;
                // Mark as edited
                if (originalTexts[seg.index] && textEl.textContent !== originalTexts[seg.index]) {
                    textEl.classList.add("edited");
                } else {
                    textEl.classList.remove("edited");
                }
                updatePreviewStats();
            });
            textEl.addEventListener("keydown", (e) => {
                // Enter = confirm & move to next, Shift+Enter = newline in SRT
                if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    // Focus next text
                    const nextItem = item.nextElementSibling;
                    if (nextItem) {
                        const nextText = nextItem.querySelector(".preview-text");
                        if (nextText) nextText.focus();
                    }
                }
            });

            // Delete button (per row)
            const delBtn = document.createElement("button");
            delBtn.className = "preview-delete-btn";
            delBtn.textContent = "✕";
            delBtn.title = "Hapus blok ini";
            delBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                deleteSegment(i);
            });

            item.appendChild(indexEl);
            item.appendChild(timeEl);
            item.appendChild(textEl);
            item.appendChild(delBtn);
            DOM.previewList.appendChild(item);
        });
    }

    function updatePreviewStats() {
        if (currentSegments.length === 0) {
            DOM.previewStats.textContent = "";
            return;
        }
        const count = currentSegments.length;
        const totalDuration = currentSegments.reduce((sum, s) => sum + (s.end - s.start), 0);
        const totalChars = currentSegments.reduce((sum, s) => sum + s.text.length, 0);
        const edited = currentSegments.filter(
            (s) => originalTexts[s.index] && s.text !== originalTexts[s.index]
        ).length;

        let statsText = `${count} blok • ${formatTimecode(totalDuration)} • ${totalChars} kar`;
        if (edited > 0) statsText += ` • ${edited} diedit`;
        if (selectedIndices.size > 0) statsText += ` • ${selectedIndices.size} dipilih`;

        DOM.previewStats.textContent = statsText;
    }

    // ── Selection ──

    function toggleSelect(index) {
        if (selectedIndices.has(index)) {
            selectedIndices.delete(index);
        } else {
            selectedIndices.add(index);
        }
        // Update visual
        const items = DOM.previewList.querySelectorAll(".preview-item");
        items.forEach((el, i) => {
            el.classList.toggle("selected", selectedIndices.has(i));
        });
        updateToolbarState();
        updatePreviewStats();
    }

    function selectAll() {
        if (selectedIndices.size === currentSegments.length) {
            // Deselect all
            selectedIndices.clear();
        } else {
            currentSegments.forEach((_, i) => selectedIndices.add(i));
        }
        const items = DOM.previewList.querySelectorAll(".preview-item");
        items.forEach((el, i) => {
            el.classList.toggle("selected", selectedIndices.has(i));
        });
        updateToolbarState();
        updatePreviewStats();
    }

    function updateToolbarState() {
        const count = selectedIndices.size;
        DOM.btnDeleteSelected.disabled = count === 0;
        DOM.btnSplitSelected.disabled  = count !== 1;

        // Merge: need exactly 2 adjacent segments
        let canMerge = false;
        if (count === 2) {
            const sorted = Array.from(selectedIndices).sort((a, b) => a - b);
            canMerge = (sorted[1] - sorted[0] === 1);
        }
        DOM.btnMergeSelected.disabled = !canMerge;
    }

    // ── Segment Operations ──

    function deleteSegment(index) {
        currentSegments.splice(index, 1);
        selectedIndices.delete(index);
        // Adjust selected indices
        const newSelected = new Set();
        selectedIndices.forEach(i => {
            if (i > index) newSelected.add(i - 1);
            else if (i < index) newSelected.add(i);
        });
        selectedIndices = newSelected;
        reindexSegments();
        renderPreviewList();
        updatePreviewStats();
        updateToolbarState();
    }

    function deleteSelected() {
        if (selectedIndices.size === 0) return;
        // Delete from highest index first to avoid shift issues
        const sorted = Array.from(selectedIndices).sort((a, b) => b - a);
        sorted.forEach(i => currentSegments.splice(i, 1));
        selectedIndices.clear();
        reindexSegments();
        renderPreviewList();
        updatePreviewStats();
        updateToolbarState();
    }

    function mergeSelected() {
        if (selectedIndices.size !== 2) return;
        const sorted = Array.from(selectedIndices).sort((a, b) => a - b);
        if (sorted[1] - sorted[0] !== 1) return;

        const first  = currentSegments[sorted[0]];
        const second = currentSegments[sorted[1]];

        first.text = first.text + " " + second.text;
        first.end  = second.end;

        currentSegments.splice(sorted[1], 1);
        selectedIndices.clear();
        reindexSegments();
        renderPreviewList();
        updatePreviewStats();
        updateToolbarState();
        setStatus(`🔗 Blok ${sorted[0] + 1} & ${sorted[1] + 1} digabung.`, "success");
    }

    function splitSelected() {
        if (selectedIndices.size !== 1) return;
        const idx = Array.from(selectedIndices)[0];
        const seg = currentSegments[idx];

        const words = seg.text.split(/\s+/);
        if (words.length < 2) {
            setStatus("⚠️ Blok hanya 1 kata, tidak bisa dipecah.", "error");
            return;
        }

        const mid = Math.ceil(words.length / 2);
        const firstHalf  = words.slice(0, mid).join(" ");
        const secondHalf = words.slice(mid).join(" ");

        // Split timestamp proportionally
        const totalDur = seg.end - seg.start;
        const ratio    = mid / words.length;
        const splitTime = seg.start + totalDur * ratio;

        const newSeg1 = { index: 0, start: seg.start, end: splitTime,  text: firstHalf };
        const newSeg2 = { index: 0, start: splitTime,  end: seg.end,   text: secondHalf };

        currentSegments.splice(idx, 1, newSeg1, newSeg2);
        selectedIndices.clear();
        reindexSegments();
        renderPreviewList();
        updatePreviewStats();
        updateToolbarState();
        setStatus(`✂️ Blok dipecah jadi 2.`, "success");
    }

    // ── Seek to Timecode in Premiere ──

    async function seekToTime(seconds) {
        try {
            // Konversi detik ke ticks untuk Premiere
            await evalScript(`
                (function() {
                    var seq = app.project.activeSequence;
                    if (seq) {
                        var ticks = ${Math.round(seconds * 254016000000)};
                        seq.setPlayerPosition(String(ticks));
                    }
                })()
            `);
        } catch (_) {
            // Gagal seek bukan error kritis
            console.warn("[AutoCaptionID] Seek gagal, tidak masalah.");
        }
    }

    // ===================================================================
    //  INSERT TO TIMELINE (Fase 4 — Enhanced)
    // ===================================================================

    async function insertToTimeline() {
        if (currentSegments.length === 0) return;

        // Filter out empty segments
        const validSegments = currentSegments.filter(s => s.text && s.text.trim().length > 0);
        if (validSegments.length === 0) {
            setStatus("⚠️ Semua blok kosong. Tidak ada yang bisa diinsert.", "error");
            return;
        }

        lockUI(true);
        DOM.btnInsert.disabled = true;
        setStatus("⏳ Menulis .srt dan memasukkan ke timeline…", "working");

        try {
            // Reindex valid segments
            validSegments.forEach((seg, i) => { seg.index = i + 1; });

            const srtContent = SrtBuilder.build(validSegments);

            // Validasi SRT sebelum inject
            const validation = SrtBuilder.validate(srtContent);
            if (!validation.valid) {
                console.error("[AutoCaptionID] SRT validation errors:", validation.errors);
                throw new Error(
                    "SRT tidak valid: " + validation.errors[0] +
                    (validation.errors.length > 1 ? ` (+${validation.errors.length - 1} error lain)` : "")
                );
            }

            // Tulis SRT dengan nama timestamped agar tidak bentrok
            const fs   = require("fs");
            const path = require("path");
            const os   = require("os");

            const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
            const srtFileName = `autocaption_${timestamp}.srt`;
            const srtPath = path.join(os.tmpdir(), srtFileName);
            fs.writeFileSync(srtPath, srtContent, "utf-8");

            console.log("[AutoCaptionID] SRT written:", srtPath,
                        `(${validSegments.length} subtitles, ${srtContent.length} bytes)`);

            // Inject ke Premiere
            const escapedPath = srtPath.replace(/\\/g, "/");
            const injectRaw = await evalScript(`injectCaptionTrack("${escapedPath}")`);
            const injectResult = JSON.parse(injectRaw);

            if (!injectResult.success) {
                throw new Error(injectResult.error || "Inject caption gagal.");
            }

            // Cleanup semua temp files
            cleanupTempFiles(srtPath);

            hidePreview();
            setStatus(
                `🎉 ${validSegments.length} caption berhasil dipasang di timeline!`,
                "success"
            );

        } catch (err) {
            console.error("[AutoCaptionID] Insert error:", err);
            setStatus("❌ " + err.message, "error");
        } finally {
            lockUI(false);
            DOM.btnInsert.disabled = false;
        }
    }

    // ========== Export SRT Only ==========

    function exportSrtFile() {
        if (currentSegments.length === 0) return;

        const validSegments = currentSegments.filter(s => s.text && s.text.trim().length > 0);
        if (validSegments.length === 0) {
            setStatus("⚠️ Semua blok kosong.", "error");
            return;
        }

        validSegments.forEach((seg, i) => { seg.index = i + 1; });
        const srtContent = SrtBuilder.build(validSegments);

        try {
            const fs   = require("fs");
            const path = require("path");
            const os   = require("os");

            const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
            const srtPath = path.join(os.homedir(), "Desktop", `AutoCaption_${timestamp}.srt`);
            fs.writeFileSync(srtPath, srtContent, "utf-8");

            setStatus(`💾 SRT disimpan ke Desktop: ${path.basename(srtPath)}`, "success");
            console.log("[AutoCaptionID] SRT exported:", srtPath);
        } catch (err) {
            // Fallback ke temp folder
            try {
                const fs   = require("fs");
                const path = require("path");
                const os   = require("os");
                const srtPath = path.join(os.tmpdir(), "autocaption_export.srt");
                fs.writeFileSync(srtPath, srtContent, "utf-8");
                setStatus(`💾 SRT disimpan: ${srtPath}`, "success");
            } catch (e2) {
                setStatus("❌ Gagal menyimpan SRT: " + e2.message, "error");
            }
        }
    }

    // ========== Cleanup ==========

    function cleanupTempFiles(extraFile) {
        try {
            const fs   = require("fs");
            const path = require("path");
            const os   = require("os");
            const tmpDir = os.tmpdir();

            const filesToClean = [
                path.join(tmpDir, "autocaption_temp.mp3"),
                path.join(tmpDir, "autocaption_temp.wav"),
                path.join(tmpDir, "autocaption_output.srt"),
            ];

            if (extraFile) filesToClean.push(extraFile);

            filesToClean.forEach((f) => {
                try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
            });

            // Also clean old timestamped SRT files (> 1 hour old)
            try {
                const files = fs.readdirSync(tmpDir);
                const oneHourAgo = Date.now() - 3600000;
                files.forEach((name) => {
                    if (name.startsWith("autocaption_") && name.endsWith(".srt")) {
                        const fullPath = path.join(tmpDir, name);
                        try {
                            const stat = fs.statSync(fullPath);
                            if (stat.mtimeMs < oneHourAgo) {
                                fs.unlinkSync(fullPath);
                            }
                        } catch (_) {}
                    }
                });
            } catch (_) {}
        } catch (_) {}
    }

    // ========== Event Listeners ==========

    DOM.engineSelect.addEventListener("change", () => {
        const isGroq = DOM.engineSelect.value === "groq";
        DOM.groqKeyField.classList.toggle("hidden", !isGroq);
        DOM.geminiKeyField.classList.toggle("hidden", isGroq);
    });

    DOM.btnGenerate.addEventListener("click", runPipeline);
    DOM.btnTestExport.addEventListener("click", testExportAudio);
    DOM.btnRefreshSeq.addEventListener("click", refreshSequenceInfo);

    const btnOpenBrowser = document.getElementById("btnOpenBrowser");
    const btnOpenAI      = document.getElementById("btnOpenAI");
    const browserTab     = document.getElementById("browserTab");
    const aiTab          = document.getElementById("aiTab");
    const captionTab     = document.getElementById("captionTab");
    const brFrame        = document.getElementById("brFrame");
    const brUrlInput     = document.getElementById("brUrlInput");
    const navForm        = document.getElementById("navForm");
    let brLoadedOnce     = false;
    let activeTab        = "caption";
    const brHistory      = ["https://www.wikipedia.org"];
    let brHistIdx        = 0;

    function switchTab(target) {
        activeTab = (activeTab === target) ? "caption" : target;
        captionTab.classList.toggle("hidden", activeTab !== "caption");
        browserTab.classList.toggle("hidden", activeTab !== "browser");
        if (aiTab) aiTab.classList.toggle("hidden", activeTab !== "ai");

        if (btnOpenBrowser) {
            btnOpenBrowser.textContent = activeTab === "browser" ? "🎬 Caption" : "🌐 Browser";
        }
        if (btnOpenAI) {
            btnOpenAI.textContent = activeTab === "ai" ? "🎬 Caption" : "🤖 AI";
        }
        if (activeTab === "browser" && !brLoadedOnce) {
            brLoadedOnce = true;
            brFrame.src = brUrlInput.value;
        }
    }

    function normalizeBrowserUrl(raw) {
        const text = (raw || "").trim();
        if (!text) return "https://www.wikipedia.org";
        if (/^https?:\/\//i.test(text)) return text;
        if (/^[^\s]+\.[^\s]{2,}$/.test(text)) return "https://" + text;
        return "https://www.google.com/search?q=" + encodeURIComponent(text);
    }

    function navigateBrowser(raw) {
        const target = normalizeBrowserUrl(raw);
        brUrlInput.value = target;
        if (brHistory[brHistIdx] !== target) {
            brHistory.splice(brHistIdx + 1);
            brHistory.push(target);
            brHistIdx = brHistory.length - 1;
        }
        brFrame.src = target;
    }

    if (btnOpenBrowser && browserTab && captionTab) {
        btnOpenBrowser.addEventListener("click", () => switchTab("browser"));
    }
    if (btnOpenAI && aiTab && captionTab) {
        btnOpenAI.addEventListener("click", () => switchTab("ai"));
    }

    // ========== AI Editor Assistant ==========
    const aiForm         = document.getElementById("aiForm");
    const aiPromptInput  = document.getElementById("aiPromptInput");
    const aiChatList     = document.getElementById("aiChatList");
    const btnAiSend      = document.getElementById("btnAiSend");
    const aiQuick        = document.getElementById("aiQuickPrompts");
    const btnAiImage     = document.getElementById("btnAiImage");
    const btnAiCapture   = document.getElementById("btnAiCaptureFrame");
    const aiImageInput   = document.getElementById("aiImageInput");
    const aiImagePreview = document.getElementById("aiImagePreview");
    const aiImageThumb   = document.getElementById("aiImageThumb");
    const btnRemoveAiImg = document.getElementById("btnRemoveAiImage");
    const aiHistory      = [];
    let cachedEffects    = null;
    let pendingAiImage   = null; // { mimeType, base64, dataUrl }

    function setPendingAiImage(file) {
        if (!file || !file.type.startsWith("image/")) return;
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = reader.result || "";
            const commaIdx = dataUrl.indexOf(",");
            if (commaIdx === -1) return;
            pendingAiImage = {
                mimeType: file.type || "image/png",
                base64:   dataUrl.slice(commaIdx + 1),
                dataUrl:  dataUrl,
            };
            if (aiImageThumb) aiImageThumb.src = dataUrl;
            if (aiImagePreview) aiImagePreview.classList.remove("hidden");
        };
        reader.readAsDataURL(file);
    }

    function clearPendingAiImage() {
        pendingAiImage = null;
        if (aiImageThumb) aiImageThumb.src = "";
        if (aiImagePreview) aiImagePreview.classList.add("hidden");
        if (aiImageInput) aiImageInput.value = "";
    }

    function appendAiMessage(role, text, actions, assets, sources, imageUrl) {
        if (!aiChatList) return null;
        const msgEl = document.createElement("div");
        msgEl.className = "ai-msg " + (role === "user" ? "ai-msg-user" : "ai-msg-bot");

        if (imageUrl) {
            const img = document.createElement("img");
            img.className = "ai-msg-img";
            img.src = imageUrl;
            msgEl.appendChild(img);
        }

        if (text) {
            const span = document.createElement("span");
            span.textContent = text;
            msgEl.appendChild(span);
        }

        function ensureWhiteFlashPng() {
            try {
                const fs   = require("fs");
                const path = require("path");
                const os   = require("os");
                const zlib = require("zlib");
                const outPath = path.join(os.tmpdir(), "autocaption_white_flash.png");
                if (fs.existsSync(outPath)) return;

                const width = 1920, height = 1920;
                const rowLen = 1 + width * 4;
                const raw = Buffer.alloc(rowLen * height, 255);
                for (let y = 0; y < height; y++) raw[y * rowLen] = 0; // PNG filter type 0

                const crcTable = new Uint32Array(256);
                for (let n = 0; n < 256; n++) {
                    let c = n;
                    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
                    crcTable[n] = c >>> 0;
                }
                const crc32 = (buf) => {
                    let c = 0xffffffff;
                    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
                    return (c ^ 0xffffffff) >>> 0;
                };
                const chunk = (type, data) => {
                    const len = Buffer.alloc(4);
                    len.writeUInt32BE(data.length, 0);
                    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
                    const crc = Buffer.alloc(4);
                    crc.writeUInt32BE(crc32(td), 0);
                    return Buffer.concat([len, td, crc]);
                };

                const ihdr = Buffer.alloc(13);
                ihdr.writeUInt32BE(width, 0);
                ihdr.writeUInt32BE(height, 4);
                ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA

                const idat = zlib.deflateSync(raw, { level: 1 });
                const sig  = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
                fs.writeFileSync(outPath, Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]));
            } catch (_) {}
        }

        const runOneAction = async (act) => {
            if (act && act.type === "transition_interval") {
                ensureWhiteFlashPng();
            }
            const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            const raw = await evalScript(
                `applyTimelineAction("${esc(act.type)}", "${esc(act.label)}", "${esc(act.note)}")`
            );
            const parsed = JSON.parse(raw);
            if (parsed.success) {
                refreshSequenceInfo();
            }
            return parsed;
        };

        if ((actions && actions.length) || (assets && assets.length) || (sources && sources.length)) {
            const wrap = document.createElement("div");
            wrap.className = "ai-msg-actions";

            if (actions && actions.length > 1) {
                const runAllBtn = document.createElement("button");
                runAllBtn.type = "button";
                runAllBtn.className = "ai-action-btn ai-run-all-btn";
                runAllBtn.textContent = `⚡ Jalankan Semua (${actions.length})`;
                runAllBtn.addEventListener("click", async () => {
                    runAllBtn.disabled = true;
                    const logs = [];
                    for (const act of actions) {
                        try {
                            const res = await runOneAction(act);
                            logs.push(res.success ? "✅ " + res.message : "⚠️ " + res.error);
                        } catch (err) {
                            logs.push("❌ " + act.label + ": " + err.message);
                        }
                    }
                    appendAiMessage("bot", logs.join("\n"));
                    runAllBtn.disabled = false;
                });
                wrap.appendChild(runAllBtn);
            }

            (actions || []).forEach(act => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "ai-action-btn";
                btn.textContent = "⚡ " + act.label;
                btn.addEventListener("click", async () => {
                    btn.disabled = true;
                    try {
                        const res = await runOneAction(act);
                        appendAiMessage("bot", res.success ? "✅ " + res.message : "⚠️ " + res.error);
                    } catch (err) {
                        appendAiMessage("bot", "❌ Gagal menjalankan aksi: " + err.message);
                    } finally {
                        btn.disabled = false;
                    }
                });
                wrap.appendChild(btn);
            });

            (assets || []).forEach(asset => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "ai-asset-btn";
                btn.textContent = "🔍 " + asset.label;
                btn.addEventListener("click", () => {
                    csInterface.openURLInDefaultBrowser(AssistantService.buildAssetUrl(asset));
                });
                wrap.appendChild(btn);
            });

            (sources || []).forEach(src => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "ai-source-btn";
                btn.textContent = "🌐 " + (src.title || "Sumber");
                btn.title = src.url;
                btn.addEventListener("click", () => {
                    csInterface.openURLInDefaultBrowser(src.url);
                });
                wrap.appendChild(btn);
            });

            msgEl.appendChild(wrap);
        }

        aiChatList.appendChild(msgEl);
        aiChatList.scrollTop = aiChatList.scrollHeight;
        return msgEl;
    }

    async function sendAiPrompt(promptText) {
        const text = (promptText || "").trim();
        const imgAttachment = pendingAiImage ? { ...pendingAiImage } : null;
        if (!text && !imgAttachment) return;

        const apiKey = DOM.geminiApiKey.value.trim() ||
                       (localStorage.getItem("autocaption_gemini_key") || "").trim();
        const keyCheck = validateApiKey("gemini", apiKey);
        if (!keyCheck.valid) {
            appendAiMessage("bot", "⚠️ " + keyCheck.error + " (Isi di tab Caption → Gemini API Key)");
            return;
        }

        const displayText = text || "(Analisis gambar referensi)";
        appendAiMessage("user", displayText, null, null, null, imgAttachment ? imgAttachment.dataUrl : null);
        aiPromptInput.value = "";
        clearPendingAiImage();
        btnAiSend.disabled = true;
        const thinkingEl = appendAiMessage("bot", imgAttachment ? "🌐 Mencari referensi gambar…" : "🤖 Memproses perintah…");

        try {
            let projectCtx = null;
            try {
                const rawCtx = await evalScript("getProjectContext()");
                projectCtx = JSON.parse(rawCtx);
            } catch (_) {}

            if (!cachedEffects) {
                try {
                    const rawFx = await evalScript("getAvailableEffects()");
                    const parsedFx = JSON.parse(rawFx);
                    if (parsedFx && parsedFx.success) cachedEffects = parsedFx;
                } catch (_) {}
            }

            const res = await AssistantService.ask(
                displayText,
                apiKey,
                projectCtx,
                aiHistory,
                cachedEffects,
                (phase) => {
                    if (!thinkingEl) return;
                    if (phase === "search") thinkingEl.textContent = "🌐 Mencari referensi di internet…";
                    else if (phase === "plan") thinkingEl.textContent = imgAttachment
                        ? "🤖 Memahami gambar & menyusun aksi Premiere…"
                        : "🤖 Memahami & menyusun aksi Premiere…";
                },
                imgAttachment
            );
            if (thinkingEl && thinkingEl.parentNode) thinkingEl.parentNode.removeChild(thinkingEl);

            aiHistory.push({ role: "user", text: displayText });
            aiHistory.push({ role: "model", text: res.reply });
            appendAiMessage("bot", res.reply, res.actions, res.assets, res.sources);
        } catch (err) {
            if (thinkingEl && thinkingEl.parentNode) thinkingEl.parentNode.removeChild(thinkingEl);
            appendAiMessage("bot", "❌ " + err.message);
        } finally {
            btnAiSend.disabled = false;
            aiPromptInput.focus();
        }
    }

    if (btnAiImage && aiImageInput) {
        btnAiImage.addEventListener("click", () => aiImageInput.click());
        aiImageInput.addEventListener("change", (e) => {
            if (e.target.files && e.target.files[0]) {
                setPendingAiImage(e.target.files[0]);
            }
        });
    }
    if (btnAiCapture) {
        btnAiCapture.addEventListener("click", async () => {
            btnAiCapture.disabled = true;
            try {
                const raw = await evalScript("captureCurrentFrame()");
                const res = JSON.parse(raw);
                if (!res.success) {
                    appendAiMessage("bot", "⚠️ " + res.error);
                    return;
                }
                const fs = require("fs");
                const buf = fs.readFileSync(res.framePath);
                const b64 = buf.toString("base64");
                pendingAiImage = {
                    mimeType: "image/png",
                    base64:   b64,
                    dataUrl:  "data:image/png;base64," + b64,
                };
                if (aiImageThumb) aiImageThumb.src = pendingAiImage.dataUrl;
                if (aiImagePreview) aiImagePreview.classList.remove("hidden");
                try { fs.unlinkSync(res.framePath); } catch (_) {}
            } catch (err) {
                appendAiMessage("bot", "❌ Gagal capture frame: " + err.message);
            } finally {
                btnAiCapture.disabled = false;
            }
        });
    }
    if (btnRemoveAiImg) {
        btnRemoveAiImg.addEventListener("click", clearPendingAiImage);
    }
    if (aiTab) {
        aiTab.addEventListener("paste", (e) => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf("image/") === 0) {
                    const file = items[i].getAsFile();
                    if (file) {
                        e.preventDefault();
                        setPendingAiImage(file);
                        break;
                    }
                }
            }
        });
    }

    if (aiForm) {
        aiForm.addEventListener("submit", (e) => {
            e.preventDefault();
            sendAiPrompt(aiPromptInput.value);
        });
    }
    if (aiQuick) {
        aiQuick.addEventListener("click", (e) => {
            const btn = e.target.closest("[data-prompt]");
            if (btn) sendAiPrompt(btn.dataset.prompt);
        });
    }

    if (navForm) {
        navForm.addEventListener("submit", (e) => {
            e.preventDefault();
            navigateBrowser(brUrlInput.value);
        });
    }

    const btnBrBack     = document.getElementById("btnBrBack");
    const btnBrFwd      = document.getElementById("btnBrFwd");
    const btnBrReload   = document.getElementById("btnBrReload");
    const btnBrExternal = document.getElementById("btnBrExternal");
    const brBookmarks   = document.getElementById("brBookmarks");

    if (btnBrBack) {
        btnBrBack.addEventListener("click", () => {
            if (brHistIdx > 0) {
                brHistIdx--;
                brUrlInput.value = brHistory[brHistIdx];
                brFrame.src = brHistory[brHistIdx];
            }
        });
    }
    if (btnBrFwd) {
        btnBrFwd.addEventListener("click", () => {
            if (brHistIdx < brHistory.length - 1) {
                brHistIdx++;
                brUrlInput.value = brHistory[brHistIdx];
                brFrame.src = brHistory[brHistIdx];
            }
        });
    }
    if (btnBrReload) {
        btnBrReload.addEventListener("click", () => {
            brFrame.src = normalizeBrowserUrl(brUrlInput.value);
        });
    }
    if (btnBrExternal) {
        btnBrExternal.addEventListener("click", () => {
            csInterface.openURLInDefaultBrowser(normalizeBrowserUrl(brUrlInput.value));
        });
    }
    if (brBookmarks) {
        brBookmarks.addEventListener("click", (e) => {
            const btn = e.target.closest("[data-url]");
            if (btn) navigateBrowser(btn.dataset.url);
        });
    }

    DOM.btnInsert.addEventListener("click", insertToTimeline);
    DOM.btnExportSrt.addEventListener("click", exportSrtFile);
    DOM.btnDiscard.addEventListener("click", () => {
        hidePreview();
        cleanupTempFiles();
        DOM.exportResultSection.classList.add("hidden");
        setStatus("Siap. Buka sequence lalu klik Generate.", "idle");
    });

    // Toolbar
    DOM.btnMergeSelected.addEventListener("click", mergeSelected);
    DOM.btnSplitSelected.addEventListener("click", splitSelected);
    DOM.btnDeleteSelected.addEventListener("click", deleteSelected);
    DOM.btnSelectAll.addEventListener("click", selectAll);

    // Font Guide: Copy font name & open download page
    const fontListEl = document.getElementById("fontList");
    if (fontListEl) {
        fontListEl.addEventListener("click", (e) => {
            const copyBtn = e.target.closest(".btn-copy-font");
            if (copyBtn) {
                const fontName = copyBtn.dataset.font;
                const done = () => {
                    const orig = copyBtn.textContent;
                    copyBtn.textContent = "✓";
                    setTimeout(() => { copyBtn.textContent = orig; }, 1200);
                    setStatus(`🎨 Nama font "${fontName}" disalin! Paste di panel Properties Premiere.`, "success");
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(fontName).then(done).catch(() => {});
                } else {
                    const ta = document.createElement("textarea");
                    ta.value = fontName;
                    document.body.appendChild(ta);
                    ta.select();
                    try { document.execCommand("copy"); done(); } catch (_) {}
                    document.body.removeChild(ta);
                }
                return;
            }
            const dlBtn = e.target.closest(".btn-dl-font");
            if (dlBtn && dlBtn.dataset.url) {
                csInterface.openURLInDefaultBrowser(dlBtn.dataset.url);
            }
        });
    }

    // Keyboard shortcut: Ctrl+Enter = Insert to Timeline
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.key === "Enter" && currentSegments.length > 0) {
            e.preventDefault();
            insertToTimeline();
        }
    });

    // ========== Init ==========
    loadKeysFromStorage();

    // Fase 5: Premiere version compatibility check
    const hostEnv = csInterface.getHostEnvironment();
    console.log("[AutoCaptionID] Host:", hostEnv.appName, hostEnv.appVersion);

    (function checkCompatibility() {
        try {
            const appId = csInterface.hostEnvironment
                ? csInterface.hostEnvironment.appId
                : (hostEnv.appId || "");
            const appVer = hostEnv.appVersion || "";
            const majorVer = parseInt(appVer.split(".")[0], 10);

            // Premiere Pro has appId "PPRO"
            if (appId && appId !== "PPRO") {
                setStatus("⚠️ Extension ini dibuat khusus untuk Premiere Pro.", "error");
                return;
            }

            // Premiere Pro CC 2020 = v14, minimum supported
            if (majorVer && majorVer < 14) {
                setStatus(
                    `⚠️ Premiere Pro versi ${appVer} mungkin tidak kompatibel. ` +
                    "Disarankan v14+ (CC 2020 atau lebih baru).",
                    "error"
                );
            }
        } catch (_) {
            // Non-fatal: skip check if hostEnv unavailable
        }
    })();

    console.log("[AutoCaptionID] Panel loaded ✓ (Fase 5)");

    setTimeout(refreshSequenceInfo, 500);

})();
