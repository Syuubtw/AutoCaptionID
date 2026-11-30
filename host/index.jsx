/**
 * AutoCaptionID — ExtendScript Host (Premiere Pro)
 * Fungsi-fungsi yang dipanggil dari panel UI via CSInterface.evalScript()
 *
 * Fungsi utama:
 *   getSequenceInfo()                — Info sequence aktif (nama, durasi, in/out)
 *   exportSequenceAudio(useInOut)    — Ekspor audio sequence ke %TEMP%
 *   injectCaptionTrack(srtPath)      — Import .srt dan buat Caption Track
 */

// ============================================================
//  CONSTANTS
// ============================================================

var TICKS_PER_SECOND = 254016000000;  // Premiere Pro ticks resolution
var TEMP_AUDIO_NAME  = "autocaption_temp";

// ============================================================
//  Utility: JSON Stringify (ExtendScript tidak punya JSON built-in)
// ============================================================

function jsonStringify(obj) {
    if (obj === null) return "null";
    if (obj === undefined) return "undefined";
    if (typeof obj === "number" || typeof obj === "boolean") return String(obj);
    if (typeof obj === "string") {
        return '"' + obj.replace(/\\/g, "\\\\")
                        .replace(/"/g, '\\"')
                        .replace(/\n/g, "\\n")
                        .replace(/\r/g, "\\r")
                        .replace(/\t/g, "\\t") + '"';
    }
    if (obj instanceof Array) {
        var items = [];
        for (var i = 0; i < obj.length; i++) {
            items.push(jsonStringify(obj[i]));
        }
        return "[" + items.join(",") + "]";
    }
    // Object
    var pairs = [];
    for (var key in obj) {
        if (obj.hasOwnProperty(key)) {
            pairs.push(jsonStringify(key) + ":" + jsonStringify(obj[key]));
        }
    }
    return "{" + pairs.join(",") + "}";
}

function makeResult(success, data) {
    var result = { success: success };
    if (success) {
        for (var k in data) {
            if (data.hasOwnProperty(k)) result[k] = data[k];
        }
    } else {
        result.error = data;
    }
    return jsonStringify(result);
}

/**
 * Konversi ticks ke detik.
 * Premiere Pro menyimpan waktu sebagai string ticks ("254016000000" = 1 detik).
 */
function ticksToSeconds(ticksStr) {
    var ticks = parseFloat(ticksStr);
    if (isNaN(ticks) || ticks <= 0) return 0;
    return ticks / TICKS_PER_SECOND;
}

/**
 * Format detik ke string "MM:SS" untuk display.
 */
function formatDuration(totalSec) {
    var min = Math.floor(totalSec / 60);
    var sec = Math.floor(totalSec % 60);
    return (min < 10 ? "0" : "") + min + ":" + (sec < 10 ? "0" : "") + sec;
}

// ============================================================
//  Fungsi 0: Get Sequence Info (Diagnostik)
// ============================================================

/**
 * Mengembalikan info sequence aktif untuk ditampilkan di panel.
 * @returns {string} JSON: { success, name, duration, durationFormatted,
 *                            hasInOut, inPoint, outPoint, audioTrackCount, error }
 */
function getSequenceInfo() {
    try {
        if (!app.project) {
            return makeResult(false, "Tidak ada project yang terbuka.");
        }

        var seq = app.project.activeSequence;
        if (!seq) {
            return makeResult(false, "Tidak ada sequence aktif.");
        }

        // Durasi sequence
        var endTicks   = seq.end;
        var durationSec = ticksToSeconds(endTicks);

        // In/Out points
        var inTicks  = seq.getInPoint();
        var outTicks = seq.getOutPoint();
        var inSec    = ticksToSeconds(inTicks);
        var outSec   = ticksToSeconds(outTicks);

        // Cek apakah In/Out benar-benar di-set oleh user
        // (jika In = 0 dan Out = end, berarti belum diset)
        var hasInOut = false;
        if (inSec > 0 || (outSec > 0 && outSec < durationSec - 0.1)) {
            hasInOut = true;
        }

        // Hitung jumlah audio tracks
        var audioTrackCount = 0;
        if (seq.audioTracks) {
            audioTrackCount = seq.audioTracks.numTracks;
        }

        // Hitung jumlah video tracks
        var videoTrackCount = 0;
        if (seq.videoTracks) {
            videoTrackCount = seq.videoTracks.numTracks;
        }

        return makeResult(true, {
            name:               seq.name,
            duration:           durationSec,
            durationFormatted:  formatDuration(durationSec),
            hasInOut:           hasInOut,
            inPoint:            inSec,
            outPoint:           outSec,
            audioTrackCount:    audioTrackCount,
            videoTrackCount:    videoTrackCount,
            sequenceId:         seq.sequenceID || ""
        });

    } catch (e) {
        return makeResult(false, "getSequenceInfo error: " + e.toString());
    }
}


// ============================================================
//  Fungsi 1: Export Audio dari Active Sequence
// ============================================================

/**
 * Mengekspor audio dari active sequence ke file temp.
 * @param {string} useInOut - "true" untuk ekspor hanya area In-to-Out
 * @returns {string} JSON: { success, audioPath, startOffset, fileSizeMB, durationSec, error }
 */
function exportSequenceAudio(useInOut) {
    try {
        // ── Validasi: ada project & sequence aktif? ──
        if (!app.project) {
            return makeResult(false, "Tidak ada project yang terbuka.");
        }

        var seq = app.project.activeSequence;
        if (!seq) {
            return makeResult(false, "Tidak ada sequence aktif. Buka sequence terlebih dahulu.");
        }

        // ── Cek apakah sequence punya konten ──
        var seqDuration = ticksToSeconds(seq.end);
        if (seqDuration < 0.5) {
            return makeResult(false,
                "Sequence terlalu pendek atau kosong (durasi: " +
                seqDuration.toFixed(1) + " detik)."
            );
        }

        // ── Tentukan path output ──
        var tempFolder = Folder.temp.fsName; // %TEMP% di Windows
        var audioPath  = tempFolder + "\\" + TEMP_AUDIO_NAME + ".wav";

        // Hapus file lama jika ada (agar tidak bentrok)
        var oldFile = new File(audioPath);
        if (oldFile.exists) {
            oldFile.remove();
        }
        // Hapus juga versi .mp3
        var oldMp3 = new File(tempFolder + "\\" + TEMP_AUDIO_NAME + ".mp3");
        if (oldMp3.exists) {
            oldMp3.remove();
        }

        // ── Hitung start offset (untuk mode In-to-Out) ──
        var startOffsetSeconds = 0;
        var exportDurationSec  = seqDuration;

        if (useInOut === "true") {
            var inTicks  = seq.getInPoint();
            var outTicks = seq.getOutPoint();
            var inSec    = ticksToSeconds(inTicks);
            var outSec   = ticksToSeconds(outTicks);

            if (inSec > 0) {
                startOffsetSeconds = inSec;
            }

            if (outSec > 0 && outSec > inSec) {
                exportDurationSec = outSec - inSec;
            }

            // Validasi: In/Out harus masuk akal
            if (inSec >= seqDuration) {
                return makeResult(false,
                    "In-Point (" + formatDuration(inSec) + ") melewati akhir sequence (" +
                    formatDuration(seqDuration) + "). Perbaiki dulu di timeline."
                );
            }
        }

        // ── WorkArea type ──
        // 0 = EntireSequence, 1 = InToOut
        var workAreaType = (useInOut === "true") ? 1 : 0;

        // ── Cari preset file & siapkan fallback berurutan ──
        var extensionPath = File($.fileName).parent.parent.fsName;
        var appFolder     = Folder.appPackage.fsName;
        var wavPath       = tempFolder + "\\" + TEMP_AUDIO_NAME + ".wav";
        var mp3Path       = tempFolder + "\\" + TEMP_AUDIO_NAME + ".mp3";

        var candidates = [
            { out: wavPath, preset: extensionPath + "\\presets\\audio_mono_16k.epr", label: "Extension WAV 16kHz" },
            { out: wavPath, preset: appFolder + "\\Settings\\EncoderPresets\\WAV_Mono_16bit_16kHz.epr", label: "Premiere WAV 16kHz" },
            { out: mp3Path, preset: appFolder + "\\Settings\\EncoderPresets\\MP3_mono_96kbps_nometadata.epr", label: "Premiere MP3 96kbps" },
            { out: wavPath, preset: "", label: "Default WAV" },
            { out: mp3Path, preset: "", label: "Default MP3" }
        ];

        // ── EXPORT ──
        var exportSuccess = false;
        var attemptErrors = [];

        for (var ci = 0; ci < candidates.length; ci++) {
            var cand = candidates[ci];
            if (cand.preset !== "") {
                var pFile = new File(cand.preset);
                if (!pFile.exists) {
                    attemptErrors.push(cand.label + ": preset tidak ditemukan");
                    continue;
                }
            }

            try {
                var ok = seq.exportAsMediaDirect(cand.out, cand.preset, workAreaType);
                // Verifikasi return value & keberadaan file
                var testFile = new File(cand.out);
                var wait = 0;
                while (!testFile.exists && wait < 6) {
                    $.sleep(250);
                    wait++;
                }

                if (testFile.exists && testFile.length > 0) {
                    audioPath = cand.out;
                    exportSuccess = true;
                    break;
                } else {
                    attemptErrors.push(cand.label + ": return=" + String(ok) + ", file tidak tercipta");
                }
            } catch (ex) {
                attemptErrors.push(cand.label + ": " + ex.toString());
            }
        }

        if (!exportSuccess) {
            return makeResult(false,
                "Gagal mengekspor audio dari sequence.\n\nDetail percobaan:\n• " +
                attemptErrors.join("\n• ") +
                "\n\nTips:\n• Pastikan sequence mengandung klip audio yang tidak muted\n" +
                "• Coba restart Premiere Pro"
            );
        }

        var outputFile = new File(audioPath);

        // ── Hitung ukuran file ──
        var fileSizeMB = outputFile.length / (1024 * 1024);

        // ── Warning jika file terlalu besar untuk Groq ──
        var warning = "";
        if (fileSizeMB > 25) {
            warning = "⚠️ File audio " + fileSizeMB.toFixed(1) + " MB (melebihi limit 25 MB Groq). " +
                      "Gunakan mode In-to-Out untuk membagi per bagian.";
        }

        return makeResult(true, {
            audioPath:       audioPath,
            startOffset:     startOffsetSeconds,
            fileSizeMB:      Math.round(fileSizeMB * 100) / 100,
            durationSec:     exportDurationSec,
            durationDisplay: formatDuration(exportDurationSec),
            warning:         warning
        });

    } catch (e) {
        return makeResult(false, "Export error: " + e.toString());
    }
}


// ============================================================
//  Fungsi 2: Inject Caption Track ke Timeline
// ============================================================

/**
 * Mengimpor file .srt ke project dan membuat Caption Track di sequence aktif.
 * @param {string} srtPath - Path absolut file .srt (forward-slash)
 * @returns {string} JSON: { success, captionTrackName, subtitleCount, error }
 */
function injectCaptionTrack(srtPath) {
    try {
        if (!app.project) {
            return makeResult(false, "Tidak ada project yang terbuka.");
        }

        var seq = app.project.activeSequence;
        if (!seq) {
            return makeResult(false, "Tidak ada sequence aktif.");
        }

        // Konversi forward-slash ke backslash (Windows)
        var normalizedPath = srtPath.replace(/\//g, "\\");
        var srtFile = new File(normalizedPath);

        if (!srtFile.exists) {
            return makeResult(false, "File .srt tidak ditemukan: " + normalizedPath);
        }

        // Baca jumlah subtitle dari file (untuk verifikasi nanti)
        var expectedCount = 0;
        try {
            srtFile.open("r");
            var content = srtFile.read();
            srtFile.close();
            // Hitung blok subtitle (baris yang hanya berisi angka diikuti baris timestamp)
            var lines = content.split(/\n/);
            for (var li = 0; li < lines.length; li++) {
                if (/^\d+$/.test(lines[li].replace(/\r/, "").trim())) {
                    if (li + 1 < lines.length && lines[li + 1].indexOf("-->") !== -1) {
                        expectedCount++;
                    }
                }
            }
        } catch (readErr) {
            $.writeln("[AutoCaptionID] Warning: gagal membaca .srt untuk count: " + readErr);
        }

        // ── Cari atau buat bin "AutoCaption_Generated" ──
        var rootItem  = app.project.rootItem;
        var targetBin = findOrCreateBin(rootItem, "AutoCaption_Generated");

        if (!targetBin) {
            return makeResult(false, "Gagal membuat bin AutoCaption_Generated.");
        }

        // ── Catat jumlah item sebelum import ──
        var itemCountBefore = targetBin.children.numItems;

        // ── Import file .srt ke dalam bin ──
        var importSuccess = app.project.importFiles(
            [normalizedPath],
            true,         // suppressUI
            targetBin,    // target bin
            false         // importAsNumberedStills
        );

        if (!importSuccess) {
            return makeResult(false, "Gagal mengimpor file .srt ke project.");
        }

        // ── Cari project item .srt yang baru diimpor ──
        // Strategi: cari item baru yang belum ada sebelumnya
        var srtItem = null;
        var itemCountAfter = targetBin.children.numItems;

        if (itemCountAfter > itemCountBefore) {
            // Ambil item terakhir (yang baru ditambahkan)
            srtItem = targetBin.children[itemCountAfter - 1];
        } else {
            // Fallback: cari berdasarkan nama file
            var searchName = normalizedPath.split("\\");
            searchName = searchName[searchName.length - 1].replace(".srt", "");

            for (var k = targetBin.children.numItems - 1; k >= 0; k--) {
                var binChild = targetBin.children[k];
                if (binChild.name.indexOf("autocaption") !== -1) {
                    srtItem = binChild;
                    break;
                }
            }
        }

        if (!srtItem) {
            return makeResult(false,
                "File .srt berhasil diimpor tapi tidak ditemukan di bin. " +
                "Items before: " + itemCountBefore + ", after: " + itemCountAfter
            );
        }

        // ── Rename item untuk kejelasan ──
        var now = new Date();
        var captionName = "Caption_" +
            (now.getMonth() + 1) + "-" + now.getDate() + "_" +
            now.getHours() + "h" + now.getMinutes() + "m";
        try {
            srtItem.name = captionName;
        } catch (renameErr) {
            // Rename gagal tidak fatal
            captionName = srtItem.name;
        }

        // ── Buat caption track di sequence ──
        seq.createCaptionTrack(srtItem, 0);

        return makeResult(true, {
            captionTrackName: captionName,
            subtitleCount:    expectedCount,
            binName:          "AutoCaption_Generated"
        });

    } catch (e) {
        return makeResult(false, "Inject error: " + e.toString());
    }
}


// ============================================================
//  Fungsi 3: Seek Player ke Posisi Tertentu
// ============================================================

/**
 * Pindahkan playhead ke posisi tertentu di timeline.
 * @param {string} ticksStr - Posisi dalam ticks
 */
function seekToPosition(ticksStr) {
    try {
        var seq = app.project.activeSequence;
        if (seq) {
            seq.setPlayerPosition(ticksStr);
        }
    } catch (e) {
        // Non-fatal
    }
}


// ============================================================
//  Helper: Find or Create Bin
// ============================================================

function findOrCreateBin(parentItem, binName) {
    // Cari bin yang sudah ada
    for (var i = 0; i < parentItem.children.numItems; i++) {
        var child = parentItem.children[i];
        if (child.type === ProjectItemType.BIN && child.name === binName) {
            return child;
        }
    }

    // Buat bin baru
    parentItem.createBin(binName);

    // Cari kembali
    for (var j = 0; j < parentItem.children.numItems; j++) {
        var ch = parentItem.children[j];
        if (ch.type === ProjectItemType.BIN && ch.name === binName) {
            return ch;
        }
    }

    return null;
}
