var autoSaveTimeout = null;

// Variable y listener global para PWA
var deferredPWAPrompt = null;

window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredPWAPrompt = e;
    var installBtn = document.getElementById('pwa-install-wrapper');
    if (installBtn) installBtn.style.display = 'inline-flex';
});

function retoricaClosest(node, selectorList) {
    var curr = node;
    while (curr && curr.nodeType !== 1) {
        curr = curr.parentNode;
    }
    if (!curr || !selectorList) return null;
    var selectors = selectorList.split(',');
    while (curr && curr.nodeType === 1) {
        for (var i = 0; i < selectors.length; i++) {
            var sel = selectors[i].replace(/^\s+|\s+$/g, '');
            if (!sel) continue;
            if (sel.charAt(0) === '#') {
                if (curr.id === sel.substring(1)) return curr;
            } else if (sel.charAt(0) === '.') {
                var cls = sel.substring(1);
                var cName = ' ' + (curr.className || '') + ' ';
                if (cName.indexOf(' ' + cls + ' ') !== -1) return curr;
            } else {
                if ((curr.tagName || '').toUpperCase() === sel.toUpperCase()) return curr;
            }
        }
        if (curr.tagName === 'BODY' || curr.tagName === 'HTML') break;
        curr = curr.parentNode;
    }
    return null;
}

function retoricaHasClass(el, cls) {
    if (!el || !cls) return false;
    if (el.classList && el.classList.contains) return el.classList.contains(cls);
    return (' ' + (el.className || '') + ' ').indexOf(' ' + cls + ' ') !== -1;
}

function retoricaAddClass(el, cls) {
    if (!el || !cls) return;
    if (el.classList && el.classList.add) {
        el.classList.add(cls);
        return;
    }
    if (!retoricaHasClass(el, cls)) {
        el.className = ((el.className || '') + ' ' + cls).replace(/^\s+|\s+$/g, '');
    }
}

function retoricaRemoveClass(el, cls) {
    if (!el || !cls) return;
    if (el.classList && el.classList.remove) {
        el.classList.remove(cls);
        return;
    }
    var parts = (el.className || '').split(/\s+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
        if (parts[i] && parts[i] !== cls) out.push(parts[i]);
    }
    el.className = out.join(' ');
}

function retoricaToggleClass(el, cls) {
    if (!el || !cls) return false;
    if (retoricaHasClass(el, cls)) {
        retoricaRemoveClass(el, cls);
        return false;
    } else {
        retoricaAddClass(el, cls);
        return true;
    }
}

