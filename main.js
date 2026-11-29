var autoSaveTimeout = null;

// Variable y listener global para PWA
var deferredPWAPrompt = null;

window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredPWAPrompt = e;
    var installBtn = document.getElementById('pwa-install-wrapper');
    if (installBtn) installBtn.style.display = 'inline-flex';
});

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
                RetoricaUI.initTableEditor();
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
        
        this.initTouchGestures();
        this.initViewportFix();
        this.updateCounters();
        
        if (typeof RetoricaAuth !== 'undefined' && typeof RetoricaAuth.initLifecycle === 'function') {
            RetoricaAuth.initLifecycle();
        }
    },

    // ==========================================
    // SECCIÓN 2: FORMATO, COLOR Y TABLAS AVANZADAS
    // ==========================================
    setFontSize: function(size) {
        var editor = document.getElementById('editor-body');
        document.execCommand('fontSize', false, size);
        if (editor) editor.focus();
    },

    _savedColorRange: null,

    triggerColorPicker: function() {
        var editor = document.getElementById('editor-body');
        var picker = document.getElementById('font-color-picker');
        this._savedColorRange = null;

        if (editor && window.getSelection) {
            var sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                var range = sel.getRangeAt(0);
                if (editor.contains(range.commonAncestorContainer) && !range.collapsed) {
                    this._savedColorRange = range.cloneRange();
                }
            }
        }

        if (picker) {
            picker.click();
        }
    },

    setFontColor: function(color) {
        var editor = document.getElementById('editor-body');
        if (!editor) return;

        editor.focus();

        if (this._savedColorRange && window.getSelection) {
            try {
                var sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(this._savedColorRange);
            } catch (err) {}
        }

        if (typeof document.execCommand === 'function') {
            try {
                // Evita que repetir el mismo color quede ignorado por el estado previo del comando
                document.execCommand('foreColor', false, color === '#ff0000' ? '#fe0000' : '#000000');
                document.execCommand('foreColor', false, color);
            } catch (err) {}
        }

        this._savedColorRange = null;
        editor.focus();
        this.updateCounters();
        this.triggerAutoSave();
    },

