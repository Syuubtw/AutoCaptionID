/**
 * AutoCaptionID — Test Suite Fase 5
 * Tests: API key validation, installer scripts, edge cases
 *
 * Run: node test_fase5.js
 */

const fs   = require("fs");
const path = require("path");

let passed = 0;
let failed = 0;
let total  = 0;

function test(name, fn) {
    total++;
    try {
        fn();
        passed++;
        console.log(`  ✅ ${name}`);
    } catch (e) {
        failed++;
        console.log(`  ❌ ${name}`);
        console.log(`     ${e.message}`);
    }
}

function assert(cond, msg) {
    if (!cond) throw new Error(msg || "Assertion failed");
}

function assertEqual(a, b, msg) {
    if (a !== b) throw new Error(msg || `Expected "${b}" but got "${a}"`);
}

function assertContains(str, substr, msg) {
    if (!str.includes(substr)) throw new Error(msg || `"${str}" does not contain "${substr}"`);
}

// ============================================================
//  1. API Key Validation Tests
// ============================================================

console.log("\n── API Key Validation ──");

// Simulate the validateApiKey function from main.js
function validateApiKey(engine, key) {
    if (!key || key.trim().length === 0) {
        return { valid: false, error: "API Key tidak boleh kosong." };
    }
    const trimmed = key.trim();
    if (engine === "groq") {
        if (!trimmed.startsWith("gsk_")) {
            return { valid: false, error: 'Groq API Key harus diawali dengan "gsk_". Periksa kembali key Anda.' };
        }
        if (trimmed.length < 20) {
            return { valid: false, error: "Groq API Key terlalu pendek. Pastikan Anda menyalin key yang lengkap." };
        }
    } else if (engine === "gemini") {
        if (!trimmed.startsWith("AIza") && !trimmed.startsWith("AQ.")) {
            return { valid: false, error: 'Gemini API Key harus diawali dengan "AIza" atau "AQ.". Periksa kembali key Anda.' };
        }
        if (trimmed.length < 30) {
            return { valid: false, error: "Gemini API Key terlalu pendek. Pastikan Anda menyalin key yang lengkap." };
        }
    }
    return { valid: true };
}

test("Groq: empty key → invalid", () => {
    const r = validateApiKey("groq", "");
    assert(!r.valid);
    assertContains(r.error, "kosong");
});

test("Groq: null key → invalid", () => {
    const r = validateApiKey("groq", null);
    assert(!r.valid);
});

test("Groq: wrong prefix → invalid", () => {
    const r = validateApiKey("groq", "sk_1234567890abcdefghij");
    assert(!r.valid);
    assertContains(r.error, "gsk_");
});

test("Groq: too short → invalid", () => {
    const r = validateApiKey("groq", "gsk_abc");
    assert(!r.valid);
    assertContains(r.error, "pendek");
});

test("Groq: valid key → passes", () => {
    const r = validateApiKey("groq", "gsk_1234567890abcdefghij");
    assert(r.valid);
});

test("Groq: key with spaces → trims and validates", () => {
    const r = validateApiKey("groq", "  gsk_1234567890abcdefghij  ");
    assert(r.valid);
});

test("Gemini: empty key → invalid", () => {
    const r = validateApiKey("gemini", "");
    assert(!r.valid);
});

test("Gemini: wrong prefix → invalid", () => {
    const r = validateApiKey("gemini", "sk_1234567890abcdefghijklmnopqrstuv");
    assert(!r.valid);
    assertContains(r.error, "AIza");
});

test("Gemini: too short → invalid", () => {
    const r = validateApiKey("gemini", "AIzaShort");
    assert(!r.valid);
    assertContains(r.error, "pendek");
});

test("Gemini: valid key (AIza) → passes", () => {
    const r = validateApiKey("gemini", "AIzaSyB1234567890abcdefghijklmnop");
    assert(r.valid);
});

test("Gemini: valid key (AQ.) → passes", () => {
    const r = validateApiKey("gemini", "AQ.Ab8RN6L-2GI2dAhNKMr3j_SHxADTDeBlq_sIY4A");
    assert(r.valid);
});

// ============================================================
//  2. File Structure Validation
// ============================================================

console.log("\n── File Structure Validation ──");

const ROOT = path.resolve(__dirname);

const requiredFiles = [
    ".debug",
    "CSXS/manifest.xml",
    "client/index.html",
    "client/style.css",
    "client/main.js",
    "client/lib/CSInterface.js",
    "client/services/groqService.js",
    "client/services/geminiService.js",
    "client/services/assistantService.js",
    "client/services/indoProcessor.js",
    "client/services/srtBuilder.js",
    "host/index.jsx",
    "presets/audio_mono_16k.epr",
    "install.bat",
    "uninstall.bat",
    "README.md",
    "LICENSE",
    ".gitignore",
];

