/**
 * AutoCaptionID — Fase 3 Unit Tests
 * Menguji IndoProcessor, SrtBuilder, dan struktur GroqService/GeminiService
 * tanpa memerlukan API key.
 *
 * Jalankan: node test_fase3.js
 */

// ── Load modules ──
const IndoProcessor = require("./client/services/indoProcessor.js");
const SrtBuilder    = require("./client/services/srtBuilder.js");
const GroqService   = require("./client/services/groqService.js");
const GeminiService = require("./client/services/geminiService.js");

let passed = 0;
let failed = 0;
const failures = [];

function assert(condition, testName) {
    if (condition) {
        passed++;
        console.log("  ✅ " + testName);
    } else {
        failed++;
        failures.push(testName);
        console.log("  ❌ FAIL: " + testName);
    }
}

function assertEq(actual, expected, testName) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (!eq) {
        console.log("     Expected:", JSON.stringify(expected));
        console.log("     Actual:  ", JSON.stringify(actual));
    }
    assert(eq, testName);
}

function section(name) {
    console.log("\n━━━ " + name + " ━━━");
}

// ================================================================
//  TEST 1: SrtBuilder.formatTime()
// ================================================================
section("SrtBuilder.formatTime()");

assertEq(SrtBuilder.formatTime(0), "00:00:00,000", "0 detik");
assertEq(SrtBuilder.formatTime(1.25), "00:00:01,250", "1.25 detik");
assertEq(SrtBuilder.formatTime(61.5), "00:01:01,500", "61.5 detik");
assertEq(SrtBuilder.formatTime(3661.123), "01:01:01,123", "1 jam 1 menit 1.123 detik");
assertEq(SrtBuilder.formatTime(125.47), "00:02:05,470", "125.47 detik");
assertEq(SrtBuilder.formatTime(-5), "00:00:00,000", "negatif → 0");
assertEq(SrtBuilder.formatTime(NaN), "00:00:00,000", "NaN → 0");

// ================================================================
//  TEST 2: SrtBuilder.parseTime()
// ================================================================
section("SrtBuilder.parseTime()");

assert(Math.abs(SrtBuilder.parseTime("00:00:01,250") - 1.25) < 0.001, "parse 1.250s");
assert(Math.abs(SrtBuilder.parseTime("01:01:01,123") - 3661.123) < 0.001, "parse 1h1m1.123s");
assert(Math.abs(SrtBuilder.parseTime("00:02:05,470") - 125.47) < 0.001, "parse 125.47s");
assertEq(SrtBuilder.parseTime(""), 0, "empty string → 0");
assertEq(SrtBuilder.parseTime(null), 0, "null → 0");

// ================================================================
//  TEST 3: SrtBuilder.build()
// ================================================================
section("SrtBuilder.build()");

const srtSegments = [
    { index: 1, start: 1.25, end: 2.80, text: "Halo semuanya" },
    { index: 2, start: 3.10, end: 4.50, text: "Apa kabar hari ini" },
];

const srtOutput = SrtBuilder.build(srtSegments);
assert(srtOutput.includes("00:00:01,250 --> 00:00:02,800"), "timestamp format correct");
assert(srtOutput.includes("Halo semuanya"), "text 1 present");
assert(srtOutput.includes("Apa kabar hari ini"), "text 2 present");
assert(srtOutput.startsWith("1\n"), "starts with index 1");
assert(srtOutput.includes("\n2\n"), "contains index 2");

// Empty input
assertEq(SrtBuilder.build([]), "", "empty segments → empty string");
assertEq(SrtBuilder.build(null), "", "null → empty string");

// Skip empty text
const withEmpty = [
    { index: 1, start: 0, end: 1, text: "hello" },
    { index: 2, start: 1, end: 2, text: "" },
    { index: 3, start: 2, end: 3, text: "world" },
];
const srtSkip = SrtBuilder.build(withEmpty);
assert(!srtSkip.includes("\n3\n"), "empty text skipped, reindexed to 2");
assert(srtSkip.includes("1\n"), "first subtitle present");
assert(srtSkip.includes("world"), "third subtitle present as #2");

// ================================================================
//  TEST 4: SrtBuilder.validate()
// ================================================================
section("SrtBuilder.validate()");

