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


// ============================================================
//  Fungsi 4: Get Project Context (untuk AI Assistant)
// ============================================================

function getProjectContext() {
    try {
        if (!app.project) {
            return makeResult(false, "Tidak ada project yang terbuka.");
        }

        var seq = app.project.activeSequence;
        var seqName = seq ? seq.name : "(belum ada sequence aktif)";
        var seqDuration = seq ? ticksToSeconds(seq.end) : 0;
        var selectedClips = [];

        if (seq && seq.getSelection) {
            var sel = seq.getSelection();
            if (sel && sel.length > 0) {
                for (var s = 0; s < sel.length && s < 10; s++) {
                    selectedClips.push({
                        name: sel[s].name || "Clip",
                        mediaType: sel[s].mediaType || ""
                    });
                }
            }
        }

        // Hitung ringkasan aset di root project
        var counts = { video: 0, audio: 0, image: 0, sequence: 0, bin: 0 };
        var root = app.project.rootItem;
        if (root && root.children) {
            for (var i = 0; i < root.children.numItems; i++) {
                var item = root.children[i];
                if (item.type === ProjectItemType.BIN) {
                    counts.bin++;
                } else if (item.isSequence && item.isSequence()) {
                    counts.sequence++;
                } else {
                    var nm = (item.name || "").toLowerCase();
                    if (/\.(mp3|wav|aac|m4a|flac|ogg)$/.test(nm)) counts.audio++;
                    else if (/\.(png|jpg|jpeg|webp|psd|tif)$/.test(nm)) counts.image++;
                    else counts.video++;
                }
            }
        }

        return makeResult(true, {
            sequenceName: seqName,
            durationSec: Math.round(seqDuration * 10) / 10,
            selectedCount: selectedClips.length,
            selectedClips: selectedClips,
            projectAssets: counts
        });
    } catch (e) {
        return makeResult(false, "getProjectContext error: " + e.toString());
    }
}


// ============================================================
//  Fungsi 5: Apply Timeline Action (dari AI Assistant)
// ============================================================

function _getFirstSelectedVideoClip(seq) {
    if (!seq || !seq.getSelection) return null;
    var sel = seq.getSelection();
    if (!sel || sel.length === 0) return null;
    for (var i = 0; i < sel.length; i++) {
        if (sel[i].mediaType === "Video" || !sel[i].mediaType) {
            return sel[i];
        }
    }
    return sel[0];
}

function _findMatchingQEClip(qeSeq, targetClip) {
    if (!qeSeq || !targetClip) return null;
    var targetStartSec = targetClip.start ? ticksToSeconds(targetClip.start.ticks) : -1;
    var fallbackMatch = null;
    var numTracks = qeSeq.numVideoTracks;
    for (var t = 0; t < numTracks; t++) {
        var tr = qeSeq.getVideoTrackAt(t);
        if (!tr) continue;
        for (var c = 0; c < tr.numItems; c++) {
            var item = tr.getItemAt(c);
            if (item && item.type !== "Empty" && item.name === targetClip.name) {
                if (!fallbackMatch) fallbackMatch = item;
                if (targetStartSec >= 0 && item.start && Math.abs(item.start.secs - targetStartSec) < 0.05) {
                    return item;
                }
            }
        }
    }
    return fallbackMatch;
}

function _getTransitionDuration(qeSeq, frames) {
    var sep = ":";
    try {
        var tc = qeSeq.CTI.timecode || "";
        if (tc.indexOf(";") !== -1) sep = ";";
    } catch (_) {}
    var ff = frames < 10 ? "0" + frames : String(frames);
    return "00" + sep + "00" + sep + "00" + sep + ff;
}

function _razorAtSeconds(seq, qeSeq, sec) {
    seq.setPlayerPosition(String(Math.round(sec * TICKS_PER_SECOND)));
    $.sleep(40);
    qeSeq.razor(qeSeq.CTI.timecode);
}

function _makeTime(sec) {
    var t = new Time();
    t.seconds = sec;
    return t;
}

