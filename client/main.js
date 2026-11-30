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
        engineSelect:   document.getElementById("engineSelect"),
        groqKeyField:   document.getElementById("groqKeyField"),
        geminiKeyField: document.getElementById("geminiKeyField"),
        groqApiKey:     document.getElementById("groqApiKey"),
        geminiApiKey:   document.getElementById("geminiApiKey"),
        customPrompt:   document.getElementById("customPrompt"),
        maxWords:       document.getElementById("maxWords"),
        maxChars:       document.getElementById("maxChars"),
        stylePreset:    document.getElementById("stylePreset"),
        removeFiller:   document.getElementById("removeFiller"),
        exportScope:    document.getElementById("exportScope"),
        btnGenerate:    document.getElementById("btnGenerate"),
        statusBar:      document.getElementById("statusBar"),
        statusText:     document.getElementById("statusText"),
        previewSection: document.getElementById("previewSection"),
        previewList:    document.getElementById("previewList"),
        btnInsert:      document.getElementById("btnInsert"),
        btnDiscard:     document.getElementById("btnDiscard"),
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
        DOM.btnGenerate.disabled = locked;
        DOM.engineSelect.disabled = locked;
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
            exportScope:  DOM.exportScope.value,  // "full" | "inout"
        };
    }

    function saveKeysToStorage() {
        try {
            localStorage.setItem("autocaption_groq_key", DOM.groqApiKey.value);
            localStorage.setItem("autocaption_gemini_key", DOM.geminiApiKey.value);
        } catch (_) { /* localStorage bisa gagal di beberapa build CEP */ }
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

    /**
     * Memanggil fungsi ExtendScript dan mengembalikan Promise<string>.
     * @param {string} script - Kode ExtendScript yang akan di-eval.
     * @returns {Promise<string>}
     */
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

        try {
            // ── STEP 1: Export Audio ──
            setStatus("1/3 ⏳ Mengekspor audio dari sequence…", "working");

            const useInOut = settings.exportScope === "inout" ? "true" : "false";
            const exportResultRaw = await evalScript(
                `exportSequenceAudio(${useInOut})`
            );

            // ExtendScript mengembalikan JSON string: { success, audioPath, startOffset, error }
            let exportResult;
            try {
                exportResult = JSON.parse(exportResultRaw);
            } catch (e) {
                throw new Error("Gagal memparse hasil export: " + exportResultRaw);
            }

            if (!exportResult.success) {
                throw new Error(exportResult.error || "Export audio gagal.");
            }

            const audioPath    = exportResult.audioPath;
            const startOffset  = exportResult.startOffset || 0;

            // ── STEP 2: Transkripsi Audio ──
            setStatus("2/3 🤖 Mentranskripsi Bahasa Indonesia…", "working");

            let wordTimestamps; // Array of { word, start, end }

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

            // Simpan offset agar srtBuilder bisa menambahkannya
            currentSegments = segments.map((seg, i) => ({
                index: i + 1,
                start: seg.start + startOffset,
                end:   seg.end + startOffset,
                text:  seg.text,
            }));

            showPreview(currentSegments);
            setStatus("✅ Selesai! Periksa preview lalu klik Insert.", "success");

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
            // Sinkronkan edit balik ke currentSegments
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
            // Build SRT content
            const srtContent = SrtBuilder.build(currentSegments);

            // Tulis file .srt ke %TEMP% via Node.js (available in mixed-context)
            const fs   = require("fs");
            const path = require("path");
            const os   = require("os");

            const srtPath = path.join(os.tmpdir(), "autocaption_output.srt");
            fs.writeFileSync(srtPath, srtContent, "utf-8");
            currentSrtPath = srtPath;

            // Panggil ExtendScript untuk inject ke timeline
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

            // Bersihkan file temp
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
            const fs = require("fs");
            const path = require("path");
            const os = require("os");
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

    // Toggle API Key fields berdasarkan engine yang dipilih
    DOM.engineSelect.addEventListener("change", () => {
        const isGroq = DOM.engineSelect.value === "groq";
        DOM.groqKeyField.classList.toggle("hidden", !isGroq);
        DOM.geminiKeyField.classList.toggle("hidden", isGroq);
    });

    DOM.btnGenerate.addEventListener("click", runPipeline);
    DOM.btnInsert.addEventListener("click", insertToTimeline);
    DOM.btnDiscard.addEventListener("click", () => {
        hidePreview();
        cleanupTempFiles();
        setStatus("Siap. Buka sequence lalu klik Generate.", "idle");
    });

    // ========== Init ==========
    loadKeysFromStorage();

    // Log environment info
    const hostEnv = csInterface.getHostEnvironment();
    console.log("[AutoCaptionID] Host:", hostEnv.appName, hostEnv.appVersion);
    console.log("[AutoCaptionID] Panel loaded ✓");

})();
