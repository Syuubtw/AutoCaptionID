/**
 * AutoCaptionID — Google Gemini Service
 * Mengirim audio ke Gemini 2.5 Flash API dan mengembalikan
 * array word-level timestamps yang sudah dinormalisasi.
 *
 * Output: [{ word: string, start: number, end: number }, ...]
 *
 * Fitur:
 *   - Base64 inline upload untuk audio < 20 MB
 *   - Structured JSON output (responseMimeType: "application/json")
 *   - Prompt engineering khusus code-switching Indo/English
 *   - Retry logic untuk rate-limit & server error
 *   - JSON response sanitization (code fences, BOM, dsb.)
 */

/* exported GeminiService */

var GeminiService = (function () {
    "use strict";

    var BASE_URL    = "https://generativelanguage.googleapis.com/v1beta/models";
    var MODEL       = "gemini-3.8-flash";
    var MAX_SIZE_MB = 20;
    var MAX_RETRIES = 2;

    /**
     * Mentranskripsi file audio menggunakan Google Gemini API.
     *
     * @param {string} audioPath      - Path absolut ke file audio
     * @param {string} apiKey         - Google AI Studio API key
     * @param {string} [customPrompt] - Konteks opsional
     * @returns {Promise<Array<{word: string, start: number, end: number}>>}
     */
    async function transcribe(audioPath, apiKey, customPrompt) {
        const fs   = require("fs");
        const path = require("path");

        // ── Baca & validasi file ──
        if (!fs.existsSync(audioPath)) {
            throw new Error("File audio tidak ditemukan: " + audioPath);
        }

        const audioBuffer = fs.readFileSync(audioPath);
        const base64Audio = audioBuffer.toString("base64");
        const fileName    = path.basename(audioPath);
        const ext         = path.extname(audioPath).toLowerCase();

        const mimeMap = {
            ".mp3":  "audio/mpeg",
            ".wav":  "audio/wav",
            ".m4a":  "audio/mp4",
            ".ogg":  "audio/ogg",
            ".flac": "audio/flac",
            ".webm": "audio/webm",
        };
        const mimeType = mimeMap[ext] || "audio/mpeg";

        const fileSizeMB = audioBuffer.length / (1024 * 1024);
        if (fileSizeMB > MAX_SIZE_MB) {
            throw new Error(
                `File audio terlalu besar (${fileSizeMB.toFixed(1)} MB) untuk Gemini inline upload. ` +
                `Maksimal ${MAX_SIZE_MB} MB. ` +
                `Gunakan mode In-to-Out untuk membagi audio per bagian.`
            );
        }

        // ── Susun prompt transkripsi ──
        const systemInstruction =
            "Kamu adalah mesin transkripsi audio Bahasa Indonesia presisi tinggi.\n" +
            "Dengarkan audio lalu hasilkan transkrip word-level timestamps.\n\n" +
            "ATURAN KETAT:\n" +
            "1. Output HANYA JSON array, tanpa teks pengantar atau penjelasan apapun.\n" +
            "2. Format setiap elemen: {\"word\": \"kata\", \"start\": 0.00, \"end\": 0.00}\n" +
            "3. Timestamps dalam DETIK (float, presisi 2 desimal minimum).\n" +
            "4. PERTAHANKAN bahasa gaul/slang Indonesia apa adanya " +
               "(contoh: nggak, banget, gue, lu, anjir, santuy, literally, so, guys).\n" +
            "5. Untuk code-switching (campur Inggris-Indonesia), tulis kata Inggris " +
               "sesuai ejaan aslinya, JANGAN di-Indonesiakan.\n" +
            "6. JANGAN tambahkan tanda baca (titik, koma, tanda tanya, dll).\n" +
            "7. JANGAN gabungkan kata — satu elemen = satu kata.\n" +
            "8. Jika ada jeda panjang tanpa suara, lanjutkan ke kata berikutnya " +
               "dengan timestamp yang sesuai.\n";

        let userPrompt = "Transkrip audio ini kata per kata dengan timestamps akurat.";
        if (customPrompt && customPrompt.trim()) {
            userPrompt +=
                "\n\nKonteks tambahan (kata-kata khusus yang mungkin muncul): " +
                customPrompt.trim();
        }

        // ── Build request body ──
        const requestBody = {
            systemInstruction: {
                parts: [{ text: systemInstruction }],
            },
            contents: [
                {
                    parts: [
                        {
                            inline_data: {
                                mime_type: mimeType,
                                data:      base64Audio,
                            },
                        },
                        {
                            text: userPrompt,
                        },
                    ],
                },
            ],
            generationConfig: {
                temperature:      0.05,
                topP:             0.8,
                responseMimeType: "application/json",
                responseSchema: {
                    type: "ARRAY",
                    items: {
                        type: "OBJECT",
                        properties: {
                            word:  { type: "STRING" },
                            start: { type: "NUMBER" },
                            end:   { type: "NUMBER" },
                        },
                        required: ["word", "start", "end"],
                    },
                },
            },
        };

        // ── Coba model utama, lalu fallback otomatis ke model Gemini lain jika 503/404/429 ──
        try {
            return await _requestModel(MODEL, apiKey, requestBody);
        } catch (primaryErr) {
            const code = primaryErr.statusCode;
            if (code !== 503 && code !== 404 && code !== 429) {
                throw primaryErr;
            }

            console.warn(`[GeminiService] ${MODEL} gagal (${code}), mencari model fallback…`);
            const fallbacks = await _listFallbackModels(apiKey, MODEL);
            let lastError = primaryErr;

            for (const fbModel of fallbacks) {
                try {
                    console.log(`[GeminiService] Mencoba model fallback: ${fbModel}`);
                    return await _requestModel(fbModel, apiKey, requestBody);
                } catch (fbErr) {
                    lastError = fbErr;
                    if (fbErr.statusCode && fbErr.statusCode < 500 && fbErr.statusCode !== 429 && fbErr.statusCode !== 404) {
                        throw fbErr;
                    }
                }
            }

            throw lastError;
        }
    }

    async function _requestModel(modelName, apiKey, requestBody) {
        const endpoint = `${BASE_URL}/${modelName}:generateContent?key=${apiKey}`;
        let lastError;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                const response = await fetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(requestBody),
                });

                if (response.status === 429 && attempt < MAX_RETRIES) {
                    const wait = 5000 * attempt;
                    console.warn(
                        `[GeminiService] Rate limited (${modelName}). Retry ${attempt}/${MAX_RETRIES} ` +
                        `setelah ${wait / 1000}s…`
                    );
                    await _sleep(wait);
                    continue;
                }

                if (response.status >= 500 && attempt < MAX_RETRIES) {
                    console.warn(
                        `[GeminiService] Server error ${response.status} (${modelName}). ` +
                        `Retry ${attempt}/${MAX_RETRIES}…`
                    );
                    await _sleep(3000 * attempt);
                    continue;
                }

                if (!response.ok) {
                    const errText = await response.text();
                    throw _parseApiError(response.status, errText);
                }

                const data = await response.json();
                return _extractWords(data);

            } catch (err) {
                lastError = err;
                if (err.statusCode && err.statusCode < 500 && err.statusCode !== 429) {
                    throw err;
                }
                if (attempt < MAX_RETRIES) {
                    await _sleep(3000 * attempt);
                }
            }
        }

        throw lastError || new Error(`Gemini API (${modelName}): semua percobaan gagal.`);
    }

    async function _listFallbackModels(apiKey, excludeModel) {
        try {
            const res = await fetch(`${BASE_URL}?key=${apiKey}&pageSize=50`);
            if (!res.ok) return [];
            const data = await res.json();
            const models = (data.models || [])
                .filter(m =>
                    Array.isArray(m.supportedGenerationMethods) &&
                    m.supportedGenerationMethods.includes("generateContent")
                )
                .map(m => (m.name || "").replace(/^models\//, ""))
                .filter(name =>
                    name &&
                    name !== excludeModel &&
                    name.includes("gemini") &&
                    !/tts|image|embedding|robotics|computer-use|live|native-audio/i.test(name)
                );

            // Prioritaskan varian 3.x & flash terbaru terlebih dahulu
            const score = (name) => {
                let s = 0;
                if (name.includes("flash")) s += 10;
                if (/gemini-3/.test(name)) s += 20;
                if (name.includes("3.5-flash-lite")) s += 5;
                if (/gemini-2\.0|gemini-2\.5/.test(name)) s -= 10;
                return s;
            };
            models.sort((a, b) => score(b) - score(a));
            return models.slice(0, 10);
        } catch (_) {
            return [];
        }
    }

    // ── Internal helpers ──

    function _extractWords(data) {
        // Navigasi ke response text
        let responseText = "";
        try {
            const candidates = data.candidates;
            if (!candidates || candidates.length === 0) {
                // Cek apakah di-block
                if (data.promptFeedback && data.promptFeedback.blockReason) {
                    throw new Error(
                        "Gemini memblokir request: " + data.promptFeedback.blockReason +
                        ". Coba audio yang berbeda."
                    );
                }
                throw new Error("Gemini tidak mengembalikan kandidat respons.");
            }

            const candidate = candidates[0];

            // Cek finish reason
            if (candidate.finishReason && candidate.finishReason !== "STOP") {
                console.warn(
                    "[GeminiService] finishReason:", candidate.finishReason
                );
                if (candidate.finishReason === "SAFETY") {
                    throw new Error(
                        "Gemini memblokir audio karena alasan keamanan. " +
                        "Coba gunakan engine Groq sebagai alternatif."
                    );
                }
            }

            responseText = candidate.content.parts[0].text;
        } catch (e) {
            if (e.message.includes("Gemini")) throw e;
            throw new Error(
                "Format respons Gemini tidak dikenali: " + (e.message || "unknown")
            );
        }

        // Parse JSON
        const words = _parseJsonResponse(responseText);

        if (!Array.isArray(words) || words.length === 0) {
            throw new Error(
                "Gemini tidak menghasilkan word timestamps yang valid. " +
                "Audio mungkin terlalu pendek atau tanpa suara yang jelas."
            );
        }

        // Normalisasi & validasi
        const normalized = [];
        let lastEnd = 0;

        for (let i = 0; i < words.length; i++) {
            const w = words[i];
            const word  = String(w.word || "").trim();
            if (!word) continue; // skip empty

            let start = parseFloat(w.start) || 0;
            let end   = parseFloat(w.end)   || 0;

            // Fix timestamps yang tidak masuk akal
            if (start < 0) start = 0;
            if (end <= start) end = start + 0.15; // minimal 150ms per kata
            if (start < lastEnd - 0.05) start = lastEnd; // fix overlap

            normalized.push({ word, start, end });
            lastEnd = end;
        }

        return normalized;
    }

    function _parseJsonResponse(text) {
        let cleaned = text.trim();

        // Hapus BOM jika ada
        if (cleaned.charCodeAt(0) === 0xFEFF) {
            cleaned = cleaned.slice(1);
        }

        // Hapus markdown code fences
        if (cleaned.startsWith("```")) {
            cleaned = cleaned
                .replace(/^```(?:json|JSON)?\s*\n?/, "")
                .replace(/\n?```\s*$/, "");
        }

        // Hapus teks sebelum [ pertama (kadang Gemini tambahkan pengantar)
        const arrStart = cleaned.indexOf("[");
        const arrEnd   = cleaned.lastIndexOf("]");
        if (arrStart !== -1 && arrEnd !== -1 && arrEnd > arrStart) {
            cleaned = cleaned.substring(arrStart, arrEnd + 1);
        }

        try {
            return JSON.parse(cleaned);
        } catch (e) {
            throw new Error(
                "Gagal mem-parse JSON dari Gemini.\n" +
                "Respons (200 char pertama): " + text.substring(0, 200) + "\n" +
                "Parse error: " + e.message
            );
        }
    }

    function _parseApiError(status, body) {
        let message;
        try {
            const obj = JSON.parse(body);
            message = obj.error?.message || obj.message || body;
        } catch (_) {
            message = body;
        }

        if (status === 400 && message.includes("API_KEY")) {
            message = "API Key Gemini tidak valid. Dapatkan key baru di aistudio.google.com";
        } else if (status === 403) {
            message = "API Key Gemini tidak memiliki akses ke model ini. Periksa billing/quota.";
        }

        const err = new Error("Gemini API error (" + status + "): " + message);
        err.statusCode = status;
        return err;
    }

    function _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    return { transcribe: transcribe };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = GeminiService;
}