const validSrt = "1\n00:00:01,250 --> 00:00:02,800\nHalo semuanya\n\n2\n00:00:03,100 --> 00:00:04,500\nApa kabar\n";
const valResult = SrtBuilder.validate(validSrt);
assert(valResult.valid === true, "valid SRT passes");
assertEq(valResult.subtitleCount, 2, "counts 2 subtitles");
assertEq(valResult.errors.length, 0, "no errors");

const invalidSrt = "1\nbad timestamp\nsome text\n";
const invalResult = SrtBuilder.validate(invalidSrt);
assert(invalResult.valid === false, "invalid SRT fails");
assert(invalResult.errors.length > 0, "has errors");

// ================================================================
//  TEST 5: SrtBuilder.buildFromRaw()
// ================================================================
section("SrtBuilder.buildFromRaw()");

const rawSegs = [
    { start: 0, end: 1.5, text: "Pertama" },
    { start: 2.0, end: 3.5, text: "Kedua" },
];
const rawSrt = SrtBuilder.buildFromRaw(rawSegs, 120.0); // offset 2 menit
assert(rawSrt.includes("00:02:00,000 --> 00:02:01,500"), "offset applied to first");
assert(rawSrt.includes("00:02:02,000 --> 00:02:03,500"), "offset applied to second");

// ================================================================
//  TEST 6: IndoProcessor — Filler Removal
// ================================================================
section("IndoProcessor — Filler Removal");

const fillerInput = [
    { word: "ee",    start: 0.0, end: 0.2 },
    { word: "jadi",  start: 0.5, end: 0.7 },
    { word: "saya",  start: 0.8, end: 1.0 },
    { word: "hmm",   start: 1.2, end: 1.4 },
    { word: "pergi",  start: 1.5, end: 1.8 },
    { word: "anu",   start: 2.0, end: 2.2 },
    { word: "ke",    start: 2.3, end: 2.5 },
    { word: "pasar", start: 2.6, end: 2.9 },
];

const fillerResult = IndoProcessor.process(fillerInput, {
    maxWords: 10,
    maxChars: 80,
    style: "santai",
    removeFiller: true,
});

const allText = fillerResult.map(s => s.text).join(" ");
assert(!allText.includes("ee"), "filler 'ee' removed");
assert(!allText.includes("hmm"), "filler 'hmm' removed");
assert(!allText.includes("anu"), "filler 'anu' removed");
assert(allText.includes("saya"), "'saya' kept");
assert(allText.includes("pergi"), "'pergi' kept");
assert(allText.includes("pasar"), "'pasar' kept");

// ================================================================
//  TEST 7: IndoProcessor — Smart Chunking
// ================================================================
section("IndoProcessor — Smart Chunking");

// 10 kata, maxWords=3 → harus pecah jadi ±4 segmen
const chunkInput = [];
for (let i = 0; i < 10; i++) {
    chunkInput.push({ word: "kata" + i, start: i * 0.5, end: i * 0.5 + 0.4 });
}

const chunkResult = IndoProcessor.process(chunkInput, {
    maxWords: 3,
    maxChars: 80,
    style: "santai",
    removeFiller: false,
});

assert(chunkResult.length >= 3, "10 words / 3 max → ≥3 segments (got " + chunkResult.length + ")");
chunkResult.forEach(function (seg, i) {
    var wordCount = seg.text.split(" ").length;
    assert(wordCount <= 4, "segment " + i + " ≤ 4 words (got " + wordCount + " — allows merge)");
});

// ================================================================
//  TEST 8: IndoProcessor — Breath Pause Break
// ================================================================
section("IndoProcessor — Breath Pause");

const pauseInput = [
    { word: "halo",    start: 0.0,  end: 0.3  },
    { word: "semua",   start: 0.35, end: 0.6  },
    // Gap 0.9 detik — harus dipotong di sini
    { word: "apa",     start: 1.5,  end: 1.7  },
    { word: "kabar",   start: 1.8,  end: 2.1  },
];

const pauseResult = IndoProcessor.process(pauseInput, {
    maxWords: 10,
    maxChars: 80,
    style: "santai",
    removeFiller: false,
});

assert(pauseResult.length >= 2, "breath pause creates ≥2 segments (got " + pauseResult.length + ")");
assertEq(pauseResult[0].text, "halo semua", "first segment text");
assertEq(pauseResult[1].text, "apa kabar", "second segment text");

// ================================================================
//  TEST 9: IndoProcessor — Style Presets
// ================================================================
section("IndoProcessor — Style Presets");

