/**
 * AutoCaptionID — Groq Whisper Service
 * Mengirim audio ke Groq API (whisper-large-v3-turbo) dan mengembalikan
 * array word-level timestamps yang sudah dinormalisasi.
 *
 * Output: [{ word: string, start: number, end: number }, ...]
 */

/* global module */
/* exported GroqService */

var GroqService = (function () {
    "use strict";

    var ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";

    /**
     * Mentranskripsi file audio menggunakan Groq API.
     * Memanfaatkan Node.js `fs` (tersedia lewat --mixed-context CEP).
     *
     * @param {string} audioPath - Path absolut ke file audio (.mp3/.wav)
     * @param {string} apiKey    - Groq API key (gsk_...)
     * @param {string} [customPrompt] - Kata khusus / konteks opsional
     * @returns {Promise<Array<{word: string, start: number, end: number}>>}
     */
    async function transcribe(audioPath, apiKey, customPrompt) {
        const fs   = require("fs");
        const path = require("path");

        // Baca file audio
        const audioBuffer = fs.readFileSync(audioPath);
        const fileName    = path.basename(audioPath);
        const mimeType    = fileName.endsWith(".wav") ? "audio/wav" : "audio/mpeg";

        // Cek ukuran file (Groq limit: 25 MB)
        const fileSizeMB = audioBuffer.length / (1024 * 1024);
        if (fileSizeMB > 25) {
            throw new Error(
                `File audio terlalu besar (${fileSizeMB.toFixed(1)} MB). ` +
                `Groq API mendukung maksimal 25 MB. ` +
                `Gunakan mode In-to-Out untuk membagi audio per bagian.`
            );
        }

        // Build multipart/form-data secara manual (Node.js native)
        const boundary = "----AutoCaptionBoundary" + Date.now();
        const CRLF = "\r\n";

        // Form fields
        const fields = {
            model:                   "whisper-large-v3-turbo",
            language:                "id",
            response_format:         "verbose_json",
            timestamp_granularities: "word",
        };

        if (customPrompt) {
            fields.prompt = customPrompt;
        }

        // Susun body
        let preFileBody = "";
        for (const key in fields) {
            preFileBody += `--${boundary}${CRLF}`;
            preFileBody += `Content-Disposition: form-data; name="${key}"${CRLF}${CRLF}`;
            preFileBody += `${fields[key]}${CRLF}`;
        }

        // File part header
        preFileBody += `--${boundary}${CRLF}`;
        preFileBody += `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}`;
        preFileBody += `Content-Type: ${mimeType}${CRLF}${CRLF}`;

        const postFileBody = `${CRLF}--${boundary}--${CRLF}`;

        // Gabungkan buffer
        const preBuffer  = Buffer.from(preFileBody, "utf-8");
        const postBuffer = Buffer.from(postFileBody, "utf-8");
        const body = Buffer.concat([preBuffer, audioBuffer, postBuffer]);

        // Kirim request
        const response = await fetch(ENDPOINT, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type":  `multipart/form-data; boundary=${boundary}`,
            },
            body: body,
        });

        if (!response.ok) {
            const errText = await response.text();
            let errMsg;
            try {
                const errObj = JSON.parse(errText);
                errMsg = errObj.error?.message || errText;
            } catch (_) {
                errMsg = errText;
            }
            throw new Error(`Groq API error (${response.status}): ${errMsg}`);
        }

        const data = await response.json();

        // Normalisasi output ke format internal: [{ word, start, end }]
        if (!data.words || !Array.isArray(data.words)) {
            // Fallback: coba parsing dari segments jika words tidak tersedia
            if (data.segments && Array.isArray(data.segments)) {
                return _flattenSegments(data.segments);
            }
            throw new Error("Groq API tidak mengembalikan word-level timestamps.");
        }

        return data.words.map(function (w) {
            return {
                word:  w.word.trim(),
                start: w.start,
                end:   w.end,
            };
        });
    }

    /**
     * Fallback: mengekstrak kata dari segments jika word-level tidak ada
     */
    function _flattenSegments(segments) {
        var words = [];
        segments.forEach(function (seg) {
            if (seg.words && Array.isArray(seg.words)) {
                seg.words.forEach(function (w) {
                    words.push({
                        word:  w.word.trim(),
                        start: w.start,
                        end:   w.end,
                    });
                });
            }
        });
        return words;
    }

    return { transcribe: transcribe };
})();

// CommonJS export untuk testing
if (typeof module !== "undefined" && module.exports) {
    module.exports = GroqService;
}
