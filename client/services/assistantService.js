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
    var MODEL       = "gemini-3.5-flash-lite";
    var TIMEOUT_MS  = 20000; // 20 detik batas tunggu per request

    var SUPPORTED_ACTIONS = [
        "flash_transition",
        "cross_dissolve",
        "fade_in",
        "fade_out",
        "zoom_in",
        "gaussian_blur",
        "black_and_white",
        "add_marker",
        "organize_bins",
        "apply_video_effect",
        "apply_video_transition",
        "apply_audio_effect",
        "transition_interval",
        "markers_interval",
        "razor_at",
        "set_in_out",
        "save_project"
    ];

    /**
     * Kirim pesan ke AI Assistant:
     *   Tahap 1: Search internet (Google Search Grounding) untuk memahami cara buat efek/aset.
     *   Tahap 2: Susun tutorial + daftar aksi eksekusi sesuai efek yang tersedia di Premiere Pro.
     *
     * @param {string} userMessage
     * @param {string} apiKey
     * @param {object} [projectContext] - Output dari getProjectContext()
     * @param {Array<{role:string, text:string}>} [history]
     * @param {object} [availableEffects] - Output dari getAvailableEffects()
     * @param {function} [onPhase] - Callback status fase ("search" | "plan")
     * @param {{mimeType:string, base64:string}} [imageAttachment] - Gambar referensi opsional
     * @returns {Promise<{reply:string, actions:Array, assets:Array, sources:Array}>}
     */
    async function ask(userMessage, apiKey, projectContext, history, availableEffects, onPhase, imageAttachment) {
        const hasImage = !!(imageAttachment && imageAttachment.base64);
        if ((!userMessage || !userMessage.trim()) && !hasImage) {
            throw new Error("Pesan atau gambar tidak boleh kosong.");
        }

        const cleanMsg = (userMessage || "").trim() || "Analisis gambar referensi ini dan jelaskan cara membuat efek/tampilannya di Premiere Pro.";

        // ── Tahap 1: Search internet terlebih dahulu untuk memahami efek/teknik yang diminta ──
        const isGreetingOnly = /^(halo|hai|hi|oke|ok|siap|makasih|terima kasih|thanks)[\s!.]*$/i.test(cleanMsg);
        const needsWebSearch = !isGreetingOnly;

        let searchRes = { summary: "", sources: [] };
        if (needsWebSearch) {
            if (typeof onPhase === "function") onPhase("search");
            searchRes = await _searchWebWithGemini(cleanMsg, apiKey, imageAttachment);
        }

        // ── Tahap 2: Rancang jawaban & eksekusi berdasarkan hasil search + efek Premiere ──
        if (typeof onPhase === "function") onPhase("plan");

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

        let effectsText = "";
        if (availableEffects && availableEffects.success) {
            effectsText =
                "\nDAFTAR EFEK & TRANSISI YANG TERPASANG DI PREMIERE PRO USER:\n" +
                `- Video Effects: ${(availableEffects.videoEffects || []).join(", ")}\n` +
                `- Video Transitions: ${(availableEffects.videoTransitions || []).join(", ")}\n` +
                `- Audio Effects: ${(availableEffects.audioEffects || []).join(", ")}\n`;
        }

        const researchBlock = searchRes.summary
            ? `\nHASIL PENCARIAN INTERNET TERBARU:\n${searchRes.summary}\n`
            : "";

        const systemInstruction =
            "Kamu adalah AI Assistant senior untuk editor video di Adobe Premiere Pro (Bahasa Indonesia).\n" +
            "Alur kerjamu:\n" +
            "1. Gunakan HASIL PENCARIAN INTERNET TERBARU (jika ada) dan pengetahuan editing Premiere Pro untuk memahami teknik/efek yang diminta user.\n" +
            "2. Berikan tutorial step-by-step yang jelas, praktis, dan akurat (termasuk angka setting yang disarankan).\n" +
            "3. Pilih efek/transisi dari DAFTAR EFEK & TRANSISI YANG TERPASANG DI PREMIERE PRO USER (atau aksi preset) ke dalam `actions` agar user bisa langsung mengeksekusinya ke klip terpilih.\n" +
            "4. Jika user butuh SFX/B-Roll/Overlay/Font tambahan, sertakan di `assets`.\n\n" +
            "DAFTAR AKSI OTOMATIS YANG TERSEDIA (`type` di `actions`):\n" +
            "- apply_video_effect     : Pasang Video Effect apa saja dari daftar Premiere user. WAJIB isi `note` dengan NAMA PERSIS efek, dan SERTAKAN parameter slider setelah tanda `|` agar langsung terlihat hasilnya! Format: `NamaEfek|Prop1=Angka,Prop2=Angka`.\n" +
            "                           Contoh Lumetri Color: `Lumetri Color|Exposure=0.2,Contrast=25,Highlights=-20,Shadows=15,Temperature=-10,Saturation=112`\n" +
            "                           Contoh Gaussian Blur: `Gaussian Blur|Blurriness=30`\n" +
            "                           Contoh Sharpen: `Sharpen|Sharpen Amount=25`\n" +
            "- apply_video_transition : Pasang Video Transition apa saja dari daftar Premiere user. WAJIB isi `note` dengan NAMA PERSIS transisi di daftar (misal: \"Dip to White\", \"Dip to Black\", \"Slide\", \"Push\", \"Cross Zoom\")\n" +
            "- transition_interval    : Pasang Flash Overlay di Track V2 (untuk Flash/Dip to White) ATAU potong + pasang transisi setiap N detik di seluruh timeline! WAJIB dipakai jika user minta transisi/flash berulang seperti 'per 10 detik', 'setiap 10 detik', 'tiap 5 detik'. Format `note`: `Detik|NamaTransisi`, contoh: `10|Dip to White` atau `5|Cross Dissolve`\n" +
            "- markers_interval       : Pasang marker berulang setiap N detik di seluruh timeline. Format `note`: `Detik|NamaMarker`, contoh: `10|Flash`\n" +
            "- razor_at               : Potong klip di detik tertentu pada timeline. Format `note`: daftar detik dipisah koma, contoh: `5,15` atau `12.5`\n" +
            "- set_in_out             : Atur In-Point dan Out-Point pada sequence aktif. Format `note`: `inSec,outSec`, contoh: `5,20`\n" +
            "- save_project           : Simpan project Premiere Pro saat ini\n" +
            "- apply_audio_effect     : Pasang Audio Effect dari daftar Premiere user. WAJIB isi `note` dengan NAMA PERSIS efek audio\n" +
            "- flash_transition       : Shortcut Flash / Dip to White di klip terpilih\n" +
            "- cross_dissolve         : Shortcut Cross Dissolve di klip terpilih\n" +
            "- fade_in / fade_out     : Animasi keyframe Opacity\n" +
            "- zoom_in                : Animasi keyframe Scale +15%\n" +
            "- gaussian_blur          : Efek Gaussian Blur\n" +
            "- black_and_white        : Efek Black & White\n" +
            "- add_marker             : Pasang Marker di playhead\n" +
            "- organize_bins          : Rapikan aset ke folder bin\n\n" +
            "SUMBER ASET (`source` di `assets`):\n" +
            "pixabay_sfx | mixkit | pexels | freesound | dafont | google_fonts\n\n" +
            "ATURAN PENTING:\n" +
            "- Output HANYA JSON valid sesuai skema.\n" +
            "- Selalu jelaskan terlebih dahulu apa efek yang diminta user (dari HASIL PENCARIAN INTERNET TERBARU).\n" +
            "- JIKA efek yang diminta TIDAK ADA nama persisnya di DAFTAR EFEK PREMIERE USER (contoh: 'Radial Blur' tidak ada di Premiere bawaan), KATAKAN JUJUR bahwa efek itu tidak ada bawaan, JANGAN asal mengganti dengan efek yang jauh berbeda (seperti Gaussian Blur untuk Radial Blur).\n" +
            "- Sebaliknya, BERIKAN 2–4 PILIHAN alternatif terdekat yang ada di daftar Premiere user (misal untuk Radial/Zoom Blur: `Transform` dengan Shutter Angle, `Directional Blur`, `Camera Blur`, atau `Lens Distortion`) sebagai beberapa tombol di `actions` agar user bisa memilih sendiri!\n" +
            "- Untuk `apply_video_effect` / `apply_video_transition` / `apply_audio_effect`, `note` HARUS memakai NAMA PERSIS yang ada di daftar Premiere user.\n" +
            "- JIKA user menyebut interval waktu ('per 10 detik', 'setiap 5 detik'), JANGAN pakai `flash_transition` atau `add_marker` tunggal — WAJIB pakai `transition_interval` atau `markers_interval`.\n\n" +
            "CONTOH PEMETAAN WAJIB (IKUTI POLA INI):\n" +
            "1) User: \"buatkan flash transition per 10 detik\"\n" +
            "   actions: [{ \"type\": \"transition_interval\", \"label\": \"Pasang Flash Overlay per 10 Detik (Track V2)\", \"note\": \"10|Dip to White\" }]\n" +
            "2) User: \"buatkan efek radial blur\"\n" +
            "   reply: Jelaskan Premiere tidak punya efek 'Radial Blur' bawaan (adanya di After Effects), lalu tawarkan alternatif terdekat.\n" +
            "   actions: [\n" +
            "     { \"type\": \"apply_video_effect\", \"label\": \"Pakai Transform (Zoom/Spin Blur)\", \"note\": \"Transform\" },\n" +
            "     { \"type\": \"apply_video_effect\", \"label\": \"Pakai Directional Blur\", \"note\": \"Directional Blur|Blur Length=25\" },\n" +
            "     { \"type\": \"apply_video_effect\", \"label\": \"Pakai Camera Blur\", \"note\": \"Camera Blur|Percent Blur=15\" }\n" +
            "   ]\n" +
            "3) User: \"color grading cinematic\"\n" +
            "   actions: [{ \"type\": \"apply_video_effect\", \"label\": \"Terapkan Lumetri Color Cinematic\", \"note\": \"Lumetri Color|Exposure=0.1,Contrast=22,Highlights=-20,Shadows=15,Temperature=-8,Saturation=112\" }]\n" +
            "4) User: \"potong klip di detik 5 dan 12\"\n" +
            "   actions: [{ \"type\": \"razor_at\", \"label\": \"Potong di Detik 5 & 12\", \"note\": \"5,12\" }]\n\n" +
            contextText + effectsText + researchBlock;

        const contents = [];
        if (Array.isArray(history)) {
            history.slice(-6).forEach(msg => {
                contents.push({
                    role: msg.role === "user" ? "user" : "model",
                    parts: [{ text: msg.text }],
                });
            });
        }
        const userParts = [];
        if (hasImage) {
            userParts.push({
                inline_data: {
                    mime_type: imageAttachment.mimeType || "image/png",
                    data: imageAttachment.base64,
                },
            });
        }
        userParts.push({ text: cleanMsg });

        contents.push({
            role: "user",
            parts: userParts,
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
        const normalized = _normalizeResponse(rawJson);
        normalized.sources = searchRes.sources || [];
        return normalized;
    }

    /**
     * Tahap 1: Cari cara/referensi di internet menggunakan Google Search Grounding Gemini.
     * Jika tidak didukung / gagal, mengembalikan summary kosong agar Tahap 2 tetap jalan.
     */
    async function _searchWebWithGemini(query, apiKey, imageAttachment) {
        try {
            const parts = [];
            if (imageAttachment && imageAttachment.base64) {
                parts.push({
                    inline_data: {
                        mime_type: imageAttachment.mimeType || "image/png",
                        data: imageAttachment.base64,
                    },
                });
            }
            parts.push({
                text: "Cari di internet cara membuat atau menerapkan teknik editing Adobe Premiere Pro berikut, " +
                      "beserta nama efek/transisi bawaan Premiere dan angka setting yang umum dipakai editor:\n" + query
            });

            const searchBody = {
                contents: [{
                    role: "user",
                    parts: parts
                }],
                tools: [{ google_search: {} }],
                generationConfig: { temperature: 0.2 }
            };

            const data = await _callWithFallback(apiKey, searchBody);
            const candidate = data && data.candidates && data.candidates[0];
            const summary = candidate && candidate.content && candidate.content.parts
                ? candidate.content.parts.map(p => p.text || "").join("\n").trim()
                : "";

            const sources = [];
            try {
                const chunks = candidate.groundingMetadata.groundingChunks || [];
                chunks.forEach(ch => {
                    if (ch.web && ch.web.uri) {
                        sources.push({ title: ch.web.title || ch.web.uri, url: ch.web.uri });
                    }
                });
            } catch (_) {}

            return { summary: summary, sources: sources.slice(0, 4) };
        } catch (err) {
            console.warn("[AssistantService] Web search skipped:", err.message);
            return { summary: "", sources: [] };
        }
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
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
            const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestBody),
                signal: controller.signal,
            });
            clearTimeout(timer);

            if (!response.ok) {
                const errText = await response.text();
                let msg = `Gemini API error (${response.status})`;
                try {
                    const parsed = JSON.parse(errText);
                    if (parsed.error && parsed.error.message) {
                        msg = `Gemini API error (${response.status}): ${parsed.error.message}`;
                    }
                } catch (_) {}
                const err = new Error(msg);
                err.statusCode = response.status;
                throw err;
            }

            return await response.json();
        } catch (err) {
            clearTimeout(timer);
            if (err.name === "AbortError") {
                const tErr = new Error(`Timeout (>20s) pada ${modelName}.`);
                tErr.statusCode = 504;
                throw tErr;
            }
            throw err;
        }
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
                if (name.includes("lite")) s += 5;
                if (/gemini-3/.test(name)) s += 20;
                if (/gemini-2\.0|gemini-2\.5/.test(name)) s -= 10;
                return s;
            };
            models.sort((a, b) => score(b) - score(a));
            return models.slice(0, 3);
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
