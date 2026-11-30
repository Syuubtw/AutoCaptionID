/**
 * AutoCaptionID — Google Gemini Service
 * Mengirim audio ke Gemini 2.5 Flash API dan mengembalikan
 * array word-level timestamps yang sudah dinormalisasi.
 *
 * Output: [{ word: string, start: number, end: number }, ...]
 */

/* exported GeminiService */

var GeminiService = (function () {
    "use strict";

    var BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
    var MODEL    = "gemini-2.5-flash";

    /**
     * Mentranskripsi file audio menggunakan Google Gemini API.
     *
     * @param {string} audioPath     - Path absolut ke file audio
     * @param {string} apiKey        - Google AI Studio API key
     * @param {string} [customPrompt] - Konteks opsional
     * @returns {Promise<Array<{word: string, start: number, end: number}>>}
     */
    async function transcribe(audioPath, apiKey, customPrompt) {
        const fs   = require("fs");
        const path = require("path");

        // Baca audio sebagai base64
        const audioBuffer = fs.readFileSync(audioPath);
        const base64Audio = audioBuffer.toString("base64");
        const fileName    = path.basename(audioPath);
        const mimeType    = fileName.endsWith(".wav") ? "audio/wav" : "audio/mpeg";

        // Cek ukuran (Gemini 2.5 Flash limit ~20MB inline)
        const fileSizeMB = audioBuffer.length / (1024 * 1024);
        if (fileSizeMB > 20) {
            throw new Error(
                `File audio terlalu besar (${fileSizeMB.toFixed(1)} MB) untuk Gemini inline upload. ` +
                `Gunakan mode In-to-Out untuk membagi audio per bagian.`
            );
        }

        // Susun prompt transkripsi
        var systemPrompt =
            "Kamu adalah mesin transkripsi audio Bahasa Indonesia yang sangat akurat. " +
            "Tugasmu: dengarkan audio, lalu hasilkan transkrip dengan word-level timestamps.\n\n" +
            "ATURAN:\n" +
            "1. Output HARUS berupa JSON array saja, tanpa teks lain.\n" +
            "2. Setiap elemen: { \"word\": \"kata\", \"start\": 0.00, \"end\": 0.00 }\n" +
            "3. Timestamps dalam detik (float, presisi 2 desimal).\n" +
            "4. Pertahankan bahasa gaul/slang Indonesia apa adanya.\n" +
            "5. Jangan tambahkan tanda baca.\n";

        if (customPrompt) {
            systemPrompt += "\nKonteks tambahan dari user: " + customPrompt + "\n";
        }

        // Build request body
        var requestBody = {
            contents: [
                {
                    parts: [
                        {
                            inline_data: {
                                mime_type: mimeType,
                                data: base64Audio,
                            },
                        },
                        {
                            text: systemPrompt,
                        },
                    ],
                },
            ],
            generationConfig: {
                temperature: 0.1,
                responseMimeType: "application/json",
            },
        };

        var endpoint = `${BASE_URL}/${MODEL}:generateContent?key=${apiKey}`;

        var response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            var errText = await response.text();
            var errMsg;
            try {
                var errObj = JSON.parse(errText);
                errMsg = errObj.error?.message || errText;
            } catch (_) {
                errMsg = errText;
            }
            throw new Error("Gemini API error (" + response.status + "): " + errMsg);
        }

        var data = await response.json();

        // Ekstrak teks respons dari Gemini
        var responseText = "";
        try {
            responseText = data.candidates[0].content.parts[0].text;
        } catch (e) {
            throw new Error("Gemini API mengembalikan format respons yang tidak diharapkan.");
        }

        // Parse JSON dari respons
        var words;
        try {
            // Bersihkan markdown code fence jika ada
            var cleaned = responseText.trim();
            if (cleaned.startsWith("```")) {
                cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
            }
            words = JSON.parse(cleaned);
        } catch (e) {
            throw new Error(
                "Gagal mem-parse JSON dari Gemini. Respons: " +
                responseText.substring(0, 200)
            );
        }

        if (!Array.isArray(words) || words.length === 0) {
            throw new Error("Gemini tidak menghasilkan word timestamps yang valid.");
        }

        // Normalisasi
        return words.map(function (w) {
            return {
                word:  String(w.word || "").trim(),
                start: parseFloat(w.start) || 0,
                end:   parseFloat(w.end)   || 0,
            };
        });
    }

    return { transcribe: transcribe };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = GeminiService;
}