_activeTableCell: null,
    _tableToolbarEl: null,

    _closestByTag: function(node, tagList) {
        var curr = node;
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

    initTableEditor: function() {
        var editor = document.getElementById('editor-body');
        var self = this;
        if (!editor) return;

        if (!this._tableToolbarEl) {
            var bar = document.createElement('div');
            bar.id = 'retorica-table-toolbar';
            bar.className = 'retorica-table-toolbar';
            bar.setAttribute('contenteditable', 'false');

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
        }

        if (!this._tableClickBound) {
            this._tableClickBound = true;
            editor.addEventListener('click', function(e) {
                var target = e && e.target ? e.target : null;
                var cell = self._closestByTag(target, ['TD', 'TH']);
                var inToolbar = false;
                if (self._tableToolbarEl && target) {
                    var p = target;
                    while (p) {
                        if (p === self._tableToolbarEl) {
                            inToolbar = true;
                            break;
                        }
                        p = p.parentNode;
                    }
                }

                if (cell && editor.contains(cell)) {
                    self._activeTableCell = cell;
                    self._showTableToolbar();
                } else if (!inToolbar) {
                    self._hideTableToolbar();
                }
            }, false);
        }
    },

    _showTableToolbar: function() {
        if (this._tableToolbarEl) {
            if (this._tableToolbarEl.className.indexOf('is-visible') === -1) {
                this._tableToolbarEl.className += ' is-visible';
            }
            this._tableToolbarEl.style.display = 'block';
        }
    },

    _hideTableToolbar: function() {
        if (this._tableToolbarEl) {
            this._tableToolbarEl.className = this._tableToolbarEl.className.replace(/\s*is-visible\b/g, '');
            this._tableToolbarEl.style.display = 'none';
        }
        this._activeTableCell = null;
    },

    _removeTableElement: function(table) {
        if (!table) return;
        var nextSibling = table.nextSibling;
        if (table.parentNode) {
            table.parentNode.removeChild(table);
        }
        this._hideTableToolbar();
        var editor = document.getElementById('editor-body');
        if (editor) {
            if (!nextSibling && editor.childNodes.length === 0) {
                editor.innerHTML = '';
            }
            if (editor.focus) {
                try { editor.focus(); } catch (err) {}
            }
        }
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Tabla eliminada ✓");
    },

    _tableDeleteTable: function() {
        var cell = this._activeTableCell;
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
        var bc = (fallbackTable && fallbackTable.getAttribute('data-border-c')) || '#2d3748';
        return bw + 'px solid ' + bc;
    },

    _tableAddRow: function() {
        var cell = this._activeTableCell;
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
        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Fila agregada ✓");
    },

    _tableDeleteRow: function() {
        var cell = this._activeTableCell;
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var allRows = table.rows;
        if (!allRows || allRows.length <= 1) {
            this._removeTableElement(table);
            return;
        }

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var nextRow = this._adjacentRow(tr, 1) || this._adjacentRow(tr, -1);
        if (tr.parentNode) {
            tr.parentNode.removeChild(tr);
        }

        if (nextRow && nextRow.cells && nextRow.cells.length > 0) {
            var safeIdx = Math.max(0, Math.min(colIdx, nextRow.cells.length - 1));
            this._activeTableCell = nextRow.cells[safeIdx] || nextRow.cells[0];
        } else {
            this._activeTableCell = null;
            this._hideTableToolbar();
        }

        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Fila eliminada ✓");
    },

    _tableAddCol: function() {
        var cell = this._activeTableCell;
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var rows = table.rows;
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

        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Columna agregada ✓");
    },

    _tableDeleteCol: function() {
        var cell = this._activeTableCell;
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var colIdx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
        var rows = table.rows;
        if (!rows[0] || !rows[0].cells || rows[0].cells.length <= 1) {
            this._removeTableElement(table);
            return;
        }

        for (var r = 0; r < rows.length; r++) {
            if (rows[r].cells && rows[r].cells[colIdx]) {
                rows[r].deleteCell(colIdx);
            }
        }

        var fallbackCell = (tr.cells && tr.cells.length > 0)
            ? (tr.cells[Math.max(0, Math.min(colIdx, tr.cells.length - 1))] || tr.cells[0])
            : null;
        this._activeTableCell = fallbackCell;
        if (!fallbackCell) {
            this._hideTableToolbar();
        }

        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Columna eliminada ✓");
    },

    _tableEditBorders: function() {
        var cell = this._activeTableCell;
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        var scope = prompt("Aplicar borde a: 1 = Solo esta celda, 2 = Toda la tabla", "1");
        if (!scope) return;

        var currentW = table.getAttribute('data-border-w') || '1';
        var currentC = table.getAttribute('data-border-c') || '#2d3748';

        var bw = prompt("Grosor del borde en px:", currentW);
        if (bw === null || isNaN(parseInt(bw, 10)) || parseInt(bw, 10) < 0) return;

        var bc = prompt("Color del borde (HEX o nombre, ej. #fbbf24 o #2d3748):", currentC);
        if (!bc) return;

        var borderCss = parseInt(bw, 10) + 'px solid ' + bc;

        if (scope.trim() === '1') {
            cell.style.border = borderCss;
            this.notify("Borde de celda actualizado ✓");
        } else {
            table.setAttribute('data-border-w', String(parseInt(bw, 10)));
            table.setAttribute('data-border-c', bc);
            var allCells = table.querySelectorAll('td, th');
            for (var i = 0; i < allCells.length; i++) {
                allCells[i].style.border = borderCss;
            }
            this.notify("Borde de tabla actualizado ✓");
        }

        this.updateCounters();
        this.triggerAutoSave();
    },

    _tableManageCell: function() {
        var cell = this._activeTableCell;
        if (!cell) return;
        var tr = this._closestByTag(cell, ['TR']);
        var table = tr ? this._closestByTag(tr, ['TABLE']) : null;
        if (!tr || !table) return;

        var action = prompt("Celda activa: 1 = Vaciar contenido, 2 = Eliminar celda", "1");
        if (!action) return;

        if (action.trim() === '1') {
            cell.innerHTML = '&nbsp;';
            this.notify("Contenido de celda limpiado ✓");
        } else if (action.trim() === '2') {
            if (tr.cells && tr.cells.length > 1) {
                var idx = typeof cell.cellIndex === 'number' ? cell.cellIndex : 0;
                tr.deleteCell(idx);
                var safeIdx = Math.max(0, Math.min(idx, tr.cells.length - 1));
                this._activeTableCell = tr.cells[safeIdx] || null;
                this.notify("Celda eliminada ✓");
            } else if (table.rows && table.rows.length > 1) {
                this._tableDeleteRow();
                return;
            } else {
                this._removeTableElement(table);
                return;
            }
        }

        this.updateCounters();
        this.triggerAutoSave();
    },

_resolveTableScopeCells: function(table, cell, askScope) {
        if (!table || !cell) return [];
        var mode = 'cell';
        if (askScope) {
            var opt = prompt("Aplicar a: 1 = Celda actual, 2 = Toda la fila, 3 = Toda la tabla", "1");
            if (opt === null) return null;
            var clean = String(opt).replace(/^\s+|\s+$/g, '');
            if (clean === '2') mode = 'row';
            else if (clean === '3') mode = 'table';
        }

        var list = [];
        if (mode === 'cell') {
            list.push(cell);
        } else if (mode === 'row') {
            var tr = this._closestByTag(cell, ['TR']);
            if (tr && tr.cells) {
                for (var i = 0; i < tr.cells.length; i++) {
                    list.push(tr.cells[i]);
                }
            }
        } else {
            var all = table.getElementsByTagName ? table.getElementsByTagName('td') : table.querySelectorAll('td, th');
            for (var j = 0; j < all.length; j++) {
                list.push(all[j]);
            }
            if (table.getElementsByTagName) {
                var ths = table.getElementsByTagName('th');
                for (var k = 0; k < ths.length; k++) {
                    list.push(ths[k]);
                }
            }
        }
        return list;
    },

    _tableSetTextAlign: function(alignValue) {
        var cell = this._activeTableCell;
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        var targets = this._resolveTableScopeCells(table, cell, true);
        if (!targets) return;

        for (var i = 0; i < targets.length; i++) {
            targets[i].style.textAlign = alignValue;
        }

        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Alineación horizontal aplicada ✓");
    },

    _tableSetVerticalAlign: function(vAlignValue) {
        var cell = this._activeTableCell;
        if (!cell) return;
        var table = this._closestByTag(cell, ['TABLE']);
        if (!table) return;

        var targets = this._resolveTableScopeCells(table, cell, true);
        if (!targets) return;

        for (var i = 0; i < targets.length; i++) {
            targets[i].style.verticalAlign = vAlignValue;
        }

        this.updateCounters();
        this.triggerAutoSave();
        this.notify("Alineación vertical aplicada ✓");
    },

    _tableToggleAutoFit: function() {
        var cell = this._activeTableCell;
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

        this.updateCounters();
        this.triggerAutoSave();
    },
    
    insertAdvancedTable: function() {
        var editor = document.getElementById('editor-body');
        if (!editor) return;

        var rows = prompt("Número de filas:", "3");
        if (!rows || isNaN(rows) || parseInt(rows, 10) < 1) return;

        var cols = prompt("Número de columnas:", "3");
        if (!cols || isNaN(cols) || parseInt(cols, 10) < 1) return;

        var borderWidth = prompt("Grosor del borde en px:", "1");
        if (borderWidth === null || isNaN(parseInt(borderWidth, 10)) || parseInt(borderWidth, 10) < 0) borderWidth = "1";
        borderWidth = String(parseInt(borderWidth, 10));

        var borderColor = prompt("Color del borde (Código HEX o Nombre, ej. #00d2ff o #ffffff):", "#2d3748");
        if (!borderColor) borderColor = "#2d3748";

        var rCount = parseInt(rows, 10);
        var cCount = parseInt(cols, 10);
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

        this.initTableEditor();
        this.updateCounters();
        this.triggerAutoSave();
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
        var title = document.getElementById('editor-title').value.trim();
        var bodyElem = document.getElementById('editor-body');
        var bodyText = bodyElem ? (bodyElem.innerText || bodyElem.textContent || "").trim() : "";
        
        if (!title && !bodyText) {
            this.notify("No hay contenido para copiar.");
            return;
        }
        
        var fullText = (title ? title + "\n\n" : "") + bodyText;
        
        var dummy = document.createElement("textarea");
        document.body.appendChild(dummy);
        dummy.value = fullText;
        dummy.select();
        document.execCommand("copy");
        document.body.removeChild(dummy);
        RetoricaUI.notify("Plantilla copiada ✓");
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
            if (e.target.closest && (e.target.closest('.top-navbar') || e.target.closest('#accordion-languages') || e.target.closest('.main-view'))) {
                self.state.touchStartX = 0;
                return;
            }
            self.state.touchStartX = e.changedTouches[0].screenX;
        }, false);

        document.addEventListener('touchend', function(e) {
            if (e.target.closest && (e.target.closest('.top-navbar') || e.target.closest('#accordion-languages') || self.state.touchStartX === 0)) {
                return;
            }
            self.state.touchEndX = e.changedTouches[0].screenX;
            self.handleSwipe();
        }, false);
    },

    handleSwipe: function() {
        var diffX = this.state.touchStartX - this.state.touchEndX;
        if (diffX < -150) {
            var sidebar = document.getElementById('sidebar');
            if (sidebar && !sidebar.classList.contains('active')) this.toggleSidebar();
        }
        if (diffX > 150) {
            var sidebar = document.getElementById('sidebar');
            if (sidebar && sidebar.classList.contains('active')) this.closeSidebar();
        }
    },

    initViewportFix: function() {
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', function() {
                var view = document.getElementById('viewport-ctx');
                if (view) {
                    view.style.height = window.visualViewport.height + "px";
                }
            });
        }
    },

    toggleSidebar: function() {
        var sidebar = document.getElementById('sidebar');
        if (!sidebar) return;
        sidebar.classList.toggle('active');
        if (sidebar.classList.contains('active') && typeof RetoricaStorage !== 'undefined' && typeof RetoricaStorage.refreshLibrary === 'function') {
            RetoricaStorage.refreshLibrary();
        }
    },

    // --- CORRECCIÓN DE CERRADO EXPLÍCITO ---
    closeSidebar: function() {
        var sidebar = document.getElementById('sidebar');
        if (sidebar && sidebar.classList.contains('active')) {
            sidebar.classList.remove('active');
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
        document.body.classList.toggle('light-theme');
        var isLight = document.body.classList.contains('light-theme');
        localStorage.setItem('retorica_theme_pref', isLight ? 'light' : 'dark');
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
        var icon = elWords.querySelector('span.icon-raw');
        elWords.innerHTML = (icon ? icon.outerHTML + " " : "") + "WORDS: " + words;
    }
    if (elLines) {
        var icon = elLines.querySelector('span.icon-raw');
        elLines.innerHTML = (icon ? icon.outerHTML + " " : "") + "LINES: " + lines;
    }
},

    notify: function(msg) {
        var toast = document.getElementById('toast-notif');
        if (!toast) return;
        toast.innerText = msg;
        toast.classList.add('show');
        if (this._toastTimeout) clearTimeout(this._toastTimeout);
        this._toastTimeout = setTimeout(function() { 
            toast.classList.remove('show'); 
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
            document.body.removeChild(pdfContainer);
            RetoricaUI.notify("PDF descargado con éxito ✓");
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
            document.body.removeChild(htmlForm);
            RetoricaUI.notify("PDF Formulario listo ✓");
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
            document.body.classList.add('light-theme');
        }
    } catch (err) {
        console.error("Error al inicializar Retórica:", err);
    }
});
