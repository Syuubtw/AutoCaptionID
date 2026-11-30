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
 *   2
 *   00:00:03,100 --> 00:00:04,500
 *   Baris berikutnya
 */

/* exported SrtBuilder */

var SrtBuilder = (function () {
    "use strict";

    /**
     * Membangun konten file .srt dari array segmen.
     *
     * @param {Array<{index: number, start: number, end: number, text: string}>} segments
     * @returns {string} Konten file .srt yang siap disimpan
     */
    function build(segments) {
        var lines = [];

        segments.forEach(function (seg) {
            lines.push(String(seg.index));
            lines.push(formatTime(seg.start) + " --> " + formatTime(seg.end));
            lines.push(seg.text);
            lines.push(""); // Baris kosong pemisah
        });

        return lines.join("\n");
    }

    /**
     * Mengubah detik (float) menjadi format waktu SRT: HH:MM:SS,mmm
     *
     * @param {number} seconds - Waktu dalam detik (misal: 125.47)
     * @returns {string} Format "00:02:05,470"
     */
    function formatTime(seconds) {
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
     * Pad angka dengan leading zeros.
     */
    function _pad(num, digits) {
        var s = String(num);
        while (s.length < digits) s = "0" + s;
        return s;
    }

    return {
        build:      build,
        formatTime: formatTime,
    };
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = SrtBuilder;
}
