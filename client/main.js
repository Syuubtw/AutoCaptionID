/**
 * AutoCaptionID — Main Controller
 * Mengatur alur: UI → ExtendScript → AI Service → Indo Processor → SRT → Timeline
 */

/* global CSInterface, GroqService, GeminiService, IndoProcessor, SrtBuilder */

(function () {
    "use strict";

    // ========== Inisialisasi CEP Interface ==========
    const csInterface = new CSInterface();

    // ========== DOM References ==========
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
        btnInsert:          document.getElementById("btnInsert"),
        btnDiscard:         document.getElementById("btnDiscard"),
    };

    // State
    let currentSegments = []; // Array of { index, start, end, text }
    let currentSrtPath  = "";

    // ========== Utilities ==========

    function setStatus(message, type) {
        // type: "idle" | "working" | "success" | "error"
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

    // ========== Sequence Info (Fase 2) ==========

    async function refreshSequenceInfo() {
        try {
            const raw = await evalScript("getSequenceInfo()");
            let info;
            try {
                info = JSON.parse(raw);
            } catch (e) {
                DOM.seqInfoContent.innerHTML =
                    '<span class="text-muted" style="font-size:11px;">⚠️ Gagal membaca info sequence.</span>';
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

                    <span class="seq-label">Video Tracks:</span>
                    <span class="seq-value">${info.videoTrackCount}</span>

                    <span class="seq-label">Audio Tracks:</span>
                    <span class="seq-value">${info.audioTrackCount}</span>

                    <span class="seq-label">In/Out Set:</span>
                    <span class="seq-value ${info.hasInOut ? 'highlight' : ''}">${
                        info.hasInOut
                            ? "✅ In: " + formatTimecode(info.inPoint) + " → Out: " + formatTimecode(info.outPoint)
                            : "— (belum diset)"
                    }</span>
                </div>
            `;

        } catch (err) {
            console.error("[AutoCaptionID] refreshSequenceInfo:", err);
            DOM.seqInfoContent.innerHTML =
                '<span class="text-muted" style="font-size:11px;">⚠️ CEP belum terhubung ke Premiere.</span>';
        }
    }

    function formatTimecode(seconds) {
        const min = Math.floor(seconds / 60);
        const sec = Math.floor(seconds % 60);
        return String(min).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
    }

    // ========== Test Export (Fase 2) ==========

    async function testExportAudio() {
        const settings = getSettings();
        lockUI(true);
        DOM.exportResultSection.classList.add("hidden");

        try {
            setStatus("🔧 Testing export audio…", "working");

            const useInOut = settings.exportScope === "inout" ? "true" : "false";
            const exportResultRaw = await evalScript(
                `exportSequenceAudio(${useInOut})`
            );

            let exportResult;
            try {
                exportResult = JSON.parse(exportResultRaw);
            } catch (e) {
                throw new Error("Gagal memparse hasil export: " + exportResultRaw);
            }

            if (!exportResult.success) {
                throw new Error(exportResult.error || "Export audio gagal.");
            }

            // Tampilkan hasil test
            let warningHtml = "";
            if (exportResult.warning) {
                warningHtml = `
                    <span class="seq-label"></span>
                    <span class="seq-value warning">⚠️ ${exportResult.warning}</span>
                `;
            }

            DOM.exportResultContent.innerHTML = `
                <div class="export-result-grid">
                    <span class="seq-label">Status:</span>
                    <span class="seq-value success">✅ Export berhasil!</span>

                    <span class="seq-label">Ukuran File:</span>
                    <span class="seq-value">${exportResult.fileSizeMB} MB</span>

                    <span class="seq-label">Durasi Audio:</span>
                    <span class="seq-value">${exportResult.durationDisplay} (${exportResult.durationSec.toFixed(1)}s)</span>

                    <span class="seq-label">Offset Start:</span>
                    <span class="seq-value">${exportResult.startOffset.toFixed(2)}s</span>

                    ${warningHtml}
                </div>
                <div class="file-path-display">📁 ${exportResult.audioPath}</div>
            `;

            DOM.exportResultSection.classList.remove("hidden");
            setStatus("✅ Test export selesai! File audio berhasil dibuat.", "success");

            // Log untuk debugging
            console.log("[AutoCaptionID] Test Export Result:", exportResult);

        } catch (err) {
            console.error("[AutoCaptionID] Test export error:", err);
            setStatus("❌ " + err.message, "error");

            DOM.exportResultContent.innerHTML = `
                <div style="font-size:11px; color:var(--danger);">
                    ❌ ${err.message}
                </div>
            `;
            DOM.exportResultSection.classList.remove("hidden");
        } finally {
            lockUI(false);
        }
    }

    // ========== Core Pipeline ==========

    async function runPipeline() {
        const settings = getSettings();

        // --- Validasi API Key ---
        if (settings.engine === "groq" && !settings.groqKey) {
            setStatus("❌ Masukkan Groq API Key terlebih dahulu.", "error");
            return;
        }
        if (settings.engine === "gemini" && !settings.geminiKey) {
            setStatus("❌ Masukkan Gemini API Key terlebih dahulu.", "error");
            return;
        }

        saveKeysToStorage();
        lockUI(true);
        hidePreview();
        DOM.exportResultSection.classList.add("hidden");

        try {
            // ── STEP 1: Export Audio ──
            setStatus("1/3 ⏳ Mengekspor audio dari sequence…", "working");

            const useInOut = settings.exportScope === "inout" ? "true" : "false";
            const exportResultRaw = await evalScript(
                `exportSequenceAudio(${useInOut})`
            );

            let exportResult;
            try {
                exportResult = JSON.parse(exportResultRaw);
            } catch (e) {
                throw new Error("Gagal memparse hasil export: " + exportResultRaw);
            }

            if (!exportResult.success) {
                throw new Error(exportResult.error || "Export audio gagal.");
            }

            // Cek warning ukuran file
            if (exportResult.warning) {
                console.warn("[AutoCaptionID]", exportResult.warning);
            }

            const audioPath    = exportResult.audioPath;
            const startOffset  = exportResult.startOffset || 0;
            const fileSizeMB   = exportResult.fileSizeMB || 0;

            // Validasi ukuran untuk engine yang dipilih
            if (settings.engine === "groq" && fileSizeMB > 25) {
                throw new Error(
                    `File audio ${fileSizeMB} MB melebihi batas Groq (25 MB). ` +
                    `Gunakan mode In-to-Out untuk export per bagian, ` +
                    `atau pilih engine Gemini.`
                );
            }
            if (settings.engine === "gemini" && fileSizeMB > 20) {
                throw new Error(
                    `File audio ${fileSizeMB} MB melebihi batas Gemini inline (20 MB). ` +
                    `Gunakan mode In-to-Out untuk export per bagian.`
                );
            }

            // ── STEP 2: Transkripsi Audio ──
            setStatus("2/3 🤖 Mentranskripsi Bahasa Indonesia…", "working");

            let wordTimestamps;

            if (settings.engine === "groq") {
                wordTimestamps = await GroqService.transcribe(
                    audioPath,
                    settings.groqKey,
                    settings.customPrompt
                );
            } else {
                wordTimestamps = await GeminiService.transcribe(
                    audioPath,
                    settings.geminiKey,
                    settings.customPrompt
                );
            }

            if (!wordTimestamps || wordTimestamps.length === 0) {
                throw new Error("Transkripsi menghasilkan 0 kata. Pastikan audio mengandung suara.");
            }

            // ── STEP 3: Post-Processing & Preview ──
            setStatus("3/3 ✍️ Memproses & menyiapkan preview…", "working");

            const segments = IndoProcessor.process(wordTimestamps, {
                maxWords:     settings.maxWords,
                maxChars:     settings.maxChars,
                style:        settings.style,
                removeFiller: settings.removeFiller,
            });

            currentSegments = segments.map((seg, i) => ({
                index: i + 1,
                start: seg.start + startOffset,
                end:   seg.end + startOffset,
                text:  seg.text,
            }));

            showPreview(currentSegments);
            setStatus(
                `✅ Selesai! ${currentSegments.length} blok subtitle. Periksa lalu klik Insert.`,
                "success"
            );

        } catch (err) {
            console.error("[AutoCaptionID]", err);
            setStatus("❌ " + err.message, "error");
        } finally {
            lockUI(false);
        }
    }

    // ========== Preview UI ==========

    function showPreview(segments) {
        DOM.previewList.innerHTML = "";
        segments.forEach((seg, i) => {
            const item = document.createElement("div");
            item.className = "preview-item";

            const timeEl = document.createElement("span");
            timeEl.className = "preview-time";
            timeEl.textContent = SrtBuilder.formatTime(seg.start) + " → " +
                                 SrtBuilder.formatTime(seg.end);

            const textEl = document.createElement("span");
            textEl.className = "preview-text";
            textEl.contentEditable = "true";
            textEl.spellcheck = false;
            textEl.textContent = seg.text;
            textEl.addEventListener("input", () => {
                currentSegments[i].text = textEl.textContent;
            });

            item.appendChild(timeEl);
            item.appendChild(textEl);
            DOM.previewList.appendChild(item);
        });

        DOM.previewSection.style.display = "";
    }

    function hidePreview() {
        DOM.previewSection.style.display = "none";
        DOM.previewList.innerHTML = "";
        currentSegments = [];
        currentSrtPath = "";
    }

    // ========== Insert to Timeline ==========

    async function insertToTimeline() {
        if (currentSegments.length === 0) return;

        lockUI(true);
        DOM.btnInsert.disabled = true;
        setStatus("⏳ Menulis .srt dan memasukkan ke timeline…", "working");

        try {
            const srtContent = SrtBuilder.build(currentSegments);

            const fs   = require("fs");
            const path = require("path");
            const os   = require("os");

            const srtPath = path.join(os.tmpdir(), "autocaption_output.srt");
            fs.writeFileSync(srtPath, srtContent, "utf-8");
            currentSrtPath = srtPath;

            const escapedPath = srtPath.replace(/\\/g, "/");
            const injectResultRaw = await evalScript(
                `injectCaptionTrack("${escapedPath}")`
            );

            let injectResult;
            try {
                injectResult = JSON.parse(injectResultRaw);
            } catch (e) {
                throw new Error("Gagal memparse hasil inject: " + injectResultRaw);
            }

            if (!injectResult.success) {
                throw new Error(injectResult.error || "Inject caption gagal.");
            }

            cleanupTempFiles();
            hidePreview();
            setStatus("🎉 Caption berhasil dipasang di timeline!", "success");

        } catch (err) {
            console.error("[AutoCaptionID] Insert error:", err);
            setStatus("❌ " + err.message, "error");
        } finally {
            lockUI(false);
            DOM.btnInsert.disabled = false;
        }
    }

    function cleanupTempFiles() {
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

            filesToClean.forEach((f) => {
                try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
            });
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

    DOM.btnInsert.addEventListener("click", insertToTimeline);
    DOM.btnDiscard.addEventListener("click", () => {
        hidePreview();
        cleanupTempFiles();
        DOM.exportResultSection.classList.add("hidden");
        setStatus("Siap. Buka sequence lalu klik Generate.", "idle");
    });

    // ========== Init ==========
    loadKeysFromStorage();

    const hostEnv = csInterface.getHostEnvironment();
    console.log("[AutoCaptionID] Host:", hostEnv.appName, hostEnv.appVersion);
    console.log("[AutoCaptionID] Panel loaded ✓");

    // Auto-refresh sequence info saat panel dibuka
    setTimeout(refreshSequenceInfo, 500);

})();