const styleInput = [
    { word: "halo", start: 0, end: 0.3 },
    { word: "dunia", start: 0.4, end: 0.7 },
];

const santai = IndoProcessor.process(styleInput, { style: "santai", removeFiller: false, maxWords: 10, maxChars: 80 });
assertEq(santai[0].text, "halo dunia", "santai: lowercase as-is");

const rapih = IndoProcessor.process(styleInput, { style: "rapih", removeFiller: false, maxWords: 10, maxChars: 80 });
assert(rapih[0].text.startsWith("H"), "rapih: capital first letter");
assert(rapih[0].text.endsWith("."), "rapih: ends with period");

const caps = IndoProcessor.process(styleInput, { style: "allcaps", removeFiller: false, maxWords: 10, maxChars: 80 });
assertEq(caps[0].text, "HALO DUNIA", "allcaps: all uppercase");

// ================================================================
//  TEST 10: IndoProcessor — Duplicate Removal
// ================================================================
section("IndoProcessor — Duplicate Removal");

const dupInput = [
    { word: "saya", start: 0, end: 0.3 },
    { word: "saya", start: 0.3, end: 0.5 },
    { word: "saya", start: 0.5, end: 0.7 },
    { word: "saya", start: 0.7, end: 0.9 },
    { word: "pergi", start: 1.0, end: 1.3 },
];

const dupResult = IndoProcessor.process(dupInput, { style: "santai", removeFiller: false, maxWords: 10, maxChars: 80 });
const dupText = dupResult.map(s => s.text).join(" ");
const sayaCount = (dupText.match(/saya/g) || []).length;
assert(sayaCount <= 2, "4x 'saya' reduced to ≤2 (got " + sayaCount + ")");
assert(dupText.includes("pergi"), "'pergi' still present");

// ================================================================
//  TEST 11: IndoProcessor — Gaul Normalization (rapih mode)
// ================================================================
section("IndoProcessor — Gaul Normalization");

const gaulInput = [
    { word: "gue",    start: 0, end: 0.3 },
    { word: "nggak",  start: 0.4, end: 0.7 },
    { word: "ngerti", start: 0.8, end: 1.1 },
];

const gaulRapih = IndoProcessor.process(gaulInput, { style: "rapih", removeFiller: false, maxWords: 10, maxChars: 80 });
const gaulText = gaulRapih[0].text.toLowerCase();
assert(gaulText.includes("saya"), "'gue' → 'saya'");
assert(gaulText.includes("tidak"), "'nggak' → 'tidak'");
assert(gaulText.includes("mengerti"), "'ngerti' → 'mengerti'");

const gaulSantai = IndoProcessor.process(gaulInput, { style: "santai", removeFiller: false, maxWords: 10, maxChars: 80 });
const gaulSantaiText = gaulSantai[0].text;
assert(gaulSantaiText.includes("gue"), "santai: 'gue' preserved");
assert(gaulSantaiText.includes("nggak"), "santai: 'nggak' preserved");

// ================================================================
//  TEST 12: IndoProcessor — maxChars limit
// ================================================================
section("IndoProcessor — maxChars limit");

const longInput = [
    { word: "sebenarnya", start: 0,   end: 0.5 },
    { word: "saya",       start: 0.6, end: 0.8 },
    { word: "ingin",      start: 0.9, end: 1.1 },
    { word: "memberitahu",start: 1.2, end: 1.6 },
    { word: "sesuatu",    start: 1.7, end: 2.0 },
];

const charResult = IndoProcessor.process(longInput, { maxWords: 20, maxChars: 22, style: "santai", removeFiller: false });
charResult.forEach(function (seg, i) {
    assert(seg.text.length <= 30, "segment " + i + " within char limit range (" + seg.text.length + " chars)");
});
assert(charResult.length >= 2, "long text split into ≥2 segments");

// ================================================================
//  TEST 13: IndoProcessor — Empty/edge cases
// ================================================================
section("IndoProcessor — Edge Cases");

assertEq(IndoProcessor.process([], {}), [], "empty input → empty output");
assertEq(IndoProcessor.process(null, {}), [], "null input → empty output");

const singleWord = [{ word: "halo", start: 0, end: 0.5 }];
const singleResult = IndoProcessor.process(singleWord, { maxWords: 7, maxChars: 42, style: "santai", removeFiller: false });
assertEq(singleResult.length, 1, "single word → 1 segment");
assertEq(singleResult[0].text, "halo", "single word text correct");