var RetoricaUI = {
    state: { zoom: 1.0, touchStartX: 0, touchEndX: 0 },

    // ==========================================
    // SECCIÓN 1: INICIALIZACIÓN Y CICLO DE VIDA
    // ==========================================
    init: function() {
        var editor = document.getElementById('editor-body');
        var titleInput = document.getElementById('editor-title');

        if (typeof RetoricaI18n !== 'undefined' && typeof RetoricaI18n.init === 'function') {
            RetoricaI18n.init();
        }

        if (editor) {
            editor.oninput = function() {
                RetoricaUI.updateCounters();
                RetoricaUI.triggerAutoSave();
                RetoricaUI._syncActiveCellFromSelection();
                RetoricaUI._updateTableCursorBadgePos();
            };

            editor.addEventListener('paste', function(e) {
                var clipboardData = e.clipboardData || window.clipboardData;
                if (!clipboardData) return;

                var plainText = clipboardData.getData('text/plain');
                if (typeof plainText !== 'string') return;

                e.preventDefault();

                var cleanText = plainText
                    .replace(/\r\n/g, '\n')
                    .replace(/\r/g, '\n')
                    .replace(/\n{3,}/g, '\n\n');

                editor.focus();

                var inserted = false;
                if (typeof document.execCommand === 'function') {
                    try {
                        inserted = document.execCommand('insertText', false, cleanText);
                    } catch (err) {
                        inserted = false;
                    }
                }

                if (!inserted) {
                    var sel = window.getSelection ? window.getSelection() : null;
                    if (sel && sel.rangeCount > 0) {
                        var range = sel.getRangeAt(0);
                        if (editor.contains(range.commonAncestorContainer)) {
                            range.deleteContents();
                            var frag = document.createDocumentFragment();
                            var lines = cleanText.split('\n');
                            for (var i = 0; i < lines.length; i++) {
                                if (i > 0) {
                                    frag.appendChild(document.createElement('br'));
                                }
                                frag.appendChild(document.createTextNode(lines[i]));
                            }
                            var lastNode = frag.lastChild;
                            range.insertNode(frag);
                            if (lastNode) {
                                range.setStartAfter(lastNode);
                                range.collapse(true);
                                sel.removeAllRanges();
                                sel.addRange(range);
                            }
                        } else {
                            editor.appendChild(document.createTextNode(cleanText));
                        }
                    } else {
                        editor.appendChild(document.createTextNode(cleanText));
                    }
                }

                RetoricaUI.updateCounters();
                RetoricaUI.triggerAutoSave();
            });
        }
        if (titleInput) {
            titleInput.oninput = function() {
                RetoricaUI.triggerAutoSave();
            };
        }

        var lastDocId = localStorage.getItem('retorica_last_doc_id');
        if (lastDocId && typeof RetoricaStorage !== 'undefined' && typeof RetoricaStorage.loadDoc === 'function') {
            RetoricaStorage.loadDoc(lastDocId);
        }

        var unifiedContainer = document.getElementById('unified-sel-container');
        if (unifiedContainer) {
            unifiedContainer.onclick = function(e) {
                if (e.target === unifiedContainer && editor) {
                    editor.focus();
                }
            };
        }

        this._loadLastUsedColor();
        this.initTableEditor();
        this.initTouchGestures();
        this.initViewportFix();
        this.updateCounters();

        if (typeof RetoricaAuth !== 'undefined' && typeof RetoricaAuth.initLifecycle === 'function') {
            RetoricaAuth.initLifecycle();
        }
    },

    // ==========================================
    // SECCIÓN 2: FORMATO, COLOR (PALETA + ÚLTIMO COLOR) Y TABLAS
    // ==========================================
    _lastUsedColor: '#ff6600',
    _colorPalette: [
        '#ff6600', '#d50000', '#fbbf24', '#22c55e',
        '#00d2ff', '#3b82f6', '#a855f7', '#ec4899',
        '#f3f4f6', '#a0aec0', '#2d3748', '#1a202c'
    ],
    _colorPanelEl: null,
    _colorTargetContext: 'text',
    _savedColorRange: null,

    _loadLastUsedColor: function() {
        try {
            var saved = localStorage.getItem('retorica_last_color');
            if (saved) this._lastUsedColor = saved;
        } catch (err) {}
    },

    _saveLastUsedColor: function(hexColor) {
        this._lastUsedColor = hexColor;
        try {
            localStorage.setItem('retorica_last_color', hexColor);
        } catch (err) {}
    },

    setFontSize: function(size) {
        var editor = document.getElementById('editor-body');
        try { document.execCommand('fontSize', false, size); } catch (err) {}
        if (editor) editor.focus();
    },

    _captureEditorSelectionRange: function() {
        var editor = document.getElementById('editor-body');
        this._savedColorRange = null;
        if (!editor || !window.getSelection) return;
        try {
            var sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                var range = sel.getRangeAt(0);
                if (editor.contains(range.commonAncestorContainer) && !range.collapsed) {
                    this._savedColorRange = range.cloneRange();
                }
            }
        } catch (err) {}
    },

    _restoreEditorSelectionRange: function() {
        if (!this._savedColorRange || !window.getSelection) return;
        try {
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(this._savedColorRange);
        } catch (err) {}
    },

    _ensureColorPalettePanel: function() {
        if (this._colorPanelEl) return this._colorPanelEl;
        var self = this;

        var panel = document.createElement('div');
        panel.id = 'retorica-color-palette-panel';
        panel.className = 'retorica-ui-modal';
        panel.setAttribute('contenteditable', 'false');

        var header = document.createElement('div');
        header.className = 'retorica-ui-modal-title';
        header.innerHTML = '<span>PALETA DE COLORES</span>';

        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'retorica-ui-chip';
        closeBtn.style.cssText = 'flex:0 0 auto;min-width:auto;padding:3px 9px;';
        closeBtn.innerText = '✕';
        closeBtn.onclick = function() { self._hideColorPalettePanel(); };
        header.appendChild(closeBtn);

        var swatchGrid = document.createElement('div');
        swatchGrid.className = 'retorica-swatch-grid';
        swatchGrid.id = 'retorica-swatch-grid';

        for (var i = 0; i < this._colorPalette.length; i++) {
            (function(hex) {
                var sw = document.createElement('button');
                sw.type = 'button';
                sw.className = 'retorica-swatch-btn';
                sw.setAttribute('data-hex', hex);
                sw.style.backgroundColor = hex;
                sw.title = hex;
                sw.onclick = function() {
                    self._applyColorFromPalette(hex);
                };
                swatchGrid.appendChild(sw);
            })(this._colorPalette[i]);
        }

        var actionsRow = document.createElement('div');
        actionsRow.className = 'retorica-ui-row';
        actionsRow.style.marginBottom = '0';

        var reapplyBtn = document.createElement('button');
        reapplyBtn.type = 'button';
        reapplyBtn.id = 'retorica-reapply-color-btn';
        reapplyBtn.className = 'retorica-ui-chip is-selected';
        reapplyBtn.innerText = 'USAR ÚLTIMO COLOR';
        reapplyBtn.onclick = function() {
            self._applyColorFromPalette(self._lastUsedColor || '#ff6600');
        };

        var customBtn = document.createElement('button');
        customBtn.type = 'button';
        customBtn.className = 'retorica-ui-chip';
        customBtn.innerText = 'MÁS COLORES';
        customBtn.onclick = function() {
            var nativePicker = document.getElementById('font-color-picker');
            if (nativePicker) {
                nativePicker.value = self._lastUsedColor || '#ff6600';
                nativePicker.click();
            }
        };

        actionsRow.appendChild(reapplyBtn);
        actionsRow.appendChild(customBtn);

        panel.appendChild(header);
        panel.appendChild(swatchGrid);
        panel.appendChild(actionsRow);

        document.body.appendChild(panel);
        this._colorPanelEl = panel;
        return panel;
    },

    _refreshColorSwatchesUI: function() {
        var grid = document.getElementById('retorica-swatch-grid');
        if (!grid) return;
        var btns = grid.getElementsByTagName('button');
        for (var i = 0; i < btns.length; i++) {
            var h = btns[i].getAttribute('data-hex');
            if (h && h.toLowerCase() === String(this._lastUsedColor || '').toLowerCase()) {
                if (btns[i].className.indexOf('is-active-color') === -1) {
                    btns[i].className += ' is-active-color';
                }
            } else {
                btns[i].className = btns[i].className.replace(/\s*is-active-color\b/g, '');
            }
        }
        var reapplyBtn = document.getElementById('retorica-reapply-color-btn');
        if (reapplyBtn) {
            reapplyBtn.style.borderColor = this._lastUsedColor || '#ff6600';
        }
    },

    _openColorPalette: function(contextMode, onColorChosen) {
        this._colorTargetContext = contextMode || 'text';
        this._onColorSelectedCallback = onColorChosen || null;
        this._captureEditorSelectionRange();
        var panel = this._ensureColorPalettePanel();
        this._refreshColorSwatchesUI();
        panel.className = 'retorica-ui-modal is-visible';
        panel.style.setProperty('display', 'block', 'important');
        this._positionFloatingElementAboveKeyboard(panel, 118);
    },

    _hideColorPalettePanel: function() {
        if (this._colorPanelEl) {
            this._colorPanelEl.className = 'retorica-ui-modal';
            this._colorPanelEl.style.setProperty('display', 'none', 'important');
        }
        this._onColorSelectedCallback = null;
    },

    _applyColorFromPalette: function(color) {
        if (!color) return;
        this._saveLastUsedColor(color);
        this._refreshColorSwatchesUI();

        if (typeof this._onColorSelectedCallback === 'function') {
            this._onColorSelectedCallback(color);
            return;
        }

        this.setFontColor(color, true);
    },

    triggerColorPicker: function() {
        var panel = this._ensureColorPalettePanel();
        var isOpen = panel.className.indexOf('is-visible') !== -1;
        if (isOpen && this._colorTargetContext === 'text') {
            this._hideColorPalettePanel();
            return;
        }
        this._openColorPalette('text', null);
    },

    setFontColor: function(color, keepPaletteOpen) {
        var editor = document.getElementById('editor-body');
        if (!editor) return;

        this._saveLastUsedColor(color);
        editor.focus();

        this._restoreEditorSelectionRange();

        if (typeof document.execCommand === 'function') {
            try {
                document.execCommand('foreColor', false, color === '#ff0000' ? '#fe0000' : '#000000');
                document.execCommand('foreColor', false, color);
            } catch (err) {}
        }

        this._refreshColorSwatchesUI();
        this.updateCounters();
        this.triggerAutoSave();
        if (!keepPaletteOpen) {
            this._hideColorPalettePanel();
        }
    },

    // ==========================================
    // TABLAS: MARCA INDICADORA, BARRA FLOTANTE Y CONTROLES UI
    // ==========================================
    _activeTableCell: null,
    _tableToolbarEl: null,
    _tableCursorBadgeEl: null,
    _tableOptionsModalEl: null,
    _onColorSelectedCallback: null,

    _closestByTag: function(node, tagList) {
        var curr = node;
        while (curr && curr.nodeType !== 1) {
            curr = curr.parentNode;
        }
        while (curr && curr.nodeType === 1) {
            var tag = (curr.tagName || '').toUpperCase();
            for (var i = 0; i < tagList.length; i++) {
                if (tag === tagList[i]) return curr;
            }
            if (tag === 'DIV' && curr.id === 'editor-body') break;
            curr = curr.parentNode;
        }
        return null;
    },

    _syncActiveCellFromSelection: function() {
        var editor = document.getElementById('editor-body');
        if (!editor) return null;
        if (this._activeTableCell && editor.contains(this._activeTableCell)) {
            return this._activeTableCell;
        }
        if (window.getSelection) {
            try {
                var sel = window.getSelection();
                if (sel && sel.rangeCount > 0) {
                    var node = sel.anchorNode || sel.getRangeAt(0).commonAncestorContainer;
                    var cell = this._closestByTag(node, ['TD', 'TH']);
                    if (cell && editor.contains(cell)) {
                        this._activeTableCell = cell;
                        return cell;
                    }
                }
            } catch (err) {}
        }
        return null;
    },

    _adjacentRow: function(tr, dir) {
        var curr = tr ? (dir === -1 ? tr.previousSibling : tr.nextSibling) : null;
        while (curr) {
            if (curr.nodeType === 1 && (curr.tagName || '').toUpperCase() === 'TR') {
                return curr;
            }
            curr = dir === -1 ? curr.previousSibling : curr.nextSibling;
        }
        return null;
    },

    _getKeyboardInsetPx: function() {
        var inset = 0;
        if (window.visualViewport) {
            var vv = window.visualViewport;
            var diff = window.innerHeight - (vv.height + (vv.offsetTop || 0));
            if (diff > 60) {
                inset = Math.round(diff);
            }
        }
        return inset;
    },

    _positionFloatingElementAboveKeyboard: function(elem, baseBottomPx) {
        if (!elem) return;
        var hasCustomPosX = false;
        var hasCustomPosY = false;
        try {
            hasCustomPosX = localStorage.getItem('retorica_table_bar_x') !== null;
            hasCustomPosY = localStorage.getItem('retorica_table_bar_y') !== null;
        } catch (err) {}

        var kbInset = this._getKeyboardInsetPx();
        var targetBottom = (baseBottomPx || 52) + kbInset;
        var maxBottom = Math.max(12, window.innerHeight - (elem.offsetHeight || 70) - 10);
        if (targetBottom > maxBottom) targetBottom = maxBottom;

        if (elem.id === 'retorica-table-toolbar' && hasCustomPosX && hasCustomPosY) {
            if (typeof window.RetoricaDragManager !== 'undefined' && window.RetoricaDragManager.applySaved) {
                window.RetoricaDragManager.applySaved(elem);
            }
            return;
        }

        elem.style.setProperty('left', '50%', 'important');
        elem.style.setProperty('top', 'auto', 'important');
        elem.style.setProperty('bottom', targetBottom + 'px', 'important');
        elem.style.setProperty('transform', 'translateX(-50%)', 'important');
    },

    _ensureTableCursorBadge: function() {
        var badge = document.getElementById('retorica-table-cursor-badge');
        var self = this;
        if (!badge) {
            badge = document.createElement('div');
            badge.id = 'retorica-table-cursor-badge';
            badge.setAttribute('contenteditable', 'false');
            badge.innerHTML = '▾ TABLA';
            document.body.appendChild(badge);
        }
        if (!badge.getAttribute('data-bound')) {
            badge.setAttribute('data-bound', '1');
            var openMenuFromBadge = function(e) {
                if (e) {
                    if (e.preventDefault) e.preventDefault();
                    if (e.stopPropagation) e.stopPropagation();
                }
                var cell = self._syncActiveCellFromSelection();
                if (!cell) {
                    var editor = document.getElementById('editor-body');
                    cell = editor ? editor.querySelector('td, th') : null;
                    if (cell) self._activeTableCell = cell;
                }
                if (self._activeTableCell) {
                    self._showTableToolbar();
                }
            };
            badge.addEventListener('pointerdown', openMenuFromBadge, false);
            badge.addEventListener('touchend', openMenuFromBadge, false);
            badge.addEventListener('click', openMenuFromBadge, false);
        }
        this._tableCursorBadgeEl = badge;
        return badge;
    },

    _updateTableCursorBadgePos: function() {
        var badge = this._ensureTableCursorBadge();
        var cell = this._syncActiveCellFromSelection();
        var editor = document.getElementById('editor-body');
        if (!cell || !editor || !editor.contains(cell)) {
            badge.className = '';
            badge.style.setProperty('display', 'none', 'important');
            return;
        }

        var rect = cell.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) {
            badge.className = '';
            badge.style.setProperty('display', 'none', 'important');
            return;
        }

        var topPx = Math.max(66, rect.top - 24);
        var maxTop = window.innerHeight - 38;
        if (topPx > maxTop) topPx = Math.max(66, rect.bottom + 4);

        var leftPx = Math.max(10, Math.min(window.innerWidth - 88, rect.left));
        badge.style.setProperty('top', topPx + 'px', 'important');
        badge.style.setProperty('left', leftPx + 'px', 'important');
        badge.style.setProperty('display', 'inline-flex', 'important');
        if (badge.className.indexOf('is-visible') === -1) {
            badge.className += ' is-visible';
        }
    },

    _ensureTableOptionsModal: function() {
        if (this._tableOptionsModalEl) return this._tableOptionsModalEl;
        var modal = document.createElement('div');
        modal.id = 'retorica-table-options-modal';
        modal.className = 'retorica-ui-modal';
        modal.setAttribute('contenteditable', 'false');
        document.body.appendChild(modal);
        this._tableOptionsModalEl = modal;
        return modal;
    },

    _hideTableOptionsModal: function() {
        if (this._tableOptionsModalEl) {
            this._tableOptionsModalEl.className = 'retorica-ui-modal';
            this._tableOptionsModalEl.style.setProperty('display', 'none', 'important');
            this._tableOptionsModalEl.innerHTML = '';
        }
    },

    _openTableOptionsModal: function(titleText, contentBuilderFn) {
        var self = this;
        var modal = this._ensureTableOptionsModal();
        modal.innerHTML = '';

        var head = document.createElement('div');
        head.className = 'retorica-ui-modal-title';
        head.innerHTML = '<span>' + titleText + '</span>';

        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'retorica-ui-chip';
        closeBtn.style.cssText = 'flex:0 0 auto;min-width:auto;padding:3px 9px;';
        closeBtn.innerText = '✕';
        closeBtn.onclick = function() { self._hideTableOptionsModal(); };
        head.appendChild(closeBtn);

        modal.appendChild(head);
        contentBuilderFn(modal);

        modal.className = 'retorica-ui-modal is-visible';
        modal.style.setProperty('display', 'block', 'important');
        this._positionFloatingElementAboveKeyboard(modal, 122);
    },

    initTableEditor: function() {
        var editor = document.getElementById('editor-body');
        var self = this;
        if (!editor) return;

        this._ensureTableCursorBadge();

        if (!this._tableToolbarEl) {
            var bar = document.createElement('div');
            bar.id = 'retorica-table-toolbar';
            bar.className = 'retorica-table-toolbar';
            bar.setAttribute('contenteditable', 'false');
            bar.setAttribute('data-pos-key-x', 'retorica_table_bar_x');
            bar.setAttribute('data-pos-key-y', 'retorica_table_bar_y');

            var grip = document.createElement('div');
            grip.className = 'retorica-drag-grip';
            grip.title = 'Arrastrar barra de tabla';
            grip.setAttribute('aria-label', 'Arrastrar barra de tabla');
            grip.innerHTML = '<span></span><span></span><span></span>';
            bar.appendChild(grip);

            var makeRoundTableBtn = function(labelText, useMarquee, title, svgPath, fn) {
                var wrap = document.createElement('div');
                wrap.className = 'btn-wrapper-3d';

                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn-round-3d';
                b.title = title;
                b.setAttribute('aria-label', title);
                b.innerHTML = '<svg class="svg-retorica-icon" viewBox="0 0 24 24">' + svgPath + '</svg>';
                b.onclick = function(ev) {
                    if (ev) {
                        if (ev.preventDefault) ev.preventDefault();
                        if (ev.stopPropagation) ev.stopPropagation();
                    }
                    fn();
                };

                var lbl = document.createElement('div');
                lbl.className = 'btn-label-3d';
                if (useMarquee) {
                    lbl.innerHTML = '<span class="scroll-txt">' + labelText + '</span>';
                } else {
                    lbl.innerText = labelText;
                }

                wrap.appendChild(b);
                wrap.appendChild(lbl);
                return wrap;
            };

            bar.appendChild(makeRoundTableBtn('+ Fila', false, 'Agregar fila debajo', '<path d="M4 6h16v4H4V6zm0 6h16v2H4v-2zm7 4h2v3h3v2h-3v3h-2v-3H8v-2h3v-3z"/>', function() { self._tableAddRow(); }));
            bar.appendChild(makeRoundTableBtn('- Fila', false, 'Borrar fila actual', '<path d="M4 6h16v4H4V6zm0 6h16v2H4v-2zm5 6h6v2H9v-2z"/>', function() { self._tableDeleteRow(); }));
            bar.appendChild(makeRoundTableBtn('+ Col', false, 'Agregar columna a la derecha', '<path d="M6 4h4v16H6V4zm6 0h2v16h-2V4zm5 7h3v-3h2v3h3v2h-3v3h-2v-3h-3v-2z"/>', function() { self._tableAddCol(); }));
            bar.appendChild(makeRoundTableBtn('- Col', false, 'Borrar columna actual', '<path d="M6 4h4v16H6V4zm6 0h2v16h-2V4zm6 7h5v2h-5v-2z"/>', function() { self._tableDeleteCol(); }));
            bar.appendChild(makeRoundTableBtn('Borde', false, 'Grosor y color (celda o tabla)', '<path d="M3 3v18h18V3H3zm16 16H5V5h14v14zM7 7h10v2H7V7zm0 4h10v2H7v-2zm0 4h7v2H7v-2z"/>', function() { self._tableEditBorders(); }));
            bar.appendChild(makeRoundTableBtn('Celda', false, 'Vaciar o eliminar celda activa', '<path d="M4 4h16v16H4V4zm2 2v12h12V6H6zm3 3h6v6H9V9z"/>', function() { self._tableManageCell(); }));
            bar.appendChild(makeRoundTableBtn('Izquierda', true, 'Alinear izquierda', '<path d="M3 5h18v2H3V5zm0 4h12v2H3V9zm0 4h18v2H3v-2zm0 4h12v2H3v-2z"/>', function() { self._tableSetTextAlign('left'); }));
            bar.appendChild(makeRoundTableBtn('Centrar', false, 'Centrar texto', '<path d="M3 5h18v2H3V5zm3 4h12v2H6V9zm-3 4h18v2H3v-2zm3 4h12v2H6v-2z"/>', function() { self._tableSetTextAlign('center'); }));
            bar.appendChild(makeRoundTableBtn('Derecha', false, 'Alinear derecha', '<path d="M3 5h18v2H3V5zm6 4h12v2H9V9zm-6 4h18v2H3v-2zm6 4h12v2H9v-2z"/>', function() { self._tableSetTextAlign('right'); }));
            bar.appendChild(makeRoundTableBtn('Justificar', true, 'Justificar texto', '<path d="M3 5h18v2H3V5zm0 4h18v2H3V9zm0 4h18v2H3v-2zm0 4h18v2H3v-2z"/>', function() { self._tableSetTextAlign('justify'); }));
            bar.appendChild(makeRoundTableBtn('Arriba', false, 'Alinear arriba', '<path d="M4 4h16v2H4V4zm8 4l-5 5h3v7h4v-7h3l-5-5z"/>', function() { self._tableSetVerticalAlign('top'); }));
            bar.appendChild(makeRoundTableBtn('Medio', false, 'Alinear al medio', '<path d="M12 3l-4 4h3v4h2V7h3l-4-4zM4 11h16v2H4v-2zm9 6v-4h-2v4H8l4 4 4-4h-3z"/>', function() { self._tableSetVerticalAlign('middle'); }));
            bar.appendChild(makeRoundTableBtn('Abajo', false, 'Alinear abajo', '<path d="M14 4h-4v7H7l5 5 5-5h-3V4zM4 18h16v2H4v-2z"/>', function() { self._tableSetVerticalAlign('bottom'); }));
            bar.appendChild(makeRoundTableBtn('Autoajustar', true, 'Autoajustar al contenido / ancho completo', '<path d="M4 6h4v2H6v8h2v2H4V6zm16 0v12h-4v-2h2V8h-2V6h4zm-11 5h6v2H9v-2z"/>', function() { self._tableToggleAutoFit(); }));
            bar.appendChild(makeRoundTableBtn('Borrar Tabla', true, 'Eliminar toda la tabla activa', '<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>', function() { self._tableDeleteTable(); }));
            bar.appendChild(makeRoundTableBtn('Cerrar', false, 'Cerrar barra de tabla', '<path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>', function() { self._hideTableToolbar(); }));

            document.body.appendChild(bar);
            this._tableToolbarEl = bar;

            if (typeof window.RetoricaDragManager !== 'undefined') {
                window.RetoricaDragManager.initElement(bar, '.retorica-drag-grip');
            }
        }

        if (!this._tableClickBound) {
            this._tableClickBound = true;
            var onCellSelect = function(e) {
                var target = e && e.target ? e.target : null;
                var cell = self._closestByTag(target, ['TD', 'TH']);
                var inToolbar = false;
                var inModal = false;
                var inColorPanel = false;
                var inBadge = false;

                if (target) {
                    if (self._tableToolbarEl && self._tableToolbarEl.contains(target)) inToolbar = true;
                    if (self._tableOptionsModalEl && self._tableOptionsModalEl.contains(target)) inModal = true;
                    if (self._colorPanelEl && self._colorPanelEl.contains(target)) inColorPanel = true;
                    if (self._tableCursorBadgeEl && self._tableCursorBadgeEl.contains(target)) inBadge = true;
                }

                if (cell && editor.contains(cell)) {
                    self._activeTableCell = cell;
                    self._updateTableCursorBadgePos();
                    self._showTableToolbar();
                } else if (!inToolbar && !inModal && !inColorPanel && !inBadge) {
                    self._hideTableToolbar();
                    self._hideTableOptionsModal();
                    self._updateTableCursorBadgePos();
                }
            };

            editor.addEventListener('click', onCellSelect, false);
            editor.addEventListener('touchend', function(e) {
                setTimeout(function() { onCellSelect(e); }, 20);
            }, false);

            var scrollCont = document.getElementById('viewport-ctx');
            if (scrollCont) {
                scrollCont.addEventListener('scroll', function() {
                    self._updateTableCursorBadgePos();
                }, false);
            }
            window.addEventListener('resize', function() {
                self._updateTableCursorBadgePos();
                if (self._tableToolbarEl && self._tableToolbarEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._tableToolbarEl, 52);
                }
                if (self._tableOptionsModalEl && self._tableOptionsModalEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._tableOptionsModalEl, 122);
                }
                if (self._colorPanelEl && self._colorPanelEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._colorPanelEl, 118);
                }
            }, false);
        }
    },

    _showTableToolbar: function() {
        if (this._tableToolbarEl) {
            if (this._tableToolbarEl.className.indexOf('is-visible') === -1) {
                this._tableToolbarEl.className += ' is-visible';
            }
            this._tableToolbarEl.style.setProperty('display', 'flex', 'important');
            this._positionFloatingElementAboveKeyboard(this._tableToolbarEl, 52);
        }
        this._updateTableCursorBadgePos();
    },

    _hideTableToolbar: function(clearActiveCell) {
        if (this._tableToolbarEl) {
            this._tableToolbarEl.scrollLeft = 0;
            this._tableToolbarEl.className = this._tableToolbarEl.className.replace(/\s*is-visible\b/g, '');
            this._tableToolbarEl.style.setProperty('display', 'none', 'important');
        }
        if (clearActiveCell !== false) {
            this._activeTableCell = null;
        }
        this._updateTableCursorBadgePos();
    },

    _removeTableElement: function(table) {
        if (!table) return;
        var editor = document.getElementById('editor-body');

        if (window.getSelection) {
            try {
                var sel = window.getSelection();
                if (sel) sel.removeAllRanges();
            } catch (err) {}
        }

        if (table.parentNode) {
            table.parentNode.removeChild(table);
        } else if (table.remove) {
            table.remove();
        }

        this._activeTableCell = null;
        this._hideTableToolbar(true);
        this._hideTableOptionsModal();

        if (editor) {
            var remainingTables = editor.getElementsByTagName('table');
            if (remainingTables.length === 0 && (editor.innerText || editor.textContent || '').trim() === '') {
                editor.innerHTML = '';
            }
            if (editor.focus) {
                try { editor.focus(); } catch (err) {}
            }
        }

        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Tabla eliminada ✓");
    },

    _tableDeleteTable: function() {
        var cell = this._syncActiveCellFromSelection();
        var table = cell ? this._closestByTag(cell, ['TABLE']) : null;
        if (!table) {
            var editor = document.getElementById('editor-body');
            table = editor ? editor.querySelector('table') : null;
        }
        if (!table) return;
        this._removeTableElement(table);
    },

    _getCellBorderStyle: function(cell, fallbackTable) {
        if (cell && cell.style && cell.style.border) {
            return cell.style.border;
        }
        var bw = (fallbackTable && fallbackTable.getAttribute('data-border-w')) || '1';
        var bc = (fallbackTable && fallbackTable.getAttribute('data-border-c')) || this._lastUsedColor || '#2d3748';
        return bw + 'px solid ' + bc;
    },

    _tableAddRow: function() {
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var colCount = tr.cells ? tr.cells.length : 1;
        if (colCount < 1) colCount = 1;
        var newTr = document.createElement('tr');
        for (var c = 0; c < colCount; c++) {
            var refCell = (tr.cells && tr.cells[c]) ? tr.cells[c] : cell;
            var td = document.createElement('td');
            td.style.border = this._getCellBorderStyle(refCell, table);
            td.style.padding = '8px';
            td.style.minWidth = '30px';
            td.innerHTML = '&nbsp;';
            newTr.appendChild(td);
        }

        if (tr.parentNode) {
            tr.parentNode.insertBefore(newTr, tr.nextSibling);
        }
        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Fila agregada ✓");
    },

    _tableDeleteRow: function() {
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var trList = table.getElementsByTagName('tr');
        if (!trList || trList.length <= 1) {
            this._removeTableElement(table);
            return;
        }

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var nextRow = this._adjacentRow(tr, 1) || this._adjacentRow(tr, -1);
        if (tr.parentNode) {
            tr.parentNode.removeChild(tr);
        }

        if (table.getElementsByTagName('tr').length === 0) {
            this._removeTableElement(table);
            return;
        }

        if (nextRow && nextRow.cells && nextRow.cells.length > 0) {
            var safeIdx = Math.max(0, Math.min(colIdx, nextRow.cells.length - 1));
            this._activeTableCell = nextRow.cells[safeIdx] || nextRow.cells[0];
        } else {
            this._activeTableCell = null;
            this._hideTableToolbar(true);
        }

        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Fila eliminada ✓");
    },

    _tableAddCol: function() {
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var rows = table.getElementsByTagName('tr');
        for (var r = 0; r < rows.length; r++) {
            var row = rows[r];
            var targetCell = row.cells[colIdx] || row.cells[row.cells.length - 1];
            var td = document.createElement('td');
            td.style.border = this._getCellBorderStyle(targetCell, table);
            td.style.padding = '8px';
            td.style.minWidth = '30px';
            td.innerHTML = '&nbsp;';

            if (targetCell && targetCell.nextSibling) {
                row.insertBefore(td, targetCell.nextSibling);
            } else {
                row.appendChild(td);
            }
        }

        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Columna agregada ✓");
    },

    _tableDeleteCol: function() {
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var rows = table.getElementsByTagName('tr');
        if (!rows[0] || !rows[0].cells || rows[0].cells.length <= 1) {
            this._removeTableElement(table);
            return;
        }

        for (var r = 0; r < rows.length; r++) {
            if (rows[r].cells && rows[r].cells[colIdx]) {
                rows[r].deleteCell(colIdx);
            }
        }

        if (!rows[0] || rows[0].cells.length === 0) {
            this._removeTableElement(table);
            return;
        }

        var fallbackCell = (tr.cells && tr.cells.length > 0)
            ? (tr.cells[Math.max(0, Math.min(colIdx, tr.cells.length - 1))] || tr.cells[0])
            : null;
        this._activeTableCell = fallbackCell;
        if (!fallbackCell) {
            this._hideTableToolbar(true);
        }

        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Columna eliminada ✓");
    },

    _tableEditBorders: function() {
        var self = this;
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        var scopeMode = 'cell';
        var bwVal = parseInt(table.getAttribute('data-border-w') || '1', 10);
        if (isNaN(bwVal) || bwVal < 0) bwVal = 1;
        var bcVal = this._lastUsedColor || table.getAttribute('data-border-c') || '#2d3748';

        this._openTableOptionsModal('BORDE DE TABLA / CELDA', function(modal) {
            var rowScope = document.createElement('div');
            rowScope.className = 'retorica-ui-row';

            var bCell = document.createElement('button');
            bCell.type = 'button';
            bCell.className = 'retorica-ui-chip is-selected';
            bCell.innerText = 'ESTA CELDA';

            var bTable = document.createElement('button');
            bTable.type = 'button';
            bTable.className = 'retorica-ui-chip';
            bTable.innerText = 'TODA LA TABLA';

            bCell.onclick = function() {
                scopeMode = 'cell';
                bCell.className = 'retorica-ui-chip is-selected';
                bTable.className = 'retorica-ui-chip';
            };
            bTable.onclick = function() {
                scopeMode = 'table';
                bTable.className = 'retorica-ui-chip is-selected';
                bCell.className = 'retorica-ui-chip';
            };

            rowScope.appendChild(bCell);
            rowScope.appendChild(bTable);
            modal.appendChild(rowScope);

            var rowWidth = document.createElement('div');
            rowWidth.className = 'retorica-ui-row';

            var lblW = document.createElement('span');
            lblW.style.cssText = 'font-size:0.72rem;font-weight:800;';
            lblW.innerText = 'GROSOR (PX):';

            var stepper = document.createElement('div');
            stepper.className = 'retorica-stepper';
            var minusBtn = document.createElement('button');
            minusBtn.type = 'button';
            minusBtn.innerText = '-';
            var valSpan = document.createElement('span');
            valSpan.innerText = String(bwVal);
            var plusBtn = document.createElement('button');
            plusBtn.type = 'button';
            plusBtn.innerText = '+';

            minusBtn.onclick = function() {
                if (bwVal > 0) { bwVal--; valSpan.innerText = String(bwVal); }
            };
            plusBtn.onclick = function() {
                if (bwVal < 12) { bwVal++; valSpan.innerText = String(bwVal); }
            };

            stepper.appendChild(minusBtn);
            stepper.appendChild(valSpan);
            stepper.appendChild(plusBtn);

            var colorPickBtn = document.createElement('button');
            colorPickBtn.type = 'button';
            colorPickBtn.className = 'retorica-ui-chip';
            colorPickBtn.style.borderColor = bcVal;
            colorPickBtn.innerText = 'COLOR (' + bcVal + ')';
            colorPickBtn.onclick = function() {
                self._openColorPalette('table-border', function(chosenHex) {
                    bcVal = chosenHex;
                    colorPickBtn.style.borderColor = bcVal;
                    colorPickBtn.innerText = 'COLOR (' + bcVal + ')';
                    self._hideColorPalettePanel();
                });
            };

            rowWidth.appendChild(lblW);
            rowWidth.appendChild(stepper);
            rowWidth.appendChild(colorPickBtn);
            modal.appendChild(rowWidth);

            var rowApply = document.createElement('div');
            rowApply.className = 'retorica-ui-row';
            rowApply.style.marginBottom = '0';

            var applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'retorica-ui-chip is-selected';
            applyBtn.innerText = 'APLICAR BORDE ✓';
            applyBtn.onclick = function() {
                var borderCss = bwVal + 'px solid ' + bcVal;
                self._saveLastUsedColor(bcVal);
                if (scopeMode === 'cell') {
                    cell.style.border = borderCss;
                    self.notify("Borde de celda actualizado ✓");
                } else {
                    table.setAttribute('data-border-w', String(bwVal));
                    table.setAttribute('data-border-c', bcVal);
                    var allCells = table.querySelectorAll('td, th');
                    for (var i = 0; i < allCells.length; i++) {
                        allCells[i].style.border = borderCss;
                    }
                    self.notify("Borde de tabla actualizado ✓");
                }
                self._hideTableOptionsModal();
                self._updateTableCursorBadgePos();
                self.updateCounters();
                self.triggerAutoSave();
            };

            rowApply.appendChild(applyBtn);
            modal.appendChild(rowApply);
        });
    },

    _tableManageCell: function() {
        var self = this;
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        this._openTableOptionsModal('CELDA ACTIVA', function(modal) {
            var row = document.createElement('div');
            row.className = 'retorica-ui-row';
            row.style.marginBottom = '0';

            var clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'retorica-ui-chip is-selected';
            clearBtn.innerText = 'VACIAR CELDA';
            clearBtn.onclick = function() {
                cell.innerHTML = '&nbsp;';
                self._hideTableOptionsModal();
                self.updateCounters();
                self.triggerAutoSave();
                self.notify("Contenido de celda limpiado ✓");
            };

            var delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'retorica-ui-chip';
            delBtn.style.color = '#ef4444';
            delBtn.innerText = 'ELIMINAR CELDA';
            delBtn.onclick = function() {
                self._hideTableOptionsModal();
                if (tr.cells && tr.cells.length > 1) {
                    var idx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
                    tr.deleteCell(idx);
                    var safeIdx = Math.max(0, Math.min(idx, tr.cells.length - 1));
                    self._activeTableCell = tr.cells[safeIdx] || null;
                    self._updateTableCursorBadgePos();
                    self.updateCounters();
                    self.triggerAutoSave();
                    self.notify("Celda eliminada ✓");
                } else if (table.getElementsByTagName('tr').length > 1) {
                    self._tableDeleteRow();
                } else {
                    self._removeTableElement(table);
                }
            };

            row.appendChild(clearBtn);
            row.appendChild(delBtn);
            modal.appendChild(row);
        });
    },

    _resolveTableScopeCells: function(table, cell, onResolved) {
        if (!table || !cell) return;
        this._openTableOptionsModal('APLICAR ALINEACIÓN A', function(modal) {
            var row = document.createElement('div');
            row.className = 'retorica-ui-row';
            row.style.marginBottom = '0';

            var makeOpt = function(label, mode) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = mode === 'cell' ? 'retorica-ui-chip is-selected' : 'retorica-ui-chip';
                btn.innerText = label;
                btn.onclick = function() {
                    var list = [];
                    if (mode === 'cell') {
                        list.push(cell);
                    } else if (mode === 'row') {
                        var tr = RetoricaUI._closestByTag(cell, ['TR']);
                        if (tr && tr.cells) {
                            for (var i = 0; i < tr.cells.length; i++) list.push(tr.cells[i]);
                        }
                    } else {
                        var all = table.getElementsByTagName ? table.getElementsByTagName('td') : table.querySelectorAll('td, th');
                        for (var j = 0; j < all.length; j++) list.push(all[j]);
                        if (table.getElementsByTagName) {
                            var ths = table.getElementsByTagName('th');
                            for (var k = 0; k < ths.length; k++) list.push(ths[k]);
                        }
                    }
                    RetoricaUI._hideTableOptionsModal();
                    onResolved(list);
                };
                return btn;
            };

            row.appendChild(makeOpt('CELDA', 'cell'));
            row.appendChild(makeOpt('FILA', 'row'));
            row.appendChild(makeOpt('TABLA', 'table'));
            modal.appendChild(row);
        });
    },

    _tableSetTextAlign: function(alignValue) {
        var self = this;
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        this._resolveTableScopeCells(table, cell, function(targets) {
            for (var i = 0; i < targets.length; i++) {
                targets[i].style.textAlign = alignValue;
            }
            self.updateCounters();
            self.triggerAutoSave();
            self.notify("Alineación horizontal aplicada ✓");
        });
    },

    _tableSetVerticalAlign: function(vAlignValue) {
        var self = this;
        var cell = this._syncActiveCellFromSelection();
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        this._resolveTableScopeCells(table, cell, function(targets) {
            for (var i = 0; i < targets.length; i++) {
                targets[i].style.verticalAlign = vAlignValue;
            }
            self.updateCounters();
            self.triggerAutoSave();
            self.notify("Alineación vertical aplicada ✓");
        });
    },

    _tableToggleAutoFit: function() {
        var cell = this._syncActiveCellFromSelection();
        var table = cell ? this._closestByTag(cell, ['TABLE']) : null;
        if (!table) {
            var editor = document.getElementById('editor-body');
            table = editor && editor.getElementsByTagName ? editor.getElementsByTagName('table')[0] : null;
        }
        if (!table) return;

        var isAutoFit = table.getAttribute('data-autofit') === '1';
        var cells = [];
        if (table.getElementsByTagName) {
            var tds = table.getElementsByTagName('td');
            var ths = table.getElementsByTagName('th');
            for (var i = 0; i < tds.length; i++) cells.push(tds[i]);
            for (var j = 0; j < ths.length; j++) cells.push(ths[j]);
        }

        if (!isAutoFit) {
            table.setAttribute('data-autofit', '1');
            table.style.width = 'auto';
            table.style.maxWidth = '100%';
            table.style.tableLayout = 'auto';
            for (var k = 0; k < cells.length; k++) {
                cells[k].style.width = 'auto';
                cells[k].style.minWidth = '0';
                cells[k].style.whiteSpace = 'nowrap';
            }
            this.notify("Autoajuste al contenido activado ✓");
        } else {
            table.setAttribute('data-autofit', '0');
            table.style.width = '100%';
            table.style.maxWidth = '100%';
            table.style.tableLayout = 'auto';
            for (var m = 0; m < cells.length; m++) {
                cells[m].style.width = '';
                cells[m].style.minWidth = '30px';
                cells[m].style.whiteSpace = 'normal';
                cells[m].style.wordBreak = 'break-word';
            }
            this.notify("Ancho completo restaurado ✓");
        }

        this._updateTableCursorBadgePos();
        this.updateCounters();
        this.triggerAutoSave();
    },

    insertAdvancedTable: function() {
        var self = this;
        var editor = document.getElementById('editor-body');
        if (!editor) return;

        var rCount = 3;
        var cCount = 3;
        var borderWidth = 1;
        var borderColor = this._lastUsedColor || '#2d3748';

        this._openTableOptionsModal('NUEVA TABLA', function(modal) {
            var rowDims = document.createElement('div');
            rowDims.className = 'retorica-ui-row';

            var makeStepper = function(label, initialVal, onChange) {
                var box = document.createElement('div');
                box.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;';
                var lbl = document.createElement('span');
                lbl.style.cssText = 'font-size:0.62rem;font-weight:800;color:var(--text-muted);';
                lbl.innerText = label;

                var st = document.createElement('div');
                st.className = 'retorica-stepper';
                var val = initialVal;
                var mBtn = document.createElement('button');
                mBtn.type = 'button';
                mBtn.innerText = '-';
                var num = document.createElement('span');
                num.innerText = String(val);
                var pBtn = document.createElement('button');
                pBtn.type = 'button';
                pBtn.innerText = '+';

                mBtn.onclick = function() {
                    if (val > 1) { val--; num.innerText = String(val); onChange(val); }
                };
                pBtn.onclick = function() {
                    if (val < 20) { val++; num.innerText = String(val); onChange(val); }
                };

                st.appendChild(mBtn);
                st.appendChild(num);
                st.appendChild(pBtn);
                box.appendChild(lbl);
                box.appendChild(st);
                return box;
            };

            rowDims.appendChild(makeStepper('FILAS', rCount, function(v) { rCount = v; }));
            rowDims.appendChild(makeStepper('COLUMNAS', cCount, function(v) { cCount = v; }));
            rowDims.appendChild(makeStepper('BORDE PX', borderWidth, function(v) { borderWidth = v; }));
            modal.appendChild(rowDims);

            var rowColor = document.createElement('div');
            rowColor.className = 'retorica-ui-row';

            var colorBtn = document.createElement('button');
            colorBtn.type = 'button';
            colorBtn.className = 'retorica-ui-chip';
            colorBtn.style.borderColor = borderColor;
            colorBtn.innerText = 'COLOR BORDE (' + borderColor + ')';
            colorBtn.onclick = function() {
                self._openColorPalette('table-border', function(chosenHex) {
                    borderColor = chosenHex;
                    colorBtn.style.borderColor = borderColor;
                    colorBtn.innerText = 'COLOR BORDE (' + borderColor + ')';
                    self._hideColorPalettePanel();
                });
            };

            var createBtn = document.createElement('button');
            createBtn.type = 'button';
            createBtn.className = 'retorica-ui-chip is-selected';
            createBtn.innerText = 'INSERTAR ✓';
            createBtn.onclick = function() {
                self._saveLastUsedColor(borderColor);
                var cellBorder = borderWidth + 'px solid ' + borderColor;
                var tableHTML = '<table data-border-w="' + borderWidth + '" data-border-c="' + borderColor + '" style="width:100%; border-collapse:collapse; margin:10px 0; table-layout:auto;">';
                for (var r = 0; r < rCount; r++) {
                    tableHTML += '<tr>';
                    for (var c = 0; c < cCount; c++) {
                        tableHTML += '<td style="border:' + cellBorder + '; padding:8px; min-width:30px;">&nbsp;</td>';
                    }
                    tableHTML += '</tr>';
                }
                tableHTML += '</table><br>';

                editor.focus();
                var inserted = false;
                if (typeof document.execCommand === 'function') {
                    try {
                        inserted = document.execCommand('insertHTML', false, tableHTML);
                    } catch (err) {
                        inserted = false;
                    }
                }
                if (!inserted) {
                    var tempWrap = document.createElement('div');
                    tempWrap.innerHTML = tableHTML;
                    var frag = document.createDocumentFragment();
                    while (tempWrap.firstChild) {
                        frag.appendChild(tempWrap.firstChild);
                    }
                    editor.appendChild(frag);
                }

                self._hideTableOptionsModal();
                self.initTableEditor();

                var allTables = editor.getElementsByTagName('table');
                var newestTable = allTables.length > 0 ? allTables[allTables.length - 1] : null;
                var firstCell = newestTable ? newestTable.querySelector('td, th') : null;
                if (firstCell) {
                    self._activeTableCell = firstCell;
                    self._updateTableCursorBadgePos();
                    self._showTableToolbar();
                }

                self.updateCounters();
                self.triggerAutoSave();
                self.notify("Tabla insertada ✓");
            };

            rowColor.appendChild(colorBtn);
            rowColor.appendChild(createBtn);
            modal.appendChild(rowColor);
        });
    },

    installPWA: function() {
        if (deferredPWAPrompt) {
            deferredPWAPrompt.prompt();
            deferredPWAPrompt.userChoice.then(function(choiceResult) {
                if (choiceResult.outcome === 'accepted') {
                    RetoricaUI.notify("Aplicación instalada con éxito");
                }
                deferredPWAPrompt = null;
            });
        } else {
            RetoricaUI.notify("Instalación PWA no disponible o ya realizada");
        }
    },

    newDocumentAction: function() {
        if (typeof RetoricaStorage !== 'undefined' && typeof RetoricaStorage.createNewDoc === 'function') {
            RetoricaStorage.createNewDoc();
        }
    },

    copyFullTemplate: function() {
        var titleEl = document.getElementById('editor-title');
        var title = titleEl ? (titleEl.value || '').replace(/^\s+|\s+$/g, '') : '';
        var bodyElem = document.getElementById('editor-body');
        var bodyText = bodyElem ? (bodyElem.innerText || bodyElem.textContent || '').replace(/^\s+|\s+$/g, '') : '';

        if (!title && !bodyText) {
            this.notify("No hay contenido para copiar.");
            return;
        }

        var fullText = (title ? title + "\n\n" : "") + bodyText;
        var self = this;

        function fallbackExecCopy(textVal) {
            var dummy = document.createElement("textarea");
            dummy.value = textVal;
            dummy.setAttribute('readonly', '');
            dummy.style.position = 'fixed';
            dummy.style.top = '0';
            dummy.style.left = '0';
            dummy.style.width = '2px';
            dummy.style.height = '2px';
            dummy.style.opacity = '0.01';
            document.body.appendChild(dummy);

            var ok = false;
            try {
                dummy.focus();
                dummy.select();
                if (dummy.setSelectionRange) {
                    dummy.setSelectionRange(0, textVal.length);
                }
                if (typeof document.execCommand === 'function') {
                    ok = !!document.execCommand("copy");
                }
            } catch (err) {
                ok = false;
            }

            if (dummy && dummy.parentNode) {
                dummy.parentNode.removeChild(dummy);
            }
            return ok;
        }

        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext !== false) {
            try {
                navigator.clipboard.writeText(fullText).then(function() {
                    self.notify("Plantilla copiada ✓");
                }, function() {
                    if (fallbackExecCopy(fullText)) {
                        self.notify("Plantilla copiada ✓");
                    } else {
                        self.notify("No se pudo copiar en este dispositivo.");
                    }
                });
                return;
            } catch (clipErr) {}
        }

        if (fallbackExecCopy(fullText)) {
            this.notify("Plantilla copiada ✓");
        } else {
            this.notify("No se pudo copiar en este dispositivo.");
        }
    },

    triggerAutoSave: function() {
        clearTimeout(autoSaveTimeout);
        autoSaveTimeout = setTimeout(function() {
            if (typeof RetoricaStorage !== 'undefined' && typeof RetoricaStorage.autoSaveSilent === 'function') {
                RetoricaStorage.autoSaveSilent();
            }
        }, 1500);
    },

    // ==========================================
    // SECCIÓN 3: GESTIÓN DE GESTOS TÁCTILES Y VIEWPORT
    // ==========================================
    initTouchGestures: function() {
        var self = this;
        document.addEventListener('touchstart', function(e) {
            if (!e.changedTouches || !e.changedTouches[0]) return;
            var blocked = retoricaClosest(e.target, '.top-navbar,#accordion-languages,.main-view,#retorica-table-toolbar,.retorica-ui-modal,#sidebar');
            if (blocked) {
                self.state.touchStartX = 0;
                return;
            }
            self.state.touchStartX = e.changedTouches[0].screenX;
        }, false);

        document.addEventListener('touchend', function(e) {
            if (!e.changedTouches || !e.changedTouches[0] || self.state.touchStartX === 0) {
                return;
            }
            var blocked = retoricaClosest(e.target, '.top-navbar,#accordion-languages');
            if (blocked) {
                self.state.touchStartX = 0;
                return;
            }
            self.state.touchEndX = e.changedTouches[0].screenX;
            self.handleSwipe();
            self.state.touchStartX = 0;
        }, false);
    },

    handleSwipe: function() {
        var diffX = this.state.touchStartX - this.state.touchEndX;
        if (diffX < -150) {
            var sidebarOpen = document.getElementById('sidebar');
            if (sidebarOpen && !retoricaHasClass(sidebarOpen, 'active')) this.toggleSidebar();
        }
        if (diffX > 150) {
            var sidebarClose = document.getElementById('sidebar');
            if (sidebarClose && retoricaHasClass(sidebarClose, 'active')) this.closeSidebar();
        }
    },

    initViewportFix: function() {
        var self = this;
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', function() {
                var view = document.getElementById('viewport-ctx');
                if (view) {
                    view.style.height = window.visualViewport.height + "px";
                }
                self._updateTableCursorBadgePos();
                if (self._tableToolbarEl && self._tableToolbarEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._tableToolbarEl, 52);
                }
                if (self._tableOptionsModalEl && self._tableOptionsModalEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._tableOptionsModalEl, 122);
                }
                if (self._colorPanelEl && self._colorPanelEl.className.indexOf('is-visible') !== -1) {
                    self._positionFloatingElementAboveKeyboard(self._colorPanelEl, 118);
                }
            });
        }
    },

    toggleSidebar: function() {
        var sidebar = document.getElementById('sidebar');
        if (!sidebar) return;
        var isNowActive = retoricaToggleClass(sidebar, 'active');
        if (isNowActive && typeof RetoricaStorage !== 'undefined' && typeof RetoricaStorage.refreshLibrary === 'function') {
            RetoricaStorage.refreshLibrary();
        }
    },

    closeSidebar: function() {
        var sidebar = document.getElementById('sidebar');
        if (sidebar && retoricaHasClass(sidebar, 'active')) {
            retoricaRemoveClass(sidebar, 'active');
        }
    },

    adjustZoom: function(amount) {
        this.state.zoom += amount;
        if (this.state.zoom < 0.7) this.state.zoom = 0.7;
        if (this.state.zoom > 1.8) this.state.zoom = 1.8;
        var el = document.getElementById('zoom-wrapper');
        if (el) el.style.transform = "scale(" + this.state.zoom + ")";
    },

    toggleTheme: function() {
        var isLight = retoricaToggleClass(document.body, 'light-theme');
        try {
            localStorage.setItem('retorica_theme_pref', isLight ? 'light' : 'dark');
        } catch (err) {}
        this.notify(isLight ? "Tema Claro Activo" : "Tema Oscuro Activo");
    },

    updateCounters: function() {
        var body = document.getElementById('editor-body');
        var text = body ? (body.innerText || body.textContent || "") : "";

        var chars = text.length;
        var words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
        var lines = text === "" ? 1 : text.split('\n').length;

        var elChars = document.getElementById('count-chars');
        var elWords = document.getElementById('count-words');
        var elLines = document.getElementById('count-lines');

        if (elChars) {
            var icon = elChars.querySelector('span.icon-raw');
            elChars.innerHTML = (icon ? icon.outerHTML + " " : "") + "CHARS: " + chars;
        }
        if (elWords) {
            var iconW = elWords.querySelector('span.icon-raw');
            elWords.innerHTML = (iconW ? iconW.outerHTML + " " : "") + "WORDS: " + words;
        }
        if (elLines) {
            var iconL = elLines.querySelector('span.icon-raw');
            elLines.innerHTML = (iconL ? iconL.outerHTML + " " : "") + "LINES: " + lines;
        }
    },

    notify: function(msg) {
        var toast = document.getElementById('toast-notif');
        if (!toast) return;
        toast.innerText = msg;
        retoricaAddClass(toast, 'show');
        if (this._toastTimeout) clearTimeout(this._toastTimeout);
        this._toastTimeout = setTimeout(function() {
            retoricaRemoveClass(toast, 'show');
        }, 2500);
    },

    // ==========================================
    // SECCIÓN 4: MOTOR DE EXPORTACIÓN (PDF Y WORD)
    // ==========================================
    expPDF: function() {
        if (typeof html2pdf === 'undefined') {
            RetoricaUI.notify("Librería PDF no cargada o inaccesible.");
            return;
        }
        this.notify("Exportando PDF completo...");
        var title = document.getElementById('editor-title').value.trim() || "Promociones Mega";
        var bodyElem = document.getElementById('editor-body');
        var bodyHTML = bodyElem ? bodyElem.innerHTML : "";

        var pdfContainer = document.createElement('div');
        pdfContainer.style.padding = "30px";
        pdfContainer.style.background = "#ffffff";
        pdfContainer.style.color = "#000000";
        pdfContainer.style.fontFamily = "sans-serif";
        pdfContainer.style.width = "790px";

        pdfContainer.innerHTML =
            "<h1 style='font-size:20pt; border-bottom:2px solid #000; padding-bottom:8px; margin-bottom:20px; text-transform:uppercase;'>" + title + "</h1>" +
            "<div style='font-size:12pt; line-height:1.6; word-wrap: break-word;'>" + bodyHTML + "</div>";

        document.body.appendChild(pdfContainer);

        var opt = {
            margin: 10,
            filename: title + '.pdf',
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2, useCORS: true },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        html2pdf().from(pdfContainer).set(opt).save().then(function() {
            if (pdfContainer && pdfContainer.parentNode) {
                pdfContainer.parentNode.removeChild(pdfContainer);
            }
            RetoricaUI.notify("PDF descargado con éxito ✓");
        }).catch(function(err) {
            console.warn("Error al exportar PDF:", err);
            if (pdfContainer && pdfContainer.parentNode) {
                pdfContainer.parentNode.removeChild(pdfContainer);
            }
            RetoricaUI.notify("No se pudo generar el PDF en este dispositivo.");
        });
    },

    expPDFEditable: function() {
        if (typeof html2pdf === 'undefined') {
            RetoricaUI.notify("Librería PDF no cargada o inaccesible.");
            return;
        }
        this.notify("Generando PDF Formulario...");
        var title = document.getElementById('editor-title').value.trim() || "Promociones Mega Editable";
        var bodyElem = document.getElementById('editor-body');
        var bodyHTML = bodyElem ? bodyElem.innerHTML : "";

        var htmlForm = document.createElement('div');
        htmlForm.style.padding = "30px";
        htmlForm.style.color = "#000000";
        htmlForm.style.background = "#ffffff";
        htmlForm.style.fontFamily = "sans-serif";
        htmlForm.style.width = "790px";

        htmlForm.innerHTML =
            "<h1 style='border-bottom: 2px solid #333; padding-bottom: 8px; margin-bottom: 15px; font-size:18pt;'>" + title + "</h1>" +
            "<p style='font-size: 0.8rem; color: #666; margin-bottom: 10px;'><i>* Este documento permite edición de texto directa en lectores PDF compatibles.</i></p>" +
            "<div contenteditable='true' style='width:100%; min-height:600px; border:1px solid #999; padding:15px; border-radius:4px; font-size:11pt; line-height:1.6; word-wrap: break-word; background:#fafafa; outline:none;'>" +
                bodyHTML +
            "</div>";

        document.body.appendChild(htmlForm);

        var opt = {
            margin: 10,
            filename: title + '_editable.pdf',
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2, useCORS: true },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        html2pdf().from(htmlForm).set(opt).save().then(function() {
            if (htmlForm && htmlForm.parentNode) {
                htmlForm.parentNode.removeChild(htmlForm);
            }
            RetoricaUI.notify("PDF Formulario listo ✓");
        }).catch(function(err) {
            console.warn("Error al exportar PDF editable:", err);
            if (htmlForm && htmlForm.parentNode) {
                htmlForm.parentNode.removeChild(htmlForm);
            }
            RetoricaUI.notify("No se pudo generar el PDF editable.");
        });
    },

    expDOC: function() {
        var docxInstance = window.docx;
        if (!docxInstance) {
            RetoricaUI.notify("Librería Word no cargada o inaccesible.");
            return;
        }
        this.notify("Procesando Word nativo...");
        var title = document.getElementById('editor-title').value.trim() || "guion";
        var bodyElem = document.getElementById('editor-body');
        var bodyText = bodyElem ? (bodyElem.innerText || bodyElem.textContent || "") : "";

        var paragraphs = bodyText.split('\n').map(function(line) {
            return new docxInstance.Paragraph({
                children: [new docxInstance.TextRun({ text: line, size: 24 })],
                spacing: { after: 120 }
            });
        });

        var headerParagraph = new docxInstance.Paragraph({
            children: [new docxInstance.TextRun({ text: title.toUpperCase(), bold: true, size: 36, color: "000000" })],
            alignment: docxInstance.AlignmentType.CENTER,
            spacing: { after: 300 }
        });

        var documentChildren = [headerParagraph].concat(paragraphs);

        var doc = new docxInstance.Document({
            sections: [{
                properties: {},
                children: documentChildren
            }]
        });

        docxInstance.Packer.toBlob(doc).then(function(blob) {
            if (typeof saveAs !== 'undefined') {
                saveAs(blob, title + ".docx");
                RetoricaUI.notify("Word exportado ✓");
            } else {
                var link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                link.download = title + ".docx";
                link.click();
                RetoricaUI.notify("Word descargado ✓");
            }
        });
    }
};

document.addEventListener('DOMContentLoaded', function() {
    try {
        RetoricaUI.init();
        var savedTheme = localStorage.getItem('retorica_theme_pref');
        if (savedTheme === 'light') {
            retoricaAddClass(document.body, 'light-theme');
        }
    } catch (err) {
        console.error("Error al inicializar Retórica:", err);
    }
});
