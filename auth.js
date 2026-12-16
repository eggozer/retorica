// --- RETÓRICA AUTHENTICATION & DEFENSE ENGINE (auth.js - V2026) ---
var RetoricaAuth = {
    state: { mode: 'email' },

    // ==========================================
    // SECCIÓN 1: CICLO DE VIDA Y MODOS DE ACCESO
    // ==========================================
    initLifecycle: function() {
        var self = this;
        var currentActive = localStorage.getItem('ret_session_active');
        if (currentActive) {
            this.grantAccess(currentActive);
        }

        var btnGoogle = document.getElementById('btn-mode-google');
        var btnPhone  = document.getElementById('btn-mode-phone');
        var btnDual   = document.getElementById('btn-mode-dual');

        if (btnGoogle) {
            btnGoogle.onclick = function(e) { if (e) e.preventDefault(); self.switchAccessMode('email'); };
        }
        if (btnPhone) {
            btnPhone.onclick = function(e) { if (e) e.preventDefault(); self.switchAccessMode('phone'); };
        }
        if (btnDual) {
            btnDual.onclick = function(e) { if (e) e.preventDefault(); self.switchAccessMode('dual'); };
        }

        this.switchAccessMode('email');
    },

    getTxt: function(key, fallback) {
        if (typeof RetoricaI18n !== 'undefined' && RetoricaI18n.db && RetoricaI18n.db[RetoricaI18n.currentLang]) {
            return RetoricaI18n.db[RetoricaI18n.currentLang][key] || fallback;
        }
        return fallback;
    },

    switchAccessMode: function(mode) {
        this.state.mode = mode;
        var containerEmail = document.getElementById('group-input-email');
        var containerPhone = document.getElementById('group-input-phone');
        var containerPass  = document.getElementById('group-input-password');

        var btnGoogle = document.getElementById('btn-mode-google');
        var btnPhone  = document.getElementById('btn-mode-phone');
        var btnDual   = document.getElementById('btn-mode-dual');

        if (btnGoogle) btnGoogle.style.opacity = (mode === 'email') ? '1' : '0.4';
        if (btnPhone)  btnPhone.style.opacity  = (mode === 'phone') ? '1' : '0.4';
        if (btnDual)   btnDual.style.opacity   = (mode === 'dual')  ? '1' : '0.4';

        if (mode === 'email') {
            if (containerEmail) containerEmail.style.display = 'block';
            if (containerPhone) containerPhone.style.display = 'none';
        } else if (mode === 'phone') {
            if (containerEmail) containerEmail.style.display = 'none';
            if (containerPhone) containerPhone.style.display = 'block';
        } else if (mode === 'dual') {
            if (containerEmail) containerEmail.style.display = 'block';
            if (containerPhone) containerPhone.style.display = 'block';
        }

        if (containerPass) containerPass.style.display = 'block';
    },

    // ==========================================
    // SECCIÓN 2: PROCESAMIENTO Y VALIDACIÓN
    // ==========================================
    process: function() {
        var emailVal = document.getElementById('auth-input-email') ? document.getElementById('auth-input-email').value.trim() : '';
        var phoneVal = document.getElementById('auth-input-phone') ? document.getElementById('auth-input-phone').value.trim() : '';

        var finalUid = '';

        if (this.state.mode === 'email') {
            if (!emailVal || emailVal.indexOf('@') === -1) {
                alert(this.getTxt('errInvalidEmail', "Ingresa un correo electrónico válido."));
                return;
            }
            finalUid = emailVal;
        } else if (this.state.mode === 'phone') {
            var cleanPhone = phoneVal.replace(/\D/g, '');
            if (cleanPhone.length < 7) {
                alert(this.getTxt('errInvalidPhone', "Ingresa un número celular válido."));
                return;
            }
            finalUid = "+" + cleanPhone;
        } else if (this.state.mode === 'dual') {
            var cleanPhoneDual = phoneVal.replace(/\D/g, '');
            if (!emailVal || emailVal.indexOf('@') === -1 || cleanPhoneDual.length < 7) {
                alert(this.getTxt('errInvalidDual', "Ingresa un email válido y un número de celular."));
                return;
            }
            finalUid = emailVal + " | +" + cleanPhoneDual;
        }

        var banList = JSON.parse(localStorage.getItem('ret_ban_list') || '[]');
        if (banList.indexOf(finalUid) > -1 || banList.indexOf(emailVal) > -1) {
            alert(this.getTxt('errBanned', "Este acceso se encuentra restringido por seguridad."));
            return;
        }

        var profile = {
            id: finalUid,
            loginType: this.state.mode,
            lastAccess: new Date().toISOString()
        };
        localStorage.setItem('ret_profile_' + finalUid, JSON.stringify(profile));

        this.grantAccess(finalUid);
    },

    grantAccess: function(uid) {
        window.retoricaActiveUser = uid;
        localStorage.setItem('ret_session_active', uid);

        var lockScreen = document.getElementById('auth-layer-screen');
        if (lockScreen) lockScreen.style.display = 'none';

        var displayUser = document.getElementById('display-user-name');
        if (displayUser) displayUser.innerText = uid;

        if (typeof RetoricaStorage !== 'undefined') {
            RetoricaStorage.refreshLibrary();

            setTimeout(function() {
                RetoricaStorage.getAllDocs(function(docs) {
                    if (docs.length === 0) {
                        console.log("Base de datos local vacía. Intentando recuperar desde la nube...");
                        if (typeof RetoricaUI !== 'undefined') RetoricaUI.notify("Recuperando archivos...");
                        RetoricaStorage.manualSync();
                    }
                });
            }, 800);
        }

        if (typeof RetoricaUI !== 'undefined') {
            RetoricaUI.notify("Sesión activada ✓");
        }
    },

    logout: function() {
        localStorage.removeItem('ret_session_active');
        location.reload();
    }
};

