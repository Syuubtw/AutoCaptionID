/**
 * AutoCaptionID — Indonesian Text Post-Processor
 *
 * Fungsi utama:
 *   IndoProcessor.process(wordTimestamps, options) → segments[]
 *
 * Fitur:
 *   - Smart chunking: maxWords, maxChars, jeda napas, natural break
 *   - Filler word filter (60+ filler words Bahasa Indonesia)
 *   - Kamus normalisasi bahasa gaul
 *   - 3 preset gaya: santai, rapih, allcaps
 *   - Duplikat & noise removal
 */

/* exported IndoProcessor */

var IndoProcessor = (function () {
    "use strict";

    // ================================================================
    //  FILLER WORDS — kata yang sering muncul tapi tidak bermakna
    // ================================================================

    var FILLER_WORDS = [
        // Hesitation sounds
        "ee", "eee", "eeee", "eeeee",
        "eh", "ehh", "ehhh",
        "ehm", "ehem",
        "em", "emm", "emmm",
        "emh",
        "hm", "hmm", "hmmm", "hmmmm",
        "uh", "uhh", "uhhh",
        "uhm", "uhmm",
        "ah", "ahh", "ahhh",
        "oh",  // "oh" sebagai filler, bukan ekspresi
        "ugh",
        // Indonesian fillers
        "anu", "anunya", "anune",
        "itu", // as filler only — "itu itu itu"
        "tuh",
        "kan", // filler ketika berdiri sendiri
        "sih", // bisa filler kalau berdiri sendiri
        "kok",
        "dong",
        "deh",
        "loh", "lho",
        "nih",
        "gitu", "gituu",
        "gini",
        "yaa", "yaaa",
        "nah",
        "jadi", // sebagai filler di awal kalimat
        // Repeated confirmation sounds
        "oke", "okee", "okeee",
        "ya", "yak", "yap",
        "he", "hehe", "hehehe",
    ];

    // Filler words yang HANYA dihapus jika berdiri sendiri (bukan bagian frasa)
    var CONDITIONAL_FILLERS = [
        "kan", "sih", "kok", "dong", "deh", "loh", "lho", "nih",
        "gitu", "gini", "nah", "jadi", "itu", "tuh", "oh",
        "oke", "ya", "yak", "yap",
    ];

    var FILLER_SET = {};
    FILLER_WORDS.forEach(function (w) {
        FILLER_SET[w.toLowerCase()] = true;
    });

    var CONDITIONAL_SET = {};
    CONDITIONAL_FILLERS.forEach(function (w) {
        CONDITIONAL_SET[w.toLowerCase()] = true;
    });

    // ================================================================
    //  KAMUS NORMALISASI BAHASA GAUL → Standar (untuk mode "rapih")
    // ================================================================

    var GAUL_TO_STANDARD = {
        "gue":    "saya",
        "gw":     "saya",
        "gwa":    "saya",
        "gwe":    "saya",
        "lo":     "kamu",
        "lu":     "kamu",
        "loe":    "kamu",
        "elo":    "kamu",
        "nggak":  "tidak",
        "ngga":   "tidak",
        "gak":    "tidak",
        "ga":     "tidak",
        "kagak":  "tidak",
        "enggak": "tidak",
        "engga":  "tidak",
        "udah":   "sudah",
        "udh":    "sudah",
        "dah":    "sudah",
        "uda":    "sudah",
        "emang":  "memang",
        "emg":    "memang",
        "bgt":    "banget",
        "bngt":   "banget",
        "banget": "sekali",  // hanya di mode rapih
        "bener":  "benar",
        "denger": "dengar",
        "pinter": "pintar",
        "ntar":   "nanti",
        "tar":    "nanti",
        "gimana": "bagaimana",
        "kenapa": "mengapa",
        "kayak":  "seperti",
        "kek":    "seperti",
        "kyk":    "seperti",
        "sama":   "dengan",  // kontekstual
        "ama":    "dengan",
        "doang":  "saja",
        "doank":  "saja",
        "aja":    "saja",
        "aj":     "saja",
        "cuma":   "hanya",
        "cmn":    "hanya",
        "trus":   "terus",
        "trs":    "terus",
        "terus":  "lalu",    // mode rapih
        "abis":   "habis",
        "abis":   "setelah",
        "biar":   "agar",
        "bikin":  "membuat",
        "bilang": "mengatakan",
        "ngomong":"berbicara",
        "mikir":  "berpikir",
        "ngerti": "mengerti",
        "ngeliat":"melihat",
        "ngasih": "memberikan",
        "nyari":  "mencari",
        "nyoba":  "mencoba",
        "nanya":  "bertanya",
        "ngerjain":"mengerjakan",
        "ngelakuin":"melakukan",
        "pengen": "ingin",
        "pingin": "ingin",
        "pgn":    "ingin",
        "mau":    "ingin",
    };

    // ================================================================
    //  KONFIGURASI
    // ================================================================

    var BREATH_PAUSE_SEC = 0.45; // Jeda > 450ms = potong baris baru
    var MIN_SEGMENT_DURATION = 0.3; // Minimal 300ms per segmen

    // ================================================================
    //  MAIN: process()
    // ================================================================

    /**
     * Proses word timestamps menjadi segmen subtitle.
     *
     * @param {Array<{word: string, start: number, end: number}>} words
     * @param {Object}  options
     * @param {number}  options.maxWords     - Maks kata per baris (default: 7)
     * @param {number}  options.maxChars     - Maks karakter per baris (default: 42)
     * @param {string}  options.style        - "santai" | "rapih" | "allcaps"
     * @param {boolean} options.removeFiller - Hapus filler words (default: true)
     * @returns {Array<{start: number, end: number, text: string}>}
     */
    function process(words, options) {
        var maxWords     = (options && options.maxWords)  || 7;
        var maxChars     = (options && options.maxChars)  || 42;
        var style        = (options && options.style)     || "santai";
        var removeFiller = options ? options.removeFiller !== false : true;

        if (!words || words.length === 0) return [];

        // Step 1: Bersihkan input — hapus kata kosong & fix whitespace
        var cleaned = _cleanWords(words);
        if (cleaned.length === 0) return [];

        // Step 2: Hapus duplikat berurutan (artifact whisper)
        cleaned = _removeDuplicates(cleaned);

        // Step 3: Filter filler words
        if (removeFiller) {
            cleaned = _filterFillers(cleaned);
            if (cleaned.length === 0) return [];
        }

        // Step 4: Normalisasi bahasa gaul (hanya untuk mode "rapih")
        if (style === "rapih") {
            cleaned = _normalizeGaul(cleaned);
        }

        // Step 5: Smart chunking
        var segments = _smartChunk(cleaned, maxWords, maxChars);

        // Step 6: Terapkan gaya bahasa ke setiap segmen
        segments = segments.map(function (seg) {
            seg.text = _applyStyle(seg.text, style);
            return seg;
        });

        // Step 7: Merge segmen yang terlalu pendek
        segments = _mergeShortSegments(segments, MIN_SEGMENT_DURATION);

        return segments;
    }

    // ================================================================
    //  STEP 1: Clean Words
    // ================================================================

    function _cleanWords(words) {
        return words
            .map(function (w) {
                return {
                    word:  (w.word || "").trim().replace(/\s+/g, " "),
                    start: w.start || 0,
                    end:   w.end || 0,
                };
            })
            .filter(function (w) {
                return w.word.length > 0;
            });
    }

    // ================================================================
    //  STEP 2: Remove Consecutive Duplicates
    // ================================================================

    /**
     * Whisper kadang menghasilkan kata yang sama berulang.
     * Contoh: "saya saya saya pergi" → "saya pergi"
     * Hanya hapus jika kata sama muncul ≥3x berturut, atau 2x jika sangat pendek.
     */
    function _removeDuplicates(words) {
        if (words.length <= 1) return words;

        var result = [words[0]];

        for (var i = 1; i < words.length; i++) {
            var curr = words[i].word.toLowerCase();
            var prev = words[i - 1].word.toLowerCase();

            if (curr === prev) {
                // Cek apakah ada 3+ berturut
                var count = 1;
                for (var j = i; j < words.length && words[j].word.toLowerCase() === curr; j++) {
                    count++;
                }
                if (count >= 3) {
                    // Skip semua duplikat, simpan hanya 1
                    i = j - 1; // skip ke akhir duplikat
                    continue;
                }
                // 2 berturut — biarkan (bisa intentional: "jadi jadi" = emphasis)
            }

            result.push(words[i]);
        }

        return result;
    }

    // ================================================================
    //  STEP 3: Filter Filler Words
    // ================================================================

    function _filterFillers(words) {
        return words.filter(function (w, index) {
            var lower = w.word.toLowerCase().replace(/[.,!?;:'"]/g, "");

            // Selalu hapus hard fillers (hesitation sounds)
            if (FILLER_SET[lower] && !CONDITIONAL_SET[lower]) {
                return false;
            }

            // Conditional fillers: hapus hanya jika berdiri sendiri
            // (bukan bagian dari frasa seperti "kan bener", "sih menurutku")
            if (CONDITIONAL_SET[lower]) {
                // Jika kata pertama atau terakhir, hapus
                if (index === 0 || index === words.length - 1) return false;

                // Cek jeda — jika ada pause sebelum/sesudah, kemungkinan filler
                var prevEnd  = words[index - 1].end;
                var nextStart = (index < words.length - 1) ? words[index + 1].start : w.end;
                var gapBefore = w.start - prevEnd;
                var gapAfter  = nextStart - w.end;

                // Jika ada jeda signifikan di kedua sisi, hapus
                if (gapBefore > 0.3 && gapAfter > 0.3) return false;

                // Jika "jadi" di awal klausa (setelah pause panjang)
                if (lower === "jadi" && gapBefore > BREATH_PAUSE_SEC) return false;
            }

            return true;
        });
    }

    // ================================================================
    //  STEP 4: Normalize Gaul (Mode Rapih Only)
    // ================================================================

    function _normalizeGaul(words) {
        return words.map(function (w) {
            var lower = w.word.toLowerCase();
            if (GAUL_TO_STANDARD[lower]) {
                return {
                    word:  GAUL_TO_STANDARD[lower],
                    start: w.start,
                    end:   w.end,
                };
            }
            return w;
        });
    }

    // ================================================================
    //  STEP 5: Smart Chunking
    // ================================================================

    function _smartChunk(words, maxWords, maxChars) {
        var segments = [];
        var currentWords = [];
        var segStart     = words[0].start;

        for (var i = 0; i < words.length; i++) {
            var word     = words[i];
            var wordText = word.word;
            var shouldBreak = false;

            // ── Alasan 1: Jeda napas ──
            if (i > 0) {
                var gap = word.start - words[i - 1].end;
                if (gap > BREATH_PAUSE_SEC) {
                    shouldBreak = true;
                }
            }

            // ── Alasan 2: Batas kata ──
            if (currentWords.length >= maxWords) {
                shouldBreak = true;
            }

            // ── Alasan 3: Batas karakter ──
            var currentText = currentWords.map(function (cw) { return cw.word; }).join(" ");
            var projected   = currentText + (currentWords.length > 0 ? " " : "") + wordText;
            if (projected.length > maxChars && currentWords.length > 0) {
                shouldBreak = true;
            }

            // ── Alasan 4: Natural break setelah kata penghubung ──
            // Jika sudah ada 3+ kata dan kata saat ini adalah conjunction/preposition
            if (currentWords.length >= 3 && _isNaturalBreakBefore(wordText)) {
                // Hanya break jika baris sudah cukup panjang
                if (currentText.length > maxChars * 0.5) {
                    shouldBreak = true;
                }
            }

            // ── Flush segmen ──
            if (shouldBreak && currentWords.length > 0) {
                segments.push({
                    start: segStart,
                    end:   words[i - 1].end,
                    text:  currentWords.map(function (cw) { return cw.word; }).join(" "),
                });
                currentWords = [];
                segStart     = word.start;
            }

            currentWords.push(word);
        }

        // Flush sisa
        if (currentWords.length > 0) {
            segments.push({
                start: segStart,
                end:   words[words.length - 1].end,
                text:  currentWords.map(function (cw) { return cw.word; }).join(" "),
            });
        }

        return segments;
    }

    /**
     * Kata-kata yang sering menjadi awal klausa baru (natural break point).
     */
    var BREAK_WORDS = [
        "jadi", "karena", "soalnya", "makanya", "terus", "trus",
        "tapi", "cuma", "namun", "kalau", "kalo", "misalnya",
        "sebenarnya", "sebenernya", "pokoknya", "intinya",
        "yang", "dan", "atau", "sementara", "waktu",
        "kemudian", "selanjutnya", "akhirnya",
    ];

    var BREAK_SET = {};
    BREAK_WORDS.forEach(function (w) { BREAK_SET[w] = true; });

    function _isNaturalBreakBefore(word) {
        return BREAK_SET[word.toLowerCase()] || false;
    }

    // ================================================================
    //  STEP 6: Apply Style
    // ================================================================

    function _applyStyle(text, style) {
        switch (style) {
            case "allcaps":
                return text.toUpperCase();

            case "rapih":
                // Kapitalisasi huruf pertama
                var rapih = text.charAt(0).toUpperCase() + text.slice(1);
                // Tambah titik di akhir jika belum ada tanda baca
                if (!/[.!?…]$/.test(rapih)) {
                    rapih += ".";
                }
                return rapih;

            case "santai":
            default:
                // Lowercase natural — biarkan apa adanya
                return text;
        }
    }

    // ================================================================
    //  STEP 7: Merge Short Segments
    // ================================================================

    /**
     * Gabungkan segmen yang terlalu pendek (< minDuration) ke segmen sebelumnya.
     */
    function _mergeShortSegments(segments, minDuration) {
        if (segments.length <= 1) return segments;

        var merged = [segments[0]];

        for (var i = 1; i < segments.length; i++) {
            var seg  = segments[i];
            var prev = merged[merged.length - 1];
            var segDuration = seg.end - seg.start;

            // Gabung jika terlalu pendek DAN gabungan tidak melebihi batas wajar
            if (segDuration < minDuration && (prev.text + " " + seg.text).length < 60) {
                prev.text = prev.text + " " + seg.text;
                prev.end  = seg.end;
            } else {
                merged.push(seg);
            }
        }

        return merged;
    }

    // ================================================================
    //  PUBLIC API
    // ================================================================

    return {
        process: process,

        // Expose untuk testing
        _filterFillers:     _filterFillers,
        _smartChunk:        _smartChunk,
        _removeDuplicates:  _removeDuplicates,
        _normalizeGaul:     _normalizeGaul,
    };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = IndoProcessor;
}