function _applyOpacityFade(clip, fadeIn) {
    if (!clip || !clip.components) return false;
    var opacityProp = null;
    for (var i = 0; i < clip.components.numItems; i++) {
        var comp = clip.components[i];
        if (comp.displayName === "Opacity" || comp.matchName === "AE.ADBE Opacity" || comp.matchName === "ADBE Opacity") {
            for (var p = 0; p < comp.properties.numItems; p++) {
                if (comp.properties[p].displayName === "Opacity") {
                    opacityProp = comp.properties[p];
                    break;
                }
            }
        }
    }
    if (!opacityProp) return false;

    var startSec = ticksToSeconds(clip.inPoint.ticks);
    var endSec   = ticksToSeconds(clip.outPoint.ticks);
    var dur      = endSec - startSec;
    var fadeDur  = dur > 1.0 ? 0.45 : dur * 0.4;
    if (fadeDur <= 0.05) return false;

    if (!opacityProp.isTimeVarying()) {
        opacityProp.setTimeVarying(true);
    }
    if (fadeIn) {
        var t1 = _makeTime(startSec);
        var t2 = _makeTime(startSec + fadeDur);
        opacityProp.addKey(t1);
        opacityProp.setValueAtKey(t1, 0, true);
        opacityProp.addKey(t2);
        opacityProp.setValueAtKey(t2, 100, true);
    } else {
        var t3 = _makeTime(endSec - fadeDur);
        var t4 = _makeTime(endSec);
        opacityProp.addKey(t3);
        opacityProp.setValueAtKey(t3, 100, true);
        opacityProp.addKey(t4);
        opacityProp.setValueAtKey(t4, 0, true);
    }
    return true;
}

function _applyZoomIn(clip) {
    if (!clip || !clip.components) return false;
    var scaleProp = null;
    for (var i = 0; i < clip.components.numItems; i++) {
        var comp = clip.components[i];
        if (comp.displayName === "Motion" || comp.matchName === "AE.ADBE Motion" || comp.matchName === "ADBE Motion") {
            for (var p = 0; p < comp.properties.numItems; p++) {
                if (comp.properties[p].displayName === "Scale") {
                    scaleProp = comp.properties[p];
                    break;
                }
            }
        }
    }
    if (!scaleProp) return false;

    var startSec = ticksToSeconds(clip.inPoint.ticks);
    var endSec   = ticksToSeconds(clip.outPoint.ticks);
    if (endSec <= startSec) return false;

    var baseScale = scaleProp.getValue();
    if (!baseScale || isNaN(baseScale)) baseScale = 100;

    if (!scaleProp.isTimeVarying()) {
        scaleProp.setTimeVarying(true);
    }
    var tStart = _makeTime(startSec);
    var tEnd   = _makeTime(endSec);
    scaleProp.addKey(tStart);
    scaleProp.setValueAtKey(tStart, baseScale, true);
    scaleProp.addKey(tEnd);
    scaleProp.setValueAtKey(tEnd, baseScale * 1.15, true);
    return true;
}

/**
 * Mengatur nilai properti pada efek/component di klip reguler.
 * @param {TrackItem} clip
 * @param {string} componentName
 * @param {string} paramSpec - Contoh: "Contrast=25,Highlights=-20,Saturation=115"
 * @returns {Array<string>} Daftar properti yang berhasil diubah
 */