// ==========================================
// SECCIÓN 3: MOTOR CRIPTOGRÁFICO E2EE
// ==========================================
var RetoricaCrypto = {
    hasWebCrypto: function() {
        return !!(
            typeof window !== 'undefined' &&
            window.crypto &&
            window.crypto.subtle &&
            typeof TextEncoder !== 'undefined' &&
            typeof TextDecoder !== 'undefined' &&
            typeof Promise !== 'undefined'
        );
    },

    _utf8ToBase64: function(str) {
        try {
            return btoa(unescape(encodeURIComponent(str)));
        } catch (e) {
            return btoa(String(str || ''));
        }
    },

    _base64ToUtf8: function(b64) {
        try {
            return decodeURIComponent(escape(atob(b64)));
        } catch (e) {
            return atob(String(b64 || ''));
        }
    },

    getKey: function(rawUid) {
        var enc = new TextEncoder();
        return window.crypto.subtle.importKey(
            "raw",
            enc.encode(rawUid + "_RETORICA_SALT_2026"),
            { name: "PBKDF2" },
            false,
            ["deriveKey"]
        ).then(function(keyMaterial) {
            return window.crypto.subtle.deriveKey(
                {
                    name: "PBKDF2",
                    salt: enc.encode("RETORICA_SECURE_SALT"),
                    iterations: 100000,
                    hash: "SHA-256"
                },
                keyMaterial,
                { name: "AES-GCM", length: 256 },
                false,
                ["encrypt", "decrypt"]
            );
        });
    },

    encryptData: function(plainText, rawUid) {
        var self = this;
        if (!this.hasWebCrypto()) {
            return Promise.resolve(this._utf8ToBase64(plainText));
        }
        return this.getKey(rawUid).then(function(key) {
            var iv = window.crypto.getRandomValues(new Uint8Array(12));
            var enc = new TextEncoder();
            return window.crypto.subtle.encrypt(
                { name: "AES-GCM", iv: iv },
                key,
                enc.encode(plainText)
            ).then(function(encrypted) {
                var cipherArray = new Uint8Array(encrypted);
                var combined = new Uint8Array(iv.length + cipherArray.length);
                combined.set(iv, 0);
                combined.set(cipherArray, iv.length);

                var chars = [];
                for (var i = 0; i < combined.length; i++) {
                    chars.push(String.fromCharCode(combined[i]));
                }
                return btoa(chars.join(''));
            });
        }).catch(function(e) {
            console.error("Error al cifrar:", e);
            return self._utf8ToBase64(plainText);
        });
    },

    decryptData: function(cipherBase64, rawUid) {
        var self = this;
        if (!this.hasWebCrypto()) {
            return Promise.resolve(this._base64ToUtf8(cipherBase64));
        }
        return this.getKey(rawUid).then(function(key) {
            var binaryString = atob(cipherBase64);
            var combined = new Uint8Array(binaryString.length);
            for (var i = 0; i < binaryString.length; i++) {
                combined[i] = binaryString.charCodeAt(i);
            }

            var iv = combined.slice ? combined.slice(0, 12) : combined.subarray(0, 12);
            var cipherData = combined.slice ? combined.slice(12) : combined.subarray(12);

            return window.crypto.subtle.decrypt(
                { name: "AES-GCM", iv: iv },
                key,
                cipherData
            ).then(function(decrypted) {
                var dec = new TextDecoder();
                return dec.decode(decrypted);
            });
        }).catch(function(e) {
            console.error("Error al descifrar:", e);
            return self._base64ToUtf8(cipherBase64);
        });
    }
};
