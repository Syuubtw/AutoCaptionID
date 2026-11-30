/**
 * AutoCaptionID — ExtendScript Host (Premiere Pro)
 * Fungsi-fungsi yang dipanggil dari panel UI via CSInterface.evalScript()
 *
 * Fungsi utama:
 *   exportSequenceAudio(useInOut)    — Ekspor audio sequence ke %TEMP%
 *   injectCaptionTrack(srtPath)      — Import .srt dan buat Caption Track
 */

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

// ============================================================
//  Fungsi 1: Export Audio dari Active Sequence
// ============================================================

/**
 * Mengekspor audio dari active sequence ke file temp.
 * @param {string} useInOut - "true" untuk ekspor hanya area In-to-Out
 * @returns {string} JSON: { success, audioPath, startOffset, error }
 */
function exportSequenceAudio(useInOut) {
    try {
        // Validasi: ada project & sequence aktif?
        if (!app.project) {
            return makeResult(false, "Tidak ada project yang terbuka.");
        }

        var seq = app.project.activeSequence;
        if (!seq) {
            return makeResult(false, "Tidak ada sequence aktif. Buka sequence terlebih dahulu.");
        }

        // Tentukan path output
        var tempFolder = Folder.temp.fsName; // %TEMP% di Windows
        var audioPath = tempFolder + "\\autocaption_temp.mp3";

        // Hitung start offset (untuk mode In-to-Out)
        var startOffsetSeconds = 0;

        if (useInOut === "true") {
            var inPoint = seq.getInPoint();
            if (inPoint && parseFloat(inPoint) > 0) {
                startOffsetSeconds = parseFloat(inPoint);
            }
        }

        // Cari preset file
        var extensionPath = File($.fileName).parent.parent.fsName;
        var presetPath = extensionPath + "\\presets\\audio_mono_16k.epr";
        var presetFile = new File(presetPath);

        // Ekspor audio menggunakan exportAsMediaDirect
        // Jika preset tidak ada, gunakan default system preset
        if (presetFile.exists) {
            seq.exportAsMediaDirect(
                audioPath,
                presetPath,
                1  // 1 = workAreaType (0=entire, 1=inToOut jika set)
            );
        } else {
            // Fallback: ekspor tanpa custom preset
            // Premiere akan menggunakan preset terakhir yang dipilih
            seq.exportAsMediaDirect(
                audioPath,
                "",
                useInOut === "true" ? 1 : 0
            );
        }

        // Verifikasi file tercipta
        var outputFile = new File(audioPath);
        if (!outputFile.exists) {
            return makeResult(false,
                "File audio tidak tercipta. Pastikan preset export sudah benar."
            );
        }

        return makeResult(true, {
            audioPath: audioPath,
            startOffset: startOffsetSeconds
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
 * @returns {string} JSON: { success, error }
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

        // Cari atau buat bin "AutoCaption_Generated"
        var rootItem = app.project.rootItem;
        var targetBin = null;
        var binName = "AutoCaption_Generated";

        for (var i = 0; i < rootItem.children.numItems; i++) {
            var child = rootItem.children[i];
            if (child.type === ProjectItemType.BIN && child.name === binName) {
                targetBin = child;
                break;
            }
        }

        if (!targetBin) {
            // Buat bin baru
            app.project.rootItem.createBin(binName);
            // Ambil bin yang baru dibuat
            for (var j = 0; j < rootItem.children.numItems; j++) {
                var ch = rootItem.children[j];
                if (ch.type === ProjectItemType.BIN && ch.name === binName) {
                    targetBin = ch;
                    break;
                }
            }
        }

        if (!targetBin) {
            return makeResult(false, "Gagal membuat bin AutoCaption_Generated.");
        }

        // Import file .srt ke dalam bin
        var importSuccess = app.project.importFiles(
            [normalizedPath],
            true,         // suppressUI
            targetBin,    // target bin
            false         // importAsNumberedStills
        );

        if (!importSuccess) {
            return makeResult(false, "Gagal mengimpor file .srt ke project.");
        }

        // Cari project item .srt yang baru diimpor
        var srtItem = null;
        for (var k = 0; k < targetBin.children.numItems; k++) {
            var binChild = targetBin.children[k];
            if (binChild.name.indexOf("autocaption_output") !== -1) {
                srtItem = binChild;
                // Ambil yang terakhir (terbaru) jika ada duplikat
            }
        }

        if (!srtItem) {
            return makeResult(false, "File .srt berhasil diimpor tapi tidak ditemukan di bin.");
        }

        // Buat caption track di sequence
        // createCaptionTrack(projectItem, startAtTrackIndex)
        seq.createCaptionTrack(srtItem, 0);

        return makeResult(true, {});

    } catch (e) {
        return makeResult(false, "Inject error: " + e.toString());
    }
}