function _setClipComponentParams(clip, componentName, paramSpec) {
    var applied = [];
    if (!clip || !clip.components || !paramSpec) return applied;

    var pairs = paramSpec.split(",");
    var wanted = {};
    for (var i = 0; i < pairs.length; i++) {
        var kv = pairs[i].split("=");
        if (kv.length === 2) {
            var k = kv[0].replace(/^\s+|\s+$/g, "").toLowerCase();
            var v = parseFloat(kv[1]);
            if (k && !isNaN(v)) wanted[k] = v;
        }
    }

    var targetLower = (componentName || "").toLowerCase();
    // Cari dari belakang agar mengambil efek yang baru saja ditambahkan
    for (var c = clip.components.numItems - 1; c >= 0; c--) {
        var comp = clip.components[c];
        var compName = (comp.displayName || "").toLowerCase();
        if (compName.indexOf(targetLower) !== -1 || targetLower.indexOf(compName) !== -1) {
            var doneProps = {};
            for (var p = 0; p < comp.properties.numItems; p++) {
                var prop = comp.properties[p];
                var pName = (prop.displayName || "").toLowerCase();
                if (wanted.hasOwnProperty(pName) && !doneProps[pName]) {
                    try {
                        prop.setValue(wanted[pName], true);
                        applied.push(prop.displayName + "=" + wanted[pName]);
                        doneProps[pName] = true;
                    } catch (_) {}
                }
            }
            if (applied.length > 0) break;
        }
    }
    return applied;
}

