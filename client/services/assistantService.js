/**
 * AutoCaptionID — AI Editor Assistant Service
 * Menggunakan Gemini API untuk:
 *   1. Tutorial editing Premiere Pro step-by-step sesuai perintah
 *   2. Mengusulkan aksi/efek timeline yang bisa dieksekusi otomatis
 *   3. Mencari & merekomendasikan aset editing (SFX, B-Roll, Font)
 */

/* exported AssistantService */

var AssistantService = (function () {
    "use strict";

    var BASE_URL    = "https://generativelanguage.googleapis.com/v1beta/models";
    var MODEL       = "gemini-3.8-flash";
    var MAX_RETRIES = 2;

    var SUPPORTED_ACTIONS = [
        "flash_transition",
        "cross_dissolve",
        "fade_in",
        "fade_out",
        "zoom_in",
        "gaussian_blur",
        "black_and_white",
        "add_marker",
        "organize_bins"
    ];

    /**
     * Kirim pesan ke AI Assistant dengan konteks project Premiere Pro.
     *
     * @param {string} userMessage
     * @param {string} apiKey
     * @param {object} [projectContext] - Output dari getProjectContext()
     * @param {Array<{role:string, text:string}>} [history]
     * @returns {Promise<{reply:string, actions:Array, assets:Array}>}
     */
    async function ask(userMessage, apiKey, projectContext, history) {
        if (!userMessage || !userMessage.trim()) {
            throw new Error("Pesan tidak boleh kosong.");
        }

        const contextText = projectContext && projectContext.success
            ? `Konteks Project Premiere Pro saat ini:\n` +
              `- Sequence aktif: ${projectContext.sequenceName} (${projectContext.durationSec}s)\n` +
              `- Klip terpilih di timeline: ${projectContext.selectedCount} klip` +
              (projectContext.selectedClips && projectContext.selectedClips.length
                  ? " (" + projectContext.selectedClips.map(c => c.name).join(", ") + ")"
                  : "") + "\n" +
              `- Aset di root project: ${projectContext.projectAssets.video} video, ` +
              `${projectContext.projectAssets.audio} audio, ${projectContext.projectAssets.image} gambar, ` +
              `${projectContext.projectAssets.sequence} sequence.`
            : "Konteks Project: belum ada project/sequence terbaca.";

        const systemInstruction =
            "Kamu adalah AI Assistant senior untuk editor video di Adobe Premiere Pro (Bahasa Indonesia).\n" +
            "Tugasmu membantu editor dalam 3 hal:\n" +
            "1. Memberikan tutorial step-by-step yang jelas, praktis, dan akurat untuk efek/transisi/color grading/audio di Premiere Pro (termasuk angka setting yang disarankan).\n" +
            "2. Jika efek/aksi yang diminta cocok dengan daftar aksi otomatis yang tersedia, sertakan di field `actions` agar user bisa klik langsung.\n" +
            "3. Jika user mencari aset yang belum ada (SFX, musik, B-Roll, overlay, font), sertakan di field `assets` kata kunci pencarian spesifik.\n\n" +
            "DAFTAR AKSI OTOMATIS YANG TERSEDIA (gunakan HANYA `type` persis ini di `actions` jika relevan):\n" +
            "- flash_transition : Pasang transisi Flash / Dip to White di klip terpilih\n" +
            "- cross_dissolve   : Pasang transisi Cross Dissolve di klip terpilih\n" +
            "- fade_in          : Pasang animasi Fade In Opacity di awal klip terpilih\n" +
            "- fade_out         : Pasang animasi Fade Out Opacity di akhir klip terpilih\n" +
            "- zoom_in          : Pasang animasi Zoom In halus (+15%) pada klip terpilih\n" +
            "- gaussian_blur    : Tambahkan efek Gaussian Blur ke klip terpilih\n" +
            "- black_and_white  : Ubah klip terpilih jadi hitam putih (Black & White)\n" +
            "- add_marker       : Tambahkan Marker di posisi playhead saat ini\n" +
            "- organize_bins    : Rapikan aset di panel Project ke bin 01_Video, 02_Audio, 03_Images, 04_Sequences\n\n" +
            "SUMBER ASET YANG TERSEDIA (`source` di `assets`):\n" +
            "pixabay_sfx | mixkit | pexels | freesound | dafont | google_fonts\n\n" +
            "ATURAN OUTPUT:\n" +
            "- Output HANYA JSON valid sesuai skema.\n" +
            "- Field `reply`: tulis jawaban ringkas, terstruktur (pakai nomor/poin jika tutorial), bahasa santai tapi profesional.\n" +
            "- Jika user hanya bertanya tutorial umum tanpa meminta pasang efek atau cari aset, biarkan `actions` dan `assets` array kosong `[]`.\n" +
            "- Untuk efek kompleks seperti Flash custom pakai Adjustment Layer / Camera Shake / Velocity, tetap jelaskan langkah manualnya di `reply` (dan boleh tawarkan `flash_transition` jika relevan).\n\n" +
            contextText;

        const contents = [];
        if (Array.isArray(history)) {
            history.slice(-6).forEach(msg => {
                contents.push({
                    role: msg.role === "user" ? "user" : "model",
                    parts: [{ text: msg.text }],
                });
            });
        }
        contents.push({
            role: "user",
            parts: [{ text: userMessage.trim() }],
        });

        const requestBody = {
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: contents,
            generationConfig: {
                temperature: 0.4,
                responseMimeType: "application/json",
                responseSchema: {
                    type: "OBJECT",
                    properties: {
                        reply: { type: "STRING" },
                        actions: {
                            type: "ARRAY",
                            items: {
                                type: "OBJECT",
                                properties: {
                                    type:  { type: "STRING" },
                                    label: { type: "STRING" },
                                    note:  { type: "STRING" },
                                },
                                required: ["type", "label"],
                            },
                        },
                        assets: {
                            type: "ARRAY",
                            items: {
                                type: "OBJECT",
                                properties: {
                                    label:  { type: "STRING" },
                                    query:  { type: "STRING" },
                                    source: { type: "STRING" },
                                },
                                required: ["label", "query", "source"],
                            },
                        },
                    },
                    required: ["reply", "actions", "assets"],
                },
            },
        };

        const rawJson = await _callWithFallback(apiKey, requestBody);
        return _normalizeResponse(rawJson);
    }

    function buildAssetUrl(asset) {
        const q = encodeURIComponent((asset && asset.query) || "");
        switch (asset && asset.source) {
            case "pixabay_sfx":  return `https://pixabay.com/sound-effects/search/${q}/`;
            case "mixkit":       return `https://mixkit.co/free-stock-video/${q}/`;
            case "pexels":       return `https://www.pexels.com/search/videos/${q}/`;
            case "freesound":    return `https://freesound.org/search/?q=${q}`;
            case "dafont":       return `https://www.dafont.com/search.php?q=${q}`;
            case "google_fonts": return `https://fonts.google.com/?query=${q}`;
            default:             return `https://pixabay.com/sound-effects/search/${q}/`;
        }
    }

    async function _callWithFallback(apiKey, requestBody) {
        try {
            return await _requestModel(MODEL, apiKey, requestBody);
        } catch (primaryErr) {
            const code = primaryErr.statusCode;
            if (code !== 503 && code !== 404 && code !== 429) {
                throw primaryErr;
            }
            const fallbacks = await _listFallbackModels(apiKey, MODEL);
            let lastError = primaryErr;
            for (const fbModel of fallbacks) {
                try {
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

                if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
                    await new Promise(r => setTimeout(r, 2500 * attempt));
                    continue;
                }

                if (!response.ok) {
                    const errText = await response.text();
                    let msg = `Gemini API error (${response.status})`;
                    try {
                        const parsed = JSON.parse(errText);
                        if (parsed.error && parsed.error.message) msg = `Gemini API error (${response.status}): ${parsed.error.message}`;
                    } catch (_) {}
                    const err = new Error(msg);
                    err.statusCode = response.status;
                    throw err;
                }

                return await response.json();
            } catch (err) {
                lastError = err;
                if (err.statusCode && err.statusCode < 500 && err.statusCode !== 429) throw err;
                if (attempt < MAX_RETRIES) await new Promise(r => setTimeout(r, 2500 * attempt));
            }
        }
        throw lastError || new Error("AssistantService gagal menghubungi Gemini.");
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

    function _normalizeResponse(data) {
        let text = "";
        try {
            text = data.candidates[0].content.parts[0].text || "";
        } catch (_) {
            throw new Error("Respons AI kosong.");
        }

        const cleaned = text.replace(/^\uFEFF/, "").replace(/```json\s*/gi, "").replace(/```/g, "").trim();
        let parsed;
        try {
            parsed = JSON.parse(cleaned);
        } catch (_) {
            return { reply: cleaned, actions: [], assets: [] };
        }

        const actions = Array.isArray(parsed.actions)
            ? parsed.actions.filter(a => a && SUPPORTED_ACTIONS.includes(a.type))
            : [];
        const assets = Array.isArray(parsed.assets)
            ? parsed.assets.filter(a => a && a.query && a.label)
            : [];

        return {
            reply: parsed.reply || "Tidak ada respons.",
            actions: actions,
            assets: assets,
        };
    }

    return {
        ask: ask,
        buildAssetUrl: buildAssetUrl,
        SUPPORTED_ACTIONS: SUPPORTED_ACTIONS,
    };

})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = AssistantService;
}