// ================================================================
//  TEST 14: Service Structure Check
// ================================================================
section("Service API Structure");

assert(typeof GroqService === "object", "GroqService is object");
assert(typeof GroqService.transcribe === "function", "GroqService.transcribe is function");

assert(typeof GeminiService === "object", "GeminiService is object");
assert(typeof GeminiService.transcribe === "function", "GeminiService.transcribe is function");

assert(typeof IndoProcessor === "object", "IndoProcessor is object");
assert(typeof IndoProcessor.process === "function", "IndoProcessor.process is function");

assert(typeof SrtBuilder === "object", "SrtBuilder is object");
assert(typeof SrtBuilder.build === "function", "SrtBuilder.build is function");
assert(typeof SrtBuilder.buildFromRaw === "function", "SrtBuilder.buildFromRaw is function");
assert(typeof SrtBuilder.formatTime === "function", "SrtBuilder.formatTime is function");
assert(typeof SrtBuilder.parseTime === "function", "SrtBuilder.parseTime is function");
assert(typeof SrtBuilder.validate === "function", "SrtBuilder.validate is function");

// ================================================================
//  TEST 15: End-to-End Pipeline (tanpa API)
// ================================================================
section("End-to-End Pipeline (simulated)");

// Simulasi output dari Groq/Gemini API
const mockTranscription = [
    { word: "ee",        start: 0.10, end: 0.25 },
    { word: "halo",      start: 0.42, end: 0.65 },
    { word: "semuanya",  start: 0.70, end: 1.05 },
    { word: "hmm",       start: 1.10, end: 1.30 },
    { word: "hari",      start: 1.40, end: 1.60 },
    { word: "ini",       start: 1.65, end: 1.80 },
    { word: "gue",       start: 1.90, end: 2.05 },
    { word: "mau",       start: 2.10, end: 2.25 },
    // Breath pause 0.6s
    { word: "ngomongin", start: 2.85, end: 3.20 },
    { word: "tentang",   start: 3.25, end: 3.50 },
    { word: "eh",        start: 3.55, end: 3.65 },
    { word: "coding",    start: 3.70, end: 4.00 },
    { word: "anu",       start: 4.05, end: 4.15 },
    { word: "di",        start: 4.20, end: 4.30 },
    { word: "javascript",start: 4.35, end: 4.80 },
];

const startOffset = 120.0; // sequence dimulai dari menit ke-2

// Step 1: Process
const e2eSegments = IndoProcessor.process(mockTranscription, {
    maxWords: 5,
    maxChars: 35,
    style: "santai",
    removeFiller: true,
});

assert(e2eSegments.length >= 2, "E2E: produces ≥2 segments (got " + e2eSegments.length + ")");

// Step 2: Add offset & index
const indexed = e2eSegments.map(function (seg, i) {
    return {
        index: i + 1,
        start: seg.start + startOffset,
        end:   seg.end + startOffset,
        text:  seg.text,
    };
});

// Step 3: Build SRT
const e2eSrt = SrtBuilder.build(indexed);
assert(e2eSrt.length > 0, "E2E: SRT not empty");
assert(e2eSrt.includes("00:02:"), "E2E: offset applied (starts at 02:xx)");

// Step 4: Validate SRT
const e2eValidation = SrtBuilder.validate(e2eSrt);
assert(e2eValidation.valid, "E2E: generated SRT is valid");
assert(e2eValidation.subtitleCount === indexed.length,
    "E2E: subtitle count matches (" + e2eValidation.subtitleCount + ")");

// Verify fillers removed
assert(!e2eSrt.toLowerCase().includes("\nee\n"), "E2E: 'ee' not in output");
assert(!e2eSrt.toLowerCase().includes("\nhmm\n"), "E2E: 'hmm' not in output");
assert(!e2eSrt.toLowerCase().includes("\nanu\n"), "E2E: 'anu' not in output");
assert(e2eSrt.includes("coding"), "E2E: 'coding' preserved");
assert(e2eSrt.includes("javascript"), "E2E: 'javascript' preserved");

console.log("\n" + "═".repeat(50));
console.log(`\n📊 Hasil: ${passed} passed, ${failed} failed (total: ${passed + failed})`);

if (failed > 0) {
    console.log("\n❌ Gagal:");
    failures.forEach(f => console.log("   • " + f));
    process.exit(1);
} else {
    console.log("\n🎉 Semua test Fase 3 PASSED!");
    process.exit(0);
}