function applyTimelineAction(actionType, label, note) {
    try {
        if (!app.project) return makeResult(false, "Tidak ada project yang terbuka.");
        var seq = app.project.activeSequence;
        if (!seq && actionType !== "organize_bins") {
            return makeResult(false, "Tidak ada sequence aktif.");
        }

        if (actionType === "add_marker") {
            var pos = seq.getPlayerPosition();
            var marker = seq.markers.createMarker(ticksToSeconds(pos.ticks));
            marker.name = label || "AI Marker";
            if (note) marker.comments = note;
            if (marker.setColorByIndex) marker.setColorByIndex(6); // Blue
            return makeResult(true, { message: "Marker \"" + marker.name + "\" ditambahkan di posisi playhead." });
        }

        if (actionType === "save_project") {
            app.project.save();
            return makeResult(true, { message: "Project Premiere Pro berhasil disimpan." });
        }

        if (actionType === "set_in_out") {
            var ioParts = (note || "").split(",");
            var inS = parseFloat(ioParts[0]);
            var outS = ioParts.length > 1 ? parseFloat(ioParts[1]) : NaN;
            var sDur = ticksToSeconds(seq.end);
            if (isNaN(inS) || inS < 0) inS = 0;
            if (isNaN(outS) || outS <= inS || outS > sDur) outS = sDur;
            seq.setInPoint(inS);
            seq.setOutPoint(outS);
            return makeResult(true, {
                message: "In/Out Point diatur: " + formatDuration(inS) + " → " + formatDuration(outS) + "."
            });
        }

        if (actionType === "organize_bins") {
            var root = app.project.rootItem;
            var binVid = findOrCreateBin(root, "01_Video");
            var binAud = findOrCreateBin(root, "02_Audio");
            var binImg = findOrCreateBin(root, "03_Images");
            var binSeq = findOrCreateBin(root, "04_Sequences");
            var moved = 0;
            var items = [];
            for (var i = 0; i < root.children.numItems; i++) {
                items.push(root.children[i]);
            }
            for (var k = 0; k < items.length; k++) {
                var it = items[k];
                if (it.type === ProjectItemType.BIN) continue;
                try {
                    if (it.isSequence && it.isSequence()) {
                        it.moveBin(binSeq); moved++;
                    } else {
                        var nm = (it.name || "").toLowerCase();
                        if (/\.(mp3|wav|aac|m4a|flac|ogg)$/.test(nm)) { it.moveBin(binAud); moved++; }
                        else if (/\.(png|jpg|jpeg|webp|psd|tif)$/.test(nm)) { it.moveBin(binImg); moved++; }
                        else { it.moveBin(binVid); moved++; }
                    }
                } catch (_) {}
            }
            return makeResult(true, { message: moved + " item dirapikan ke folder bin." });
        }

        if (actionType === "markers_interval") {
            var mSpec = (note || "10|Marker").split("|");
            var mInt = parseFloat(mSpec[0]);
            var mName = mSpec.length > 1 ? mSpec[1].replace(/^\s+|\s+$/g, "") : "Marker";
            if (isNaN(mInt) || mInt < 0.5) mInt = 10;

            var totalDur = ticksToSeconds(seq.end);
            var mCount = 0;
            for (var mt = mInt; mt < totalDur - 0.1; mt += mInt) {
                var mk = seq.markers.createMarker(mt);
                mk.name = mName + " (" + Math.round(mt) + "s)";
                if (mk.setColorByIndex) mk.setColorByIndex(4); // Yellow
                mCount++;
            }
            return makeResult(true, { message: mCount + " marker dipasang setiap " + mInt + " detik." });
        }

        if (actionType === "razor_at") {
            app.enableQE();
            var qeSeqR = qe.project.getActiveSequence();
            var rawTimes = (note || "").split(",");
            var seqEndSec = ticksToSeconds(seq.end);
            var cutCount = 0;
            for (var ri = 0; ri < rawTimes.length; ri++) {
                var rSec = parseFloat(rawTimes[ri]);
                if (!isNaN(rSec) && rSec > 0.05 && rSec < seqEndSec - 0.05) {
                    try {
                        _razorAtSeconds(seq, qeSeqR, rSec);
                        cutCount++;
                    } catch (_) {}
                }
            }
            return makeResult(true, { message: cutCount + " titik potong dibuat di timeline." });
        }

        if (actionType === "transition_interval") {
            app.enableQE();
            var qeSeqInt = qe.project.getActiveSequence();
            var spec = (note || "10|Dip to White").split("|");
            var intervalSec = parseFloat(spec[0]);
            var trIntervalName = spec.length > 1 ? spec[1].replace(/^\s+|\s+$/g, "") : "Dip to White";
            if (isNaN(intervalSec) || intervalSec < 0.5) intervalSec = 10;

            var trItem = qe.project.getVideoTransitionByName(trIntervalName);
            if (!trItem) return makeResult(false, "Transisi \"" + trIntervalName + "\" tidak ditemukan di Premiere Pro.");

            var seqDur = ticksToSeconds(seq.end);
            if (seqDur <= intervalSec) {
                return makeResult(false, "Durasi sequence (" + seqDur.toFixed(1) + "s) lebih pendek dari interval " + intervalSec + "s.");
            }

            // Jika ini Flash / Dip to White dan file white_flash.png tersedia,
            // pasang sebagai Overlay Clip di Track V2 (seperti Adjustment Layer Flash, tanpa memotong V1!)
            var isFlash = /white|flash/i.test(trIntervalName);
            var flashPng = new File(Folder.temp.fsName + "\\autocaption_white_flash.png");
            if (isFlash && flashPng.exists && seq.videoTracks && seq.videoTracks.numTracks >= 2) {
                var genBin = findOrCreateBin(app.project.rootItem, "AutoCaption_Generated");
                var flashItem = null;
                if (genBin) {
                    for (var bi = 0; bi < genBin.children.numItems; bi++) {
                        if (genBin.children[bi].name.indexOf("autocaption_white_flash") !== -1) {
                            flashItem = genBin.children[bi];
                            break;
                        }
                    }
                    if (!flashItem) {
                        var beforeCnt = genBin.children.numItems;
                        app.project.importFiles([flashPng.fsName], true, genBin, false);
                        if (genBin.children.numItems > beforeCnt) {
                            flashItem = genBin.children[genBin.children.numItems - 1];
                        }
                    }
                }

                if (flashItem) {
                    var v2Track = seq.videoTracks[1];
                    var flashCount = 0;
                    for (var ft = intervalSec; ft < seqDur - 0.2; ft += intervalSec) {
                        var flashStart = ft - 0.15;
                        if (flashStart < 0) flashStart = 0;
                        try {
                            v2Track.overwriteClip(flashItem, flashStart);
                            var inserted = v2Track.clips[v2Track.clips.numItems - 1];
                            if (inserted) {
                                inserted.end = _makeTime(flashStart + 0.35);
                                // Pasang keyframe Opacity 0 -> 100 -> 0
                                for (var ci2 = 0; ci2 < inserted.components.numItems; ci2++) {
                                    var comp2 = inserted.components[ci2];
                                    if (comp2.displayName === "Opacity" || comp2.matchName === "AE.ADBE Opacity" || comp2.matchName === "ADBE Opacity") {
                                        for (var pi2 = 0; pi2 < comp2.properties.numItems; pi2++) {
                                            if (comp2.properties[pi2].displayName === "Opacity") {
                                                var opProp = comp2.properties[pi2];
                                                var baseIn = ticksToSeconds(inserted.inPoint.ticks);
                                                if (!opProp.isTimeVarying()) opProp.setTimeVarying(true);
                                                var kt1 = _makeTime(baseIn);
                                                var kt2 = _makeTime(baseIn + 0.10);
                                                var kt3 = _makeTime(baseIn + 0.35);
                                                opProp.addKey(kt1); opProp.setValueAtKey(kt1, 0, true);
                                                opProp.addKey(kt2); opProp.setValueAtKey(kt2, 100, true);
                                                opProp.addKey(kt3); opProp.setValueAtKey(kt3, 0, true);
                                                break;
                                            }
                                        }
                                    }
                                }
                                flashCount++;
                            }
                        } catch (_) {}
                    }
                    if (flashCount > 0) {
                        return makeResult(true, {
                            message: "Berhasil membuat " + flashCount + " Flash Overlay di Track V2 setiap " +
                                     intervalSec + " detik (klip V1 tetap utuh)."
                        });
                    }
                }
            }

            var cutTimes = [];
            for (var t = intervalSec; t < seqDur - 0.3; t += intervalSec) {
                try {
                    _razorAtSeconds(seq, qeSeqInt, t);
                    cutTimes.push(t);
                } catch (_) {}
            }

            var appliedCount = 0;
            var durStr = _getTransitionDuration(qeSeqInt, 8);
            var qeVTrack = qeSeqInt.getVideoTrackAt(0);
            if (qeVTrack) {
                for (var ci = 1; ci < qeVTrack.numItems; ci++) {
                    var segClip = qeVTrack.getItemAt(ci);
                    if (segClip && segClip.type !== "Empty" && segClip.start && segClip.start.secs >= intervalSec - 0.2) {
                        try {
                            segClip.addTransition(trItem, true, durStr);
                            appliedCount++;
                        } catch (_) {}
                    }
                }
            }

            return makeResult(true, {
                message: "Berhasil membuat " + cutTimes.length + " potongan & memasang \"" +
                         trIntervalName + "\" setiap " + intervalSec + " detik (" + appliedCount + " transisi terpasang)."
            });
        }

        // Aksi berbasis klip terpilih
        var clip = _getFirstSelectedVideoClip(seq);
        if (!clip) {
            return makeResult(false, "Pilih minimal 1 klip di timeline terlebih dahulu, lalu coba lagi.");
        }

        if (actionType === "fade_in") {
            if (_applyOpacityFade(clip, true)) {
                return makeResult(true, { message: "Fade In diterapkan ke klip \"" + clip.name + "\"." });
            }
            return makeResult(false, "Gagal menerapkan Fade In pada klip tersebut.");
        }

        if (actionType === "fade_out") {
            if (_applyOpacityFade(clip, false)) {
                return makeResult(true, { message: "Fade Out diterapkan ke klip \"" + clip.name + "\"." });
            }
            return makeResult(false, "Gagal menerapkan Fade Out pada klip tersebut.");
        }

        if (actionType === "zoom_in") {
            if (_applyZoomIn(clip)) {
                return makeResult(true, { message: "Animasi Zoom In (+15%) diterapkan ke \"" + clip.name + "\"." });
            }
            return makeResult(false, "Gagal menerapkan Zoom In pada klip tersebut.");
        }

        // Efek / Transisi via QE DOM
        app.enableQE();
        var qeSeq = qe.project.getActiveSequence();
        var qeClip = _findMatchingQEClip(qeSeq, clip);
        if (!qeClip) {
            return makeResult(false, "Klip terpilih tidak ditemukan di QE track. Pastikan klip berada di Video Track.");
        }

        if (actionType === "flash_transition") {
            var trans = qe.project.getVideoTransitionByName("Dip to White");
            if (!trans) return makeResult(false, "Transisi 'Dip to White' tidak ditemukan.");
            qeClip.addTransition(trans, true, _getTransitionDuration(qeSeq, 10));
            return makeResult(true, { message: "Flash Transition (Dip to White) dipasang di awal klip \"" + clip.name + "\"." });
        }

        if (actionType === "cross_dissolve") {
            var cd = qe.project.getVideoTransitionByName("Cross Dissolve");
            if (!cd) return makeResult(false, "Transisi 'Cross Dissolve' tidak ditemukan.");
            qeClip.addTransition(cd, true, _getTransitionDuration(qeSeq, 15));
            return makeResult(true, { message: "Cross Dissolve dipasang di awal klip \"" + clip.name + "\"." });
        }

        if (actionType === "gaussian_blur") {
            var blur = qe.project.getVideoEffectByName("Gaussian Blur");
            if (!blur) return makeResult(false, "Efek 'Gaussian Blur' tidak ditemukan.");
            qeClip.addVideoEffect(blur);
            var blurChanged = _setClipComponentParams(clip, "Gaussian Blur", "Blurriness=25");
            return makeResult(true, {
                message: "Efek Gaussian Blur ditambahkan ke \"" + clip.name + "\"" +
                         (blurChanged.length ? " (" + blurChanged.join(", ") + ")" : "") + "."
            });
        }

        if (actionType === "black_and_white") {
            var bw = qe.project.getVideoEffectByName("Black & White");
            if (!bw) return makeResult(false, "Efek 'Black & White' tidak ditemukan.");
            qeClip.addVideoEffect(bw);
            return makeResult(true, { message: "Efek Black & White diterapkan ke \"" + clip.name + "\"." });
        }

        if (actionType === "apply_video_effect") {
            var rawSpec = note || label || "";
            var pipeIdx = rawSpec.indexOf("|");
            var fxName = pipeIdx !== -1 ? rawSpec.substring(0, pipeIdx).replace(/^\s+|\s+$/g, "") : rawSpec;
            var paramSpec = pipeIdx !== -1 ? rawSpec.substring(pipeIdx + 1) : "";

            var fx = qe.project.getVideoEffectByName(fxName);
            if (!fx) return makeResult(false, "Efek video \"" + fxName + "\" tidak ditemukan di Premiere Pro Anda.");
            qeClip.addVideoEffect(fx);

            var changed = paramSpec ? _setClipComponentParams(clip, fxName, paramSpec) : [];
            var detail = changed.length > 0
                ? " dengan setting: " + changed.join(", ")
                : " (nilai default — sesuaikan slider di Effect Controls / Lumetri)";
            return makeResult(true, {
                message: "Efek \"" + fxName + "\" diterapkan ke \"" + clip.name + "\"" + detail + "."
            });
        }

        if (actionType === "apply_video_transition") {
            var trName = note || label;
            var trObj = qe.project.getVideoTransitionByName(trName);
            if (!trObj) return makeResult(false, "Transisi \"" + trName + "\" tidak ditemukan di Premiere Pro Anda.");
            qeClip.addTransition(trObj, true, _getTransitionDuration(qeSeq, 12));
            return makeResult(true, { message: "Transisi \"" + trName + "\" dipasang di awal klip \"" + clip.name + "\"." });
        }

        if (actionType === "apply_audio_effect") {
            var afxName = note || label;
            var afx = qe.project.getAudioEffectByName(afxName);
            if (!afx) return makeResult(false, "Efek audio \"" + afxName + "\" tidak ditemukan di Premiere Pro Anda.");
            // Cari klip audio terpilih
            var audioClip = null;
            var selAll = seq.getSelection ? seq.getSelection() : [];
            for (var ai = 0; ai < selAll.length; ai++) {
                if (selAll[ai].mediaType === "Audio") { audioClip = selAll[ai]; break; }
            }
            if (!audioClip) return makeResult(false, "Pilih klip audio di timeline untuk menerapkan \"" + afxName + "\".");
            var numAT = qeSeq.numAudioTracks;
            var qeAudio = null;
            for (var at = 0; at < numAT && !qeAudio; at++) {
                var atr = qeSeq.getAudioTrackAt(at);
                if (!atr) continue;
                for (var ac = 0; ac < atr.numItems; ac++) {
                    var aItem = atr.getItemAt(ac);
                    if (aItem && aItem.type !== "Empty" && aItem.name === audioClip.name) {
                        qeAudio = aItem;
                        break;
                    }
                }
            }
            if (!qeAudio) return makeResult(false, "Klip audio terpilih tidak ditemukan di QE track.");
            qeAudio.addAudioEffect(afx);
            return makeResult(true, { message: "Efek audio \"" + afxName + "\" diterapkan ke \"" + audioClip.name + "\"." });
        }

        return makeResult(false, "Tipe aksi tidak dikenal: " + actionType);
    } catch (e) {
        return makeResult(false, "applyTimelineAction error: " + e.toString());
    }
}