requiredFiles.forEach((f) => {
    test(`File exists: ${f}`, () => {
        const full = path.join(ROOT, f);
        assert(fs.existsSync(full), `Missing: ${full}`);
    });
});

// ============================================================
//  3. Installer Script Validation
// ============================================================

console.log("\n── Installer Script Validation ──");

test("install.bat contains correct target path", () => {
    const content = fs.readFileSync(path.join(ROOT, "install.bat"), "utf-8");
    assertContains(content, "CEP\\extensions\\AutoCaptionID");
});

test("install.bat sets CSXS.11 and CSXS.12 registry", () => {
    const content = fs.readFileSync(path.join(ROOT, "install.bat"), "utf-8");
    assertContains(content, "CSXS.11");
    assertContains(content, "CSXS.12");
    assertContains(content, "PlayerDebugMode");
});

test("install.bat checks admin rights", () => {
    const content = fs.readFileSync(path.join(ROOT, "install.bat"), "utf-8");
    assertContains(content, "net session");
});

test("install.bat copies CSXS, client, host, presets", () => {
    const content = fs.readFileSync(path.join(ROOT, "install.bat"), "utf-8");
    assertContains(content, "CSXS");
    assertContains(content, "client");
    assertContains(content, "host");
    assertContains(content, "presets");
});

test("uninstall.bat asks for confirmation", () => {
    const content = fs.readFileSync(path.join(ROOT, "uninstall.bat"), "utf-8");
    assertContains(content, "CONFIRM");
});

test("uninstall.bat cleans temp files", () => {
    const content = fs.readFileSync(path.join(ROOT, "uninstall.bat"), "utf-8");
    assertContains(content, "autocaption_");
});

// ============================================================
//  4. manifest.xml Validation
// ============================================================

console.log("\n── manifest.xml Validation ──");

test("manifest.xml has enable-nodejs", () => {
    const content = fs.readFileSync(path.join(ROOT, "CSXS/manifest.xml"), "utf-8");
    assertContains(content, "--enable-nodejs");
});

test("manifest.xml has mixed-context", () => {
    const content = fs.readFileSync(path.join(ROOT, "CSXS/manifest.xml"), "utf-8");
    assertContains(content, "--mixed-context");
});

test("manifest.xml targets PPRO", () => {
    const content = fs.readFileSync(path.join(ROOT, "CSXS/manifest.xml"), "utf-8");
    assertContains(content, "PPRO");
});

// ============================================================
//  5. main.js Content Validation (Fase 5 features)
// ============================================================

console.log("\n── main.js Fase 5 Features ──");

const mainJs = fs.readFileSync(path.join(ROOT, "client/main.js"), "utf-8");

test("main.js has validateApiKey function", () => {
    assertContains(mainJs, "function validateApiKey");
});

test("main.js has checkNetwork function", () => {
    assertContains(mainJs, "function checkNetwork");
});

test("main.js has elapsed timer", () => {
    assertContains(mainJs, "startElapsedTimer");
    assertContains(mainJs, "stopElapsedTimer");
});

test("main.js has progress bar support", () => {
    assertContains(mainJs, "setProgress");
    assertContains(mainJs, "progressFill");
});

test("main.js has compatibility check", () => {
    assertContains(mainJs, "checkCompatibility");
});

test("main.js has friendly error messages for 401", () => {
    assertContains(mainJs, "401");
    assertContains(mainJs, "kadaluarsa");
});

test("main.js has friendly error messages for 429", () => {
    assertContains(mainJs, "429");
    assertContains(mainJs, "rate limit");
});

test("main.js has Fase 5 header", () => {
    assertContains(mainJs, "Fase 5");
});

// ============================================================
//  6. HTML Validation
// ============================================================

console.log("\n── HTML Validation ──");

const htmlContent = fs.readFileSync(path.join(ROOT, "client/index.html"), "utf-8");

test("HTML has progress bar track", () => {
    assertContains(htmlContent, "progressTrack");
});

test("HTML has progress bar fill", () => {
    assertContains(htmlContent, "progressFill");
});

test("HTML version is v1.1.0", () => {
    assertContains(htmlContent, "v1.1.0");
});

// ============================================================
//  7. CSS Validation
// ============================================================

console.log("\n── CSS Validation ──");

const cssContent = fs.readFileSync(path.join(ROOT, "client/style.css"), "utf-8");

test("CSS has progress-track styles", () => {
    assertContains(cssContent, ".progress-track");
});

test("CSS has progress-fill styles", () => {
    assertContains(cssContent, ".progress-fill");
});

