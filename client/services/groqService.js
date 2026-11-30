/**
 * AutoCaptionID — Groq Whisper Service
 * Mengirim audio ke Groq API (whisper-large-v3-turbo) dan mengembalikan
 * array word-level timestamps yang sudah dinormalisasi.
 *
 * Output: [{ word: string, start: number, end: number }, ...]
 *
 * Fitur:
 *   - Multipart/form-data upload (Node.js native Buffer)
 *   - Word-level timestamps (timestamp_granularities: ["word"])
 *   - Retry logic dengan exponential backoff (429 rate-limit)
 *   - Fallback segment→word jika word-level tidak tersedia
 *   - Validasi ukuran file sebelum upload
 */

/* global module */
/* exported GroqService */

var GroqService = (function () {
    "use strict";

    var ENDPOINT   = "https://api.groq.com/openai/v1/audio/transcriptions";
    var MODEL      = "whisper-large-v3-turbo";
    var MAX_SIZE_MB = 25;
    var MAX_RETRIES = 3;

    /**
     * Mentranskripsi file audio menggunakan Groq API.
     *
     * @param {string} audioPath     - Path absolut ke file audio (.mp3/.wav)
     * @param {string} apiKey        - Groq API key (gsk_...)
     * @param {string} [customPrompt] - Kata khusus / konteks opsional
     * @returns {Promise<Array<{word: string, start: number, end: number}>>}
     */
    async function transcribe(audioPath, apiKey, customPrompt) {
        const fs   = require("fs");
        const path = require("path");

        // ── Baca & validasi file audio ──
        if (!fs.existsSync(audioPath)) {
            throw new Error("File audio tidak ditemukan: " + audioPath);
        }

        const audioBuffer = fs.readFileSync(audioPath);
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

        // Cek ukuran file
        const fileSizeMB = audioBuffer.length / (1024 * 1024);
        if (fileSizeMB > MAX_SIZE_MB) {
            throw new Error(
                `File audio terlalu besar (${fileSizeMB.toFixed(1)} MB). ` +
                `Groq API mendukung maksimal ${MAX_SIZE_MB} MB. ` +
                `Gunakan mode In-to-Out untuk membagi audio per bagian.`
            );
        }

        // ── Build multipart/form-data ──
        const boundary = "----AutoCaptionGroq" + Date.now() + Math.random().toString(36).slice(2);
        const CRLF = "\r\n";

        const fields = [
            ["model",                   MODEL],
            ["language",                "id"],
            ["response_format",         "verbose_json"],
            ["timestamp_granularities", "word"],
        ];

        // Tambahkan prompt jika ada (sangat membantu akurasi kata khusus)
        if (customPrompt && customPrompt.trim()) {
            fields.push(["prompt", customPrompt.trim()]);
        }

        // Susun body parts
        let preFileBody = "";
        for (const [key, value] of fields) {
            preFileBody += `--${boundary}${CRLF}`;
            preFileBody += `Content-Disposition: form-data; name="${key}"${CRLF}${CRLF}`;
            preFileBody += `${value}${CRLF}`;
        }

        // File part
        preFileBody += `--${boundary}${CRLF}`;
        preFileBody += `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}`;
        preFileBody += `Content-Type: ${mimeType}${CRLF}${CRLF}`;

        const postFileBody = `${CRLF}--${boundary}--${CRLF}`;

        const preBuffer  = Buffer.from(preFileBody, "utf-8");
        const postBuffer = Buffer.from(postFileBody, "utf-8");
        const body       = Buffer.concat([preBuffer, audioBuffer, postBuffer]);

        // ── Kirim request dengan retry ──
        let lastError;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                const response = await fetch(ENDPOINT, {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${apiKey}`,
                        "Content-Type":  `multipart/form-data; boundary=${boundary}`,
                    },
                    body: body,
                });

                // Rate limit — tunggu lalu retry
                if (response.status === 429 && attempt < MAX_RETRIES) {
                    const retryAfter = parseInt(response.headers.get("retry-after") || "5", 10);
                    const waitMs = Math.min(retryAfter * 1000, 30000);
                    console.warn(
                        `[GroqService] Rate limited (429). Retry ${attempt}/${MAX_RETRIES} ` +
                        `setelah ${waitMs / 1000}s…`
                    );
                    await _sleep(waitMs);
                    continue;
                }

                // Server error — retry sekali
                if (response.status >= 500 && attempt < MAX_RETRIES) {
                    console.warn(
                        `[GroqService] Server error (${response.status}). ` +
                        `Retry ${attempt}/${MAX_RETRIES}…`
                    );
                    await _sleep(2000 * attempt); // exponential backoff
                    continue;
                }

                if (!response.ok) {
                    const errText = await response.text();
                    throw _parseApiError(response.status, errText);
                }

                const data = await response.json();
                return _normalizeResponse(data);

            } catch (err) {
                lastError = err;

                // Jangan retry untuk error yang pasti (auth, bad request)
                if (err.statusCode && err.statusCode < 500 && err.statusCode !== 429) {
                    throw err;
                }

                // Network error — retry
                if (attempt < MAX_RETRIES) {
                    console.warn(
                        `[GroqService] Network error: ${err.message}. ` +
                        `Retry ${attempt}/${MAX_RETRIES}…`
                    );
                    await _sleep(2000 * attempt);
                }
            }
        }

        throw lastError || new Error("Groq API: semua percobaan gagal.");
    }

    // ── Internal helpers ──

    function _normalizeResponse(data) {
        // Prioritas 1: word-level timestamps langsung di root
        if (data.words && Array.isArray(data.words) && data.words.length > 0) {
            return data.words.map(_normalizeWord);
        }

        // Prioritas 2: words nested di dalam segments
        if (data.segments && Array.isArray(data.segments)) {
            const flatWords = [];
            for (const seg of data.segments) {
                if (seg.words && Array.isArray(seg.words)) {
                    for (const w of seg.words) {
                        flatWords.push(_normalizeWord(w));
                    }
                }
            }
            if (flatWords.length > 0) return flatWords;

            // Prioritas 3: segments tanpa word-level → split per segment text
            return _splitSegmentTexts(data.segments);
        }

        // Prioritas 4: plain text tanpa timestamps (jarang terjadi)
        if (data.text && typeof data.text === "string" && data.text.trim()) {
            console.warn("[GroqService] Hanya mendapat plain text tanpa timestamps.");
            const words = data.text.trim().split(/\s+/);
            // Estimasi kasar: 0.3 detik per kata
            return words.map((w, i) => ({
                word:  w,
                start: i * 0.3,
                end:   (i + 1) * 0.3,
            }));
        }

        throw new Error(
            "Groq API tidak mengembalikan data transkripsi yang valid. " +
            "Pastikan file audio mengandung suara yang dapat dikenali."
        );
    }

    function _normalizeWord(w) {
        return {
            word:  (w.word || "").trim(),
            start: typeof w.start === "number" ? w.start : parseFloat(w.start) || 0,
            end:   typeof w.end   === "number" ? w.end   : parseFloat(w.end)   || 0,
        };
    }

    /**
     * Fallback: pecah teks segment menjadi kata-kata dengan timestamps terdistribusi.
     */
    function _splitSegmentTexts(segments) {
        const words = [];
        for (const seg of segments) {
            if (!seg.text || typeof seg.text !== "string") continue;

            const segWords = seg.text.trim().split(/\s+/);
            if (segWords.length === 0) continue;

            const segDuration = (seg.end || 0) - (seg.start || 0);
            const wordDuration = segDuration / segWords.length;

            for (let i = 0; i < segWords.length; i++) {
                words.push({
                    word:  segWords[i],
                    start: (seg.start || 0) + i * wordDuration,
                    end:   (seg.start || 0) + (i + 1) * wordDuration,
                });
            }
        }
        return words;
    }

    function _parseApiError(status, body) {
        let message;
        try {
            const obj = JSON.parse(body);
            message = obj.error?.message || obj.message || body;
        } catch (_) {
            message = body;
        }

        // User-friendly error messages
        if (status === 401) {
            message = "API Key Groq tidak valid atau sudah expired. Periksa kembali key Anda.";
        } else if (status === 413) {
            message = "File audio terlalu besar untuk Groq API.";
        }

        const err = new Error(`Groq API error (${status}): ${message}`);
        err.statusCode = status;
        return err;
    }

    function _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    return { transcribe: transcribe };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = GroqService;
}
