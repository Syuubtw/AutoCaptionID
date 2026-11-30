/**
 * AutoCaptionID — Indonesian Text Post-Processor
 *
 * Fungsi utama:
 *   IndoProcessor.process(wordTimestamps, options) → segments[]
 *
 * Fitur:
 *   - Smart chunking berdasarkan maxWords, maxChars, dan jeda napas
 *   - Filter filler words Bahasa Indonesia
 *   - Preset gaya: santai, rapih, allcaps
 */

/* exported IndoProcessor */

var IndoProcessor = (function () {
    "use strict";

    // ========== Daftar Filler Words Bahasa Indonesia ==========
    var FILLER_WORDS = [
        "ee", "eee", "eeee", "eh", "ehh", "ehm",
        "em", "emm", "emh",
        "hmm", "hm", "hmm", "hmmm",
        "uh", "uhh", "uhm",
        "ah", "ahh",
        "anu", "anunya",
        "nah", // bisa filler, tapi juga connector — kita hapus hanya jika berdiri sendiri
        "ya", // terlalu umum, jangan dihapus secara default
    ];

    var FILLER_SET = {};
    FILLER_WORDS.forEach(function (w) {
        FILLER_SET[w.toLowerCase()] = true;
    });

    // ========== Breath Pause Threshold ==========
    var BREATH_PAUSE_SEC = 0.45; // Jeda > 0.45 detik = potong baris baru

    /**
     * Proses word timestamps menjadi segmen subtitle.
     *
     * @param {Array<{word: string, start: number, end: number}>} words
     * @param {Object} options
     * @param {number} options.maxWords     - Maks kata per baris (default: 7)
     * @param {number} options.maxChars     - Maks karakter per baris (default: 42)
     * @param {string} options.style        - "santai" | "rapih" | "allcaps"
     * @param {boolean} options.removeFiller - Hapus filler words
     * @returns {Array<{start: number, end: number, text: string}>}
     */
    function process(words, options) {
        var maxWords     = (options && options.maxWords)  || 7;
        var maxChars     = (options && options.maxChars)  || 42;
        var style        = (options && options.style)     || "santai";
        var removeFiller = options ? options.removeFiller !== false : true;

        // Step 1: Filter filler words (jika diaktifkan)
        var filtered = words;
        if (removeFiller) {
            filtered = words.filter(function (w) {
                return !FILLER_SET[w.word.toLowerCase().replace(/[.,!?;:]/g, "")];
            });
        }

        if (filtered.length === 0) {
            return [];
        }

        // Step 2: Smart chunking
        var segments = _smartChunk(filtered, maxWords, maxChars);

        // Step 3: Terapkan gaya bahasa
        segments = segments.map(function (seg) {
            seg.text = _applyStyle(seg.text, style);
            return seg;
        });

        return segments;
    }

    /**
     * Menggabungkan kata menjadi segmen berdasarkan batasan.
     */
    function _smartChunk(words, maxWords, maxChars) {
        var segments = [];
        var currentWords = [];
        var currentChars = 0;
        var segStart     = words[0].start;

        for (var i = 0; i < words.length; i++) {
            var word     = words[i];
            var wordText = word.word.trim();
            var wordLen  = wordText.length;

            // Cek apakah harus memulai baris baru
            var shouldBreak = false;

            // Alasan 1: Jeda napas dari kata sebelumnya
            if (i > 0) {
                var prevEnd = words[i - 1].end;
                if (word.start - prevEnd > BREATH_PAUSE_SEC) {
                    shouldBreak = true;
                }
            }

            // Alasan 2: Melebihi batas kata
            if (currentWords.length >= maxWords) {
                shouldBreak = true;
            }

            // Alasan 3: Melebihi batas karakter
            var projectedChars = currentChars + (currentWords.length > 0 ? 1 : 0) + wordLen;
            if (projectedChars > maxChars && currentWords.length > 0) {
                shouldBreak = true;
            }

            // Flush segmen saat ini jika perlu
            if (shouldBreak && currentWords.length > 0) {
                segments.push({
                    start: segStart,
                    end:   words[i - 1].end,
                    text:  currentWords.join(" "),
                });
                currentWords = [];
                currentChars = 0;
                segStart     = word.start;
            }

            currentWords.push(wordText);
            currentChars = currentWords.join(" ").length;
        }

        // Flush sisa kata terakhir
        if (currentWords.length > 0) {
            segments.push({
                start: segStart,
                end:   words[words.length - 1].end,
                text:  currentWords.join(" "),
            });
        }

        return segments;
    }

    /**
     * Menerapkan gaya penulisan ke teks segmen.
     */
    function _applyStyle(text, style) {
        switch (style) {
            case "allcaps":
                return text.toUpperCase();

            case "rapih":
                // Kapitalisasi huruf pertama & tambah titik di akhir jika belum ada
                var rapih = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
                if (!/[.!?]$/.test(rapih)) {
                    rapih += ".";
                }
                return rapih;

            case "santai":
            default:
                // Biarkan apa adanya (lowercase natural)
                return text;
        }
    }

    return { process: process };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = IndoProcessor;
}
