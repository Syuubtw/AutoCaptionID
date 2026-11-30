/**
 * CSInterface.js — Adobe CEP Communication Library (Minimal Shim)
 *
 * Versi ringkas yang menyediakan API inti CSInterface untuk panel AutoCaptionID.
 * Pada produksi, ganti file ini dengan CSInterface.js resmi dari Adobe:
 * https://github.com/niceandir/niceandir-CEP-Resources/tree/master/niceandir-CEP_12.x/niceandir-CSInterface.js
 *
 * API yang diimplementasikan:
 *   - evalScript(script, callback)
 *   - getHostEnvironment()
 *   - getSystemPath(pathType)
 *   - addEventListener(type, listener)
 *   - requestOpenExtension(extensionId)
 */

/* jshint esversion: 6 */
/* exported CSInterface, SystemPath, CSEvent */

/**
 * @enum {string} SystemPath
 */
var SystemPath = {
    USER_DATA:       "userData",
    COMMON_FILES:    "commonFiles",
    MY_DOCUMENTS:    "myDocuments",
    APPLICATION:     "application",
    EXTENSION:       "extension",
    HOST_APPLICATION: "hostApplication",
};

/**
 * @constructor CSEvent
 * @param {string} type
 * @param {string} scope
 */
function CSEvent(type, scope) {
    this.type  = type  || "";
    this.scope = scope || "APPLICATION";
    this.data  = "";
}

/**
 * @constructor CSInterface
 */
function CSInterface() {}

/**
 * Evaluasi ExtendScript di host application.
 * @param {string} script - Kode ExtendScript.
 * @param {function} [callback] - Callback dengan hasil (string).
 */
CSInterface.prototype.evalScript = function (script, callback) {
    if (window.__adobe_cep__) {
        // Runtime CEP sesungguhnya
        window.__adobe_cep__.evalScript(script, callback);
    } else {
        // Fallback untuk testing di browser biasa
        console.warn("[CSInterface] No CEP runtime. Script:", script);
        if (typeof callback === "function") {
            callback("EvalScript error.");
        }
    }
};

/**
 * Mendapatkan informasi host environment.
 * @returns {Object} { appName, appVersion, appLocale, appUILocale, appId, isAppOnline }
 */
CSInterface.prototype.getHostEnvironment = function () {
    if (window.__adobe_cep__) {
        try {
            var envStr = window.__adobe_cep__.getHostEnvironment();
            return JSON.parse(envStr);
        } catch (e) {
            console.error("[CSInterface] getHostEnvironment parse error:", e);
        }
    }
    // Fallback
    return {
        appName:     "PPRO",
        appVersion:  "0.0.0",
        appLocale:   "id_ID",
        appUILocale: "id_ID",
        appId:       "PPRO",
        isAppOnline: true,
    };
};

/**
 * Mendapatkan system path tertentu.
 * @param {string} pathType - Salah satu dari SystemPath enum.
 * @returns {string}
 */
CSInterface.prototype.getSystemPath = function (pathType) {
    if (window.__adobe_cep__) {
        return window.__adobe_cep__.getSystemPath(pathType);
    }
    return "";
};

/**
 * Mendaftarkan event listener untuk event CEP.
 * @param {string} type - Tipe event.
 * @param {function} listener - Callback.
 * @param {Object} [obj] - Context object.
 */
CSInterface.prototype.addEventListener = function (type, listener, obj) {
    if (window.__adobe_cep__) {
        window.__adobe_cep__.addEventListener(type, listener, obj);
    }
};

/**
 * Menghapus event listener.
 * @param {string} type
 * @param {function} listener
 * @param {Object} [obj]
 */
CSInterface.prototype.removeEventListener = function (type, listener, obj) {
    if (window.__adobe_cep__) {
        window.__adobe_cep__.removeEventListener(type, listener, obj);
    }
};

/**
 * Men-dispatch event ke host / panel lain.
 * @param {CSEvent} event
 */
CSInterface.prototype.dispatchEvent = function (event) {
    if (window.__adobe_cep__) {
        if (typeof event.data === "object") {
            event.data = JSON.stringify(event.data);
        }
        window.__adobe_cep__.dispatchEvent(event);
    }
};

/**
 * Meminta untuk membuka extension lain.
 * @param {string} extensionId
 */
CSInterface.prototype.requestOpenExtension = function (extensionId) {
    if (window.__adobe_cep__) {
        window.__adobe_cep__.requestOpenExtension(extensionId);
    }
};

/**
 * Menutup extension ini.
 */
CSInterface.prototype.closeExtension = function () {
    if (window.__adobe_cep__) {
        window.__adobe_cep__.closeExtension();
    }
};