// ============================================================
//  Fungsi 6: Get Available Effects & Transitions (QE DOM)
// ============================================================

function getAvailableEffects() {
    try {
        app.enableQE();
        var vEffects = [];
        var vTrans   = [];
        var aEffects = [];

        try {
            var rawVE = qe.project.getVideoEffectList();
            if (rawVE && rawVE.length) {
                for (var i = 0; i < rawVE.length && i < 400; i++) vEffects.push(rawVE[i]);
            }
        } catch (_) {}

        try {
            var rawVT = qe.project.getVideoTransitionList();
            if (rawVT && rawVT.length) {
                for (var j = 0; j < rawVT.length && j < 80; j++) vTrans.push(rawVT[j]);
            }
        } catch (_) {}

        try {
            var rawAE = qe.project.getAudioEffectList();
            if (rawAE && rawAE.length) {
                for (var k = 0; k < rawAE.length && k < 80; k++) aEffects.push(rawAE[k]);
            }
        } catch (_) {}

        return makeResult(true, {
            videoEffects:     vEffects,
            videoTransitions: vTrans,
            audioEffects:     aEffects
        });
    } catch (e) {
        return makeResult(false, "getAvailableEffects error: " + e.toString());
    }
}

// ============================================================
//  Fungsi 7: Capture Current Frame dari Sequence (untuk AI Vision)
// ============================================================

