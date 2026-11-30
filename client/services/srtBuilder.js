/**
 * AutoCaptionID — SRT File Builder
 *
 * Konversi array segmen subtitle menjadi format .srt standar.
 *
 * Format SRT:
 *   1
 *   00:00:01,250 --> 00:00:02,800
 *   Teks subtitle di sini
 *
 * Fitur:
 *   - Format waktu presisi milidetik (HH:MM:SS,mmm)
 *   - Validasi & sanitasi segmen
 *   - Minimum gap antar-subtitle (50ms) untuk mencegah overlap
 *   - Support multi-line text per segmen
 *   - Build dari segments atau dari raw {start, end, text}
 */

/* exported SrtBuilder */

var SrtBuilder = (function () {
    "use strict";

    var MIN_GAP_MS = 50;  // Minimum 50ms gap antar subtitle
    var MIN_DURATION_MS = 200; // Minimum 200ms durasi per subtitle

    /**
     * Membangun konten file .srt dari array segmen.
     *
     * @param {Array<{index: number, start: number, end: number, text: string}>} segments
     * @returns {string} Konten file .srt yang siap disimpan (UTF-8, \n line endings)
     */
    function build(segments) {
        if (!segments || segments.length === 0) {
            return "";
        }

        // Sanitasi & validasi
        var validated = _validateSegments(segments);

        // Pastikan tidak ada overlap
        validated = _fixOverlaps(validated);

        var lines = [];
        var counter = 1;

        for (var i = 0; i < validated.length; i++) {
            var seg = validated[i];

            // Skip segmen kosong
            if (!seg.text || seg.text.trim().length === 0) continue;

            lines.push(String(counter));
            lines.push(formatTime(seg.start) + " --> " + formatTime(seg.end));

            // Support multi-line: split di newline jika ada
            var textLines = seg.text.split(/\n/);
            for (var j = 0; j < textLines.length; j++) {
                lines.push(textLines[j].trim());
            }

            lines.push(""); // Baris kosong pemisah
            counter++;
        }

        // SRT harus diakhiri newline
        var content = lines.join("\n");
        if (content.length > 0 && !content.endsWith("\n")) {
            content += "\n";
        }

        return content;
    }

    /**
     * Build dari array sederhana tanpa index.
     * Otomatis menambahkan index berurutan.
     *
     * @param {Array<{start: number, end: number, text: string}>} segments
     * @param {number} [startOffset=0] - Tambahkan offset ke semua timestamps
     * @returns {string}
     */
    function buildFromRaw(segments, startOffset) {
        var offset = startOffset || 0;
        var indexed = segments.map(function (seg, i) {
            return {
                index: i + 1,
                start: seg.start + offset,
                end:   seg.end + offset,
                text:  seg.text,
            };
        });
        return build(indexed);
    }

    /**
     * Mengubah detik (float) menjadi format waktu SRT: HH:MM:SS,mmm
     *
     * @param {number} seconds - Waktu dalam detik (misal: 125.47)
     * @returns {string} Format "00:02:05,470"
     */
    function formatTime(seconds) {
        if (typeof seconds !== "number" || isNaN(seconds)) seconds = 0;
        if (seconds < 0) seconds = 0;

        var totalMs = Math.round(seconds * 1000);
        var ms  = totalMs % 1000;
        var sec = Math.floor(totalMs / 1000) % 60;
        var min = Math.floor(totalMs / 60000) % 60;
        var hr  = Math.floor(totalMs / 3600000);

        return (
            _pad(hr, 2)  + ":" +
            _pad(min, 2) + ":" +
            _pad(sec, 2) + "," +
            _pad(ms, 3)
        );
    }

    /**
     * Parse format waktu SRT kembali ke detik.
     *
     * @param {string} timeStr - "00:02:05,470"
     * @returns {number} 125.47
     */
    function parseTime(timeStr) {
        if (!timeStr || typeof timeStr !== "string") return 0;

        // Format: HH:MM:SS,mmm atau HH:MM:SS.mmm
        var parts = timeStr.trim().replace(",", ".").split(":");
        if (parts.length !== 3) return 0;

        var hr  = parseInt(parts[0], 10) || 0;
        var min = parseInt(parts[1], 10) || 0;
        var sec = parseFloat(parts[2])   || 0;

        return hr * 3600 + min * 60 + sec;
    }

    /**
     * Validasi konten SRT — cek format dasar.
     *
     * @param {string} srtContent - Konten file .srt
     * @returns {{valid: boolean, errors: string[], subtitleCount: number}}
     */
    function validate(srtContent) {
        var errors = [];
        var count  = 0;

        if (!srtContent || typeof srtContent !== "string" || srtContent.trim().length === 0) {
            return { valid: false, errors: ["File SRT kosong."], subtitleCount: 0 };
        }

        // Split per blok (dipisahkan oleh baris kosong)
        var blocks = srtContent.trim().split(/\n\s*\n/);

        for (var i = 0; i < blocks.length; i++) {
            var lines = blocks[i].trim().split("\n");
            if (lines.length < 3) {
                errors.push("Blok #" + (i + 1) + ": kurang dari 3 baris.");
                continue;
            }

            // Baris 1: index (angka)
            var idx = parseInt(lines[0].trim(), 10);
            if (isNaN(idx)) {
                errors.push("Blok #" + (i + 1) + ": index bukan angka (" + lines[0] + ").");
            }

            // Baris 2: timestamp "HH:MM:SS,mmm --> HH:MM:SS,mmm"
            var tsLine = lines[1].trim();
            var tsMatch = tsLine.match(
                /^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})$/
            );
            if (!tsMatch) {
                errors.push("Blok #" + (i + 1) + ": format timestamp salah (" + tsLine + ").");
            } else {
                var start = parseTime(tsMatch[1]);
                var end   = parseTime(tsMatch[2]);
                if (end <= start) {
                    errors.push(
                        "Blok #" + (i + 1) + ": end time ≤ start time (" + tsLine + ")."
                    );
                }
            }

            // Baris 3+: teks (tidak boleh kosong)
            var text = lines.slice(2).join(" ").trim();
            if (text.length === 0) {
                errors.push("Blok #" + (i + 1) + ": teks subtitle kosong.");
            }

            count++;
        }

        return {
            valid:         errors.length === 0,
            errors:        errors,
            subtitleCount: count,
        };
    }

    // ── Internal helpers ──

    function _validateSegments(segments) {
        return segments
            .filter(function (seg) {
                // Harus punya text, start, end
                return seg.text && seg.text.trim().length > 0 &&
                       typeof seg.start === "number" &&
                       typeof seg.end === "number";
            })
            .map(function (seg) {
                var start = Math.max(0, seg.start);
                var end   = seg.end;

                // Pastikan end > start (minimum duration)
                if (end <= start) {
                    end = start + MIN_DURATION_MS / 1000;
                }

                return {
                    index: seg.index,
                    start: start,
                    end:   end,
                    text:  seg.text.trim(),
                };
            })
            // Sort berdasarkan start time
            .sort(function (a, b) {
                return a.start - b.start;
            });
    }

    function _fixOverlaps(segments) {
        for (var i = 0; i < segments.length - 1; i++) {
            var current = segments[i];
            var next    = segments[i + 1];

            // Jika current.end tumpang tindih dengan next.start
            var gapMs = (next.start - current.end) * 1000;
            if (gapMs < MIN_GAP_MS) {
                // Mundurkan current.end agar ada gap
                current.end = next.start - MIN_GAP_MS / 1000;

                // Pastikan current masih valid
                if (current.end <= current.start) {
                    current.end = current.start + MIN_DURATION_MS / 1000;
                }
            }
        }
        return segments;
    }

    function _pad(num, digits) {
        var s = String(num);
        while (s.length < digits) s = "0" + s;
        return s;
    }

    // ================================================================
    //  PUBLIC API
    // ================================================================

    return {
        build:        build,
        buildFromRaw: buildFromRaw,
        formatTime:   formatTime,
        parseTime:    parseTime,
        validate:     validate,
    };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = SrtBuilder;
}