test("CSS has indeterminate animation", () => {
    assertContains(cssContent, "indeterminate");
});

// ============================================================
//  8. ExtendScript Validation
// ============================================================

console.log("\n── ExtendScript Validation ──");

const jsxContent = fs.readFileSync(path.join(ROOT, "host/index.jsx"), "utf-8");

test("ExtendScript has getSequenceInfo", () => {
    assertContains(jsxContent, "function getSequenceInfo");
});

test("ExtendScript has exportSequenceAudio", () => {
    assertContains(jsxContent, "function exportSequenceAudio");
});

test("ExtendScript has injectCaptionTrack", () => {
    assertContains(jsxContent, "function injectCaptionTrack");
});

test("ExtendScript has findOrCreateBin", () => {
    assertContains(jsxContent, "function findOrCreateBin");
});

test("ExtendScript has AI Assistant functions", () => {
    assertContains(jsxContent, "function getProjectContext");
    assertContains(jsxContent, "function applyTimelineAction");
    assertContains(jsxContent, "function getAvailableEffects");
    assertContains(jsxContent, "function captureCurrentFrame");
    assertContains(jsxContent, "apply_video_effect");
    assertContains(jsxContent, "apply_video_transition");
    assertContains(jsxContent, "transition_interval");
    assertContains(jsxContent, "markers_interval");
    assertContains(jsxContent, "razor_at");
    assertContains(jsxContent, "set_in_out");
    assertContains(jsxContent, "save_project");
    assertContains(jsxContent, "flash_transition");
    assertContains(jsxContent, "organize_bins");
});

// ============================================================
//  9. AI Editor Assistant Validation
// ============================================================

console.log("\n── AI Editor Assistant Validation ──");

const AssistantService = require(path.join(ROOT, "client/services/assistantService.js"));

test("AssistantService exports ask and buildAssetUrl", () => {
    assert(typeof AssistantService.ask === "function");
    assert(typeof AssistantService.buildAssetUrl === "function");
    assert(Array.isArray(AssistantService.SUPPORTED_ACTIONS));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("flash_transition"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("apply_video_effect"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("apply_video_transition"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("transition_interval"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("markers_interval"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("razor_at"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("set_in_out"));
    assert(AssistantService.SUPPORTED_ACTIONS.includes("save_project"));
});

test("AssistantService has few-shot training examples", () => {
    const asstJs = fs.readFileSync(path.join(ROOT, "client/services/assistantService.js"), "utf-8");
    assertContains(asstJs, "CONTOH PEMETAAN WAJIB");
    assertContains(asstJs, "10|Dip to White");
    assertContains(asstJs, "Directional Blur|Blur Length=25");
});

test("AssistantService.buildAssetUrl builds valid search URLs", () => {
    assertContains(
        AssistantService.buildAssetUrl({ source: "pixabay_sfx", query: "camera flash" }),
        "pixabay.com/sound-effects/search/camera%20flash"
    );
    assertContains(
        AssistantService.buildAssetUrl({ source: "mixkit", query: "whoosh" }),
        "mixkit.co/free-stock-video/whoosh"
    );
    assertContains(
        AssistantService.buildAssetUrl({ source: "dafont", query: "montserrat" }),
        "dafont.com/search.php?q=montserrat"
    );
});

test("HTML has AI Assistant tab and quick prompts", () => {
    assertContains(htmlContent, "btnOpenAI");
    assertContains(htmlContent, "aiTab");
    assertContains(htmlContent, "aiChatList");
    assertContains(htmlContent, "btnAiImage");
    assertContains(htmlContent, "btnAiCaptureFrame");
    assertContains(htmlContent, "aiImageInput");
    assertContains(htmlContent, "aiImagePreview");
    assertContains(htmlContent, "assistantService.js");
});

test("ExtendScript has TICKS_PER_SECOND constant", () => {
    assertContains(jsxContent, "254016000000");
});

test("ExtendScript handles multi-level export fallback", () => {
    assertContains(jsxContent, "exportAsMediaDirect");
    assertContains(jsxContent, "candidates");
    const exportSection = jsxContent.substring(
        jsxContent.indexOf("function exportSequenceAudio"),
        jsxContent.indexOf("function injectCaptionTrack")
    );
    const labelCount = (exportSection.match(/label:/g) || []).length;
    assert(labelCount >= 3, `Expected >=3 export candidates, found ${labelCount}`);
});

// ============================================================
//  Result Summary
// ============================================================

console.log("\n══════════════════════════════════════════");
console.log(`  Total: ${total}  |  ✅ Passed: ${passed}  |  ❌ Failed: ${failed}`);
console.log("══════════════════════════════════════════\n");

process.exit(failed > 0 ? 1 : 0);