function captureCurrentFrame() {
    try {
        if (!app.project || !app.project.activeSequence) {
            return makeResult(false, "Tidak ada sequence aktif untuk di-capture.");
        }
        app.enableQE();
        var qeSeq = qe.project.getActiveSequence();
        if (!qeSeq) {
            return makeResult(false, "QE Sequence tidak tersedia.");
        }

        var tempFolder = Folder.temp.fsName;
        var baseName   = tempFolder + "\\autocaption_frame";
        var framePath  = baseName + ".png";
        var oldFile    = new File(framePath);
        if (oldFile.exists) oldFile.remove();

        var tc = qeSeq.CTI.timecode;
        // Coba dengan ekstensi .png dan tanpa ekstensi (perbedaan perilaku antar versi Premiere)
        try { qeSeq.exportFramePNG(tc, framePath); } catch (_) {}

        var outFile = new File(framePath);
        var wait = 0;
        while (!outFile.exists && wait < 8) {
            $.sleep(200);
            wait++;
        }

        if (!outFile.exists) {
            try { qeSeq.exportFramePNG(tc, baseName); } catch (_) {}
            wait = 0;
            while (!outFile.exists && wait < 8) {
                $.sleep(200);
                wait++;
            }
        }

        if (!outFile.exists || outFile.length === 0) {
            return makeResult(false,
                "Premiere versi ini menolak exportFramePNG otomatis. " +
                "Sebagai gantinya, tekan Ctrl+Shift+E (Export Frame) atau Win+Shift+S lalu Ctrl+V di chat!"
            );
        }

        return makeResult(true, {
            framePath: framePath,
            timecode:  tc
        });
    } catch (e) {
        return makeResult(false, "captureCurrentFrame error: " + e.toString());
    }
}
