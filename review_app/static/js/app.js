// review_app/static/js/app.js

const DiptychApp = (() => {
    // --- STATE MANAGEMENT ---
    let appState = {
        images: [],
        selectedImagePath: null,
        measurementUnit: 'in',
        framing: null,
        libraryQuery: '',
        libraryFilter: 'all',
        diptychs: [],
        activeDiptychIndex: 0,
        previewDebounceTimer: null,
        previewRequestSeq: 0,
        isGenerating: false,
        // Holds the Sortable instance for used images; allows us to destroy
        // the instance before creating a new one when the pool is re-rendered.
        usedSortable: null,
        // Sortable instance for the diptych tray so pairs can be reordered
        traySortable: null,
    };
    const PREVIEW_DEBOUNCE_DELAY = 300;
    const history = EditHistory.create();
    let historyReady = false;
    let workspaceReady = false;
    let relinkPath = null;
    let loadingFocus = null;
    const relinkAliases = new Map();
    let editGesture = 0;
    let availableLayouts = [];
    const pairPhotos = pair => Layouts.photos(pair);
    async function loadLayouts() {
        try {
            const response = await fetch('/layout_templates');
            if (!response.ok) throw Error('Layout templates unavailable');
            const data = await response.json();
            availableLayouts = data.templates.map(Layouts.validate);
            const select = document.getElementById('layout-select');
            availableLayouts.forEach(template => select.add(new Option(template.name, template.id)));
            if (data.errors.length) showStatus(`Some layout files could not be loaded: ${data.errors.map(error => error.file + ': ' + error.error).join('; ')}`, 'warning');
        } catch (error) { showStatus(`Layout templates could not be loaded: ${error.message}`, 'warning'); }
    }
    function templateDimensions(template, dpi) {
        const c = template.canvas, factor = c.unit === 'mm' ? 1/25.4 : c.unit === 'px' ? 1/dpi : 1;
        return [c.width*factor, c.height*factor];
    }
    function applyTemplateConfig(pair, template) {
        if (!template) return;
        const [width,height] = templateDimensions(template, pair.config.dpi);
        Object.assign(pair.config, {width:Math.max(width,height), height:Math.min(width,height), orientation:width < height ? 'portrait' : 'landscape', gap:0, outer_border:0, gap_inches:0, outer_border_inches:0, border_color:template.canvas.background});
        if (template.default_fit_mode) pair.config.fit_mode = template.default_fit_mode;
    }
    function changeTemplate() {
        const index = appState.activeDiptychIndex, pair = appState.diptychs[index];
        const chosen = document.getElementById('layout-select').value;
        const template = chosen === 'legacy' ? null : availableLayouts.find(item => item.id === chosen);
        if (chosen !== 'legacy' && !template) return;
        const result = Layouts.change(pair, template);
        if (result.unassigned.length && !window.confirm(`${result.unassigned.length} photo(s) will return to the library. Continue?`)) { renderActiveDiptychUI(); return; }
        const before = snapshot();
        applyTemplateConfig(result.pair, template);
        appState.diptychs[index] = result.pair;
        appState.selectedImagePath = null;
        previewImage.classList.add('hidden');
        renderImagePool(); renderDiptychTray(); renderActiveDiptychUI(); requestPreviewRefresh(); persistDiptychOrder(); recordEdit(before, 'Change layout template');
    }
    const snapshot = () => JSON.parse(JSON.stringify({diptychs: appState.diptychs, activeDiptychIndex: appState.activeDiptychIndex}));
    function recordEdit(before, label, group = null) {
        if (historyReady) history.record(before, snapshot(), label, group);
        updateHistoryControls();
        saveWorkspace();
    }
    function updateHistoryControls() {
        for (const action of ['undo', 'redo']) {
            const button = document.getElementById(`${action}-btn`);
            const label = history[`${action}Label`];
            button.disabled = !label;
            button.title = label ? `${action === 'undo' ? 'Undo' : 'Redo'}: ${label}` : `Nothing to ${action}`;
        }
    }
    function restoreEdit(action) {
        if (framingDialog.open || document.getElementById('new-workspace-dialog').open || !loadingOverlay.classList.contains('hidden')) return;
        const restored = history[action]();
        if (!restored) return;
        restored.diptychs.forEach(pair => pairPhotos(pair).filter(Boolean).forEach(image => {
            const seen = new Set();
            while (relinkAliases.has(image.path) && !seen.has(image.path)) { seen.add(image.path); image.path = relinkAliases.get(image.path); }
        }));
        Object.assign(appState, restored, {selectedImagePath: null});
        appState.previewRequestSeq++;
        renderImagePool(); renderDiptychTray(); renderActiveDiptychUI();
        requestPreviewRefresh(); persistDiptychOrder(); saveSettings(); updateHistoryControls();
    }

    const trayPreviewCache = new Map();
    const isMissing = path => Boolean(path && appState.images.find(image => image.path === path)?.missing);
    function saveWorkspace() {
        if (!workspaceReady) return;
        const indicator = document.getElementById('workspace-save-status');
        try {
            localStorage.setItem('diptychWorkspace', Workspace.serialize(appState));
            indicator.textContent = 'Saved on this device';
            indicator.classList.remove('save-error');
            document.getElementById('previous-workspace-btn').hidden = !localStorage.getItem('diptychWorkspaceBackup');
        } catch (error) {
            indicator.textContent = 'Not saved - browser storage unavailable';
            indicator.classList.add('save-error');
        }
    }
    async function restoreWorkspace(key = 'diptychWorkspace') {
        let raw = null;
        try {
            document.getElementById('restore-workspace-btn').hidden = !localStorage.getItem('diptychWorkspaceBackup');
            raw = localStorage.getItem(key);
        } catch (error) {
            workspaceReady = false;
            return false;
        }
        if (!raw) return true;
        try {
            const data = JSON.parse(raw);
            if (!Array.isArray(data?.images) || data.images.length > 2000) throw new Error('Invalid saved workspace');
            Workspace.read(raw, new Set(data.images.map(image => image?.path)), appState.diptychs[appState.activeDiptychIndex].config);
            showLoading('Restoring workspace...');
            const response = await fetch('/workspace_images', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({files:data.images.map(image=>image.path)})});
            if (!response.ok) throw new Error('Saved photos could not be checked');
            const result = await response.json();
            const restored = Workspace.read(raw, new Set(result.available), appState.diptychs[appState.activeDiptychIndex].config);
            Object.assign(appState,restored,{selectedImagePath:null});
            document.getElementById('library-search').value = appState.libraryQuery;
            renderImagePool(); renderDiptychTray(); renderActiveDiptychUI();
            if (appState.images.length) showAppContainer();
            requestPreviewRefresh();
            const missing = appState.images.filter(image=>image.missing).length;
            if (missing) showStatus(`${missing} saved photo${missing===1?' is':'s are'} missing. Relink ${missing===1?'it':'them'} in the library to restore ${missing===1?'its':'their'} framing.`, 'warning');
            else if (appState.images.length) showStatus('Workspace restored. Your photos and adjustments are ready.');
        } catch (error) {
            // Keep the source untouched if recovery fails or the server is unavailable.
            workspaceReady = false;
            document.getElementById('workspace-save-status').textContent = 'Recovery failed - saved workspace retained';
            showStatus(`Workspace could not be restored: ${error.message}. Reload to try again.`, 'warning');
            return false;
        } finally {
            hideLoading();
        }
        return true;
    }
    async function restorePreviousWorkspace(keepCurrent) {
        const current = Workspace.serialize(appState);
        const restored = await restoreWorkspace('diptychWorkspaceBackup');
        if (restored === false) return;
        try {
            if (keepCurrent) localStorage.setItem('diptychWorkspaceBackup', current);
            workspaceReady = true;
            history.clear(); relinkAliases.clear(); updateHistoryControls(); saveWorkspace();
        } catch (error) {
            workspaceReady = false;
            showStatus('The previous workspace opened, but this switch could not be saved. Reload to return to the saved workspace.', 'warning');
        }
    }
    function startNewWorkspace() {
        try {
            localStorage.setItem('diptychWorkspaceBackup', !workspaceReady && localStorage.getItem('diptychWorkspace') || Workspace.serialize(appState));
        } catch (error) {
            showStatus('Cannot start a new workspace because the current one could not be backed up.', 'error');
            return;
        }
        document.getElementById('new-workspace-dialog').close();
        const current = appState.diptychs[appState.activeDiptychIndex];
        const config = {...current.config};
        const empty = current.template ? {template:JSON.parse(JSON.stringify(current.template)), assignments:{}, config} : {image1:null,image2:null,config};
        history.clear(); relinkAliases.clear();
        Object.assign(appState,{images:[],diptychs:[empty],activeDiptychIndex:0,selectedImagePath:null,libraryQuery:'',libraryFilter:'all'});
        document.getElementById('library-search').value = '';
        appState.previewRequestSeq++;
        renderImagePool(); renderDiptychTray(); renderActiveDiptychUI(); updateHistoryControls(); hideStatus();
        welcomeScreen.classList.remove('hidden'); appContainer.classList.add('hidden');
        document.getElementById('restore-workspace-btn').hidden = false;
        workspaceReady = true; saveWorkspace(); persistDiptychOrder();
        selectImagesBtn.focus();
    }
    async function relinkPhoto(event) {
        const file = event.target.files[0], oldPath = relinkPath;
        if (!file || !oldPath) return;
        showLoading('Relinking photo...');
        try {
            const data = new FormData(); data.append('files[]',file);
            const response = await fetch('/upload_images',{method:'POST',body:data});
            const result = await response.json();
            const path = result.uploaded?.[0];
            if (!response.ok || !path) throw new Error(result.error || 'Choose a readable photo');
            const entry = appState.images.find(image=>image.path===oldPath);
            if (!entry) return;
            entry.path = path; entry.missing = false;
            appState.diptychs.forEach(pair => pairPhotos(pair).filter(Boolean).forEach(image => { if (image.path===oldPath) image.path=path; }));
            if (oldPath !== path) relinkAliases.set(oldPath,path);
            appState.selectedImagePath=null;
            renderImagePool(); renderDiptychTray(); renderActiveDiptychUI(); requestPreviewRefresh(); saveWorkspace(); persistDiptychOrder();
            showStatus('Photo relinked. Its framing and rotation have been retained.');
        } catch (error) { showStatus(`Photo could not be relinked: ${error.message}`, 'error'); }
        finally { hideLoading(); event.target.value=''; relinkPath=null; }
    }

    // --- ELEMENT SELECTORS ---
    const fileUploader = document.getElementById('file-uploader');
    const welcomeScreen = document.getElementById('welcome-screen');
    const appContainer = document.getElementById('app-container');
    const imagePool = document.getElementById('image-pool');
    const usedImagePool = document.getElementById('used-image-pool');
    const unpairedCount = document.getElementById('unpaired-count');
    const usedCount = document.getElementById('used-count');
    const mainCanvas = document.getElementById('main-canvas');
    const previewImage = document.getElementById('preview-image');
    const canvasGrid = document.getElementById('canvas-grid');
    const diptychTray = document.getElementById('diptych-tray');
    const leftPanel = document.getElementById('left-panel');
    const rightPanel = document.getElementById('right-panel');
    const selectImagesBtn = document.getElementById('select-images-btn');
    const uploadMoreBtn = document.getElementById('upload-more-btn');
    const uploadLabel = document.getElementById('upload-label');
    const downloadBtn = document.getElementById('download-btn');
    const downloadSelectedBtn = document.getElementById('download-selected-btn');
    const autoPairBtn = document.getElementById('auto-pair-btn');
    const groupingMethodSelect = document.getElementById('grouping-method');
    const unitSelect = document.getElementById('measurement-unit');
    const framingDialog = document.getElementById('framing-dialog');
    const outputSizeSelect = document.getElementById('output-size');
    const orientationBtn = document.getElementById('orientation-btn');
    const customDimContainer = document.getElementById('custom-dim-container');
    const customWidthInput = document.getElementById('custom-width');
    const customHeightInput = document.getElementById('custom-height');
    const outputDpiSelect = document.getElementById('output-dpi');
    const imageFittingSelect = document.getElementById('image-fitting');
    const borderSizeSlider = document.getElementById('border-size');
    const borderSizeValue = document.getElementById('border-size-value');
    const zipToggle = document.getElementById('zip-toggle');
    const loadingOverlay = document.getElementById('loading-overlay');
    const progressText = document.getElementById('progress-text');
    const progressBar = document.getElementById('progress-bar');
    const outerBorderSizeSlider = document.getElementById('outer-border-size');
    const outerBorderSizeValue = document.getElementById('outer-border-size-value');
    const borderColorInput = document.getElementById('border-color');
    const tabImagesBtn = document.getElementById('tab-images');
    const tabSettingsBtn = document.getElementById('tab-settings');
    const statusBanner = document.getElementById('status-banner');
    const statusMessage = document.getElementById('status-message');
    const statusCloseBtn = document.getElementById('status-close');
    // --- INITIALIZATION ---
    async function init() {
        addEventListeners();
        await loadLayouts();
        addNewDiptych();
        loadSavedSettings();
        initializeDragAndDrop();
        initializeFileDrop();
        initializeFraming();
        workspaceReady = (await restoreWorkspace()) !== false;
        historyReady = true;
        saveWorkspace();
        updateHistoryControls();
        const canvasSizer = new ResizeObserver(fitCanvasToWorkspace);
        canvasSizer.observe(document.getElementById('preview-panel'));
        canvasSizer.observe(document.querySelector('.workspace-heading'));
        canvasSizer.observe(document.getElementById('selection-bar'));
        new ResizeObserver(() => { keepActivePairVisible(); updateTrayNavButtons(); }).observe(diptychTray);
        diptychTray.addEventListener('scroll', updateTrayNavButtons, { passive: true });
    }

    // --- EVENT LISTENERS ---
    function addEventListeners() {
        [selectImagesBtn, uploadMoreBtn, uploadLabel].forEach(el => el.addEventListener('click', () => fileUploader.click()));
        ['undo', 'redo'].forEach(action => document.getElementById(`${action}-btn`).addEventListener('click', () => restoreEdit(action)));
        document.addEventListener('focusin', () => editGesture++);
        document.addEventListener('keydown', event => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target.closest('input, textarea, select, [contenteditable="true"]') || framingDialog.open) return;
            const key = event.key.toLowerCase();
            if (key === 'z' || key === 'y') {
                event.preventDefault();
                restoreEdit(key === 'y' || event.shiftKey ? 'redo' : 'undo');
            }
        });
        document.getElementById('relink-uploader').addEventListener('change', relinkPhoto);
        const newDialog = document.getElementById('new-workspace-dialog');
        document.getElementById('new-workspace-btn').addEventListener('click', () => newDialog.showModal());
        document.getElementById('new-workspace-cancel').addEventListener('click', () => newDialog.close());
        document.getElementById('new-workspace-confirm').addEventListener('click', startNewWorkspace);
        document.getElementById('restore-workspace-btn').addEventListener('click', () => restorePreviousWorkspace(false));
        document.getElementById('previous-workspace-btn').addEventListener('click', () => restorePreviousWorkspace(true));
        document.getElementById('library-search').addEventListener('input', event => {
            appState.libraryQuery = event.target.value; renderImagePool(); saveWorkspace();
        });
        document.getElementById('library-clear').addEventListener('click', () => {
            appState.libraryQuery = ''; document.getElementById('library-search').value = ''; renderImagePool(); saveWorkspace(); document.getElementById('library-search').focus();
        });
        document.querySelectorAll('.library-filters button').forEach(button => button.addEventListener('click', () => {
            appState.libraryFilter = button.dataset.filter; renderImagePool(); saveWorkspace();
        }));
        document.getElementById('cancel-selection').addEventListener('click', clearSelection);
        document.getElementById('selection-slots').addEventListener('click', event => {
            const button = event.target.closest('button[data-slot]');
            if (button) placeImage(appState.selectedImagePath, button.dataset.slot);
        });
        document.getElementById('layout-select').addEventListener('change', changeTemplate);
        document.getElementById('layout-update-btn').addEventListener('click', changeTemplate);
        document.getElementById('swap-photos-btn').addEventListener('click', () => {
            const pair = appState.diptychs[appState.activeDiptychIndex];
            const [first, second] = Layouts.keys(pair);
            if (!second || !Layouts.get(pair, first) || !Layouts.get(pair, second)) return;
            const before = snapshot();
            const firstImage = Layouts.get(pair, first);
            Layouts.set(pair, first, Layouts.get(pair, second));
            Layouts.set(pair, second, firstImage);
            clearSelection(); renderDiptychTray(); requestPreviewRefresh(); persistDiptychOrder(); recordEdit(before, 'Swap photos');
        });
        fileUploader.addEventListener('change', handleFileUpload);
        downloadBtn.addEventListener('click', () => generateDiptychs(false));
        downloadSelectedBtn.addEventListener('click', () => generateDiptychs(true));
        document.getElementById('apply-to-all-btn').addEventListener('click', applyLayoutToAll);
        autoPairBtn.addEventListener('click', autoPairImages);
        document.getElementById('tab-preview').addEventListener('click', () => toggleMobileTab('preview'));
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && !framingDialog.open && !document.getElementById('new-workspace-dialog').open) { clearSelection(); toggleMobileTab('preview'); } });
        canvasGrid.addEventListener('click', event => {
            const zone = event.target.closest('.drop-zone');
            if (!zone) return;
            const placed = Layouts.get(appState.diptychs[appState.activeDiptychIndex], zone.dataset.slot);
            if (placed && !appState.selectedImagePath) openFraming(zone.dataset.slot);
            else placeImage(appState.selectedImagePath, zone.dataset.slot);
        });
        outputSizeSelect.addEventListener('change', handleOutputSizeChange);
        unitSelect.addEventListener('change', handleUnitChange);
        orientationBtn.addEventListener('click', toggleOrientation);
        [customWidthInput, customHeightInput].forEach(el => el.addEventListener('input', handleConfigChange));
        outputDpiSelect.addEventListener('change', handleConfigChange);
        imageFittingSelect.addEventListener('change', handleConfigChange);
        borderSizeSlider.addEventListener('input', handleConfigChange);
        outerBorderSizeSlider.addEventListener('input', handleConfigChange);
        borderColorInput.addEventListener('input', handleConfigChange);
        document.querySelectorAll('.mat-swatch').forEach(swatch => swatch.addEventListener('click', () => {
            if (borderColorInput.disabled) return;
            const color = swatch.dataset.color;
            if (!color) return;
            borderColorInput.value = color;
            handleConfigChange({ target: borderColorInput, type: 'change' });
        }));

        document.addEventListener('click', (e) => {
            if (e.target.closest('.btn-frame')) openFraming(e.target.closest('.btn-frame').dataset.slot);
            if (e.target.closest('.btn-rotate')) handleRotate(e);
            if (e.target.closest('.btn-remove')) handleRemove(e);
        });
        diptychTray.addEventListener('click', handleTrayClick);
        document.getElementById('scroll-left-btn').addEventListener('click', () => scrollTray(-220));
        document.getElementById('scroll-right-btn').addEventListener('click', () => scrollTray(220));
        if (tabImagesBtn && tabSettingsBtn) {
            tabImagesBtn.addEventListener('click', () => toggleMobileTab('images'));
            tabSettingsBtn.addEventListener('click', () => toggleMobileTab('settings'));
        }
        if (statusCloseBtn) {
            statusCloseBtn.addEventListener('click', () => hideStatus());
        }
    }

    // --- EXTERNAL OS FILE DRAG & DROP ---
    function isExternalFileDrag(event) {
        const types = event.dataTransfer?.types;
        return Boolean(types && Array.from(types).includes('Files'));
    }

    function initializeFileDrop() {
        const welcomeDropzone = document.getElementById('welcome-dropzone');
        const overlay = document.getElementById('file-drop-overlay');
        let dragDepth = 0;

        if (welcomeDropzone) {
            welcomeDropzone.addEventListener('click', event => {
                if (!event.target.closest('button')) fileUploader.click();
            });
        }

        window.addEventListener('dragenter', event => {
            if (!isExternalFileDrag(event)) return;
            event.preventDefault();
            dragDepth++;
            if (!welcomeScreen.classList.contains('hidden')) {
                welcomeDropzone?.classList.add('file-drag-over');
            } else {
                overlay?.classList.remove('hidden');
            }
        });

        window.addEventListener('dragover', event => {
            if (!isExternalFileDrag(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
        });

        window.addEventListener('dragleave', event => {
            if (!isExternalFileDrag(event)) return;
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) {
                welcomeDropzone?.classList.remove('file-drag-over');
                overlay?.classList.add('hidden');
            }
        });

        window.addEventListener('drop', event => {
            if (!isExternalFileDrag(event)) return;
            event.preventDefault();
            dragDepth = 0;
            welcomeDropzone?.classList.remove('file-drag-over');
            overlay?.classList.add('hidden');
            if (event.dataTransfer?.files?.length) {
                uploadFiles(event.dataTransfer.files);
            }
        });
    }

    // --- UI & STATE ---
    function showAppContainer() {
        if (!welcomeScreen.classList.contains('hidden')) {
            welcomeScreen.classList.add('hidden');
            appContainer.classList.remove('hidden');
            if (window.innerWidth >= 900) {
                leftPanel.classList.remove('hidden');
                rightPanel.classList.remove('hidden');
            }
        }
    }

    function updateCanvasAspectRatio(config) {
        let w = config.width;
        let h = config.height;
        if (config.orientation === 'portrait') {
            [w, h] = [h, w];
        }
        mainCanvas.style.aspectRatio = `${w} / ${h}`;
        mainCanvas.style.setProperty("--canvas-ratio", w / h);
        const pair = appState.diptychs[appState.activeDiptychIndex];
        if (!pair?.template) {
            canvasGrid.style.gridTemplateColumns = config.orientation === "portrait" ? "1fr" : "1fr 1fr";
            canvasGrid.style.gridTemplateRows = config.orientation === "portrait" ? "1fr 1fr" : "1fr";
        }
        fitCanvasToWorkspace();
    }

    function fitCanvasToWorkspace() {
        const panel = document.getElementById('preview-panel');
        if (window.innerWidth < 900 || !panel.clientHeight) return;
        const style = getComputedStyle(panel);
        let height = panel.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        for (const element of [panel.querySelector('.workspace-heading'), panel.querySelector('.placement-hint-row'), document.getElementById('selection-bar')]) {
            if (!element || element.hidden) continue;
            const childStyle = getComputedStyle(element);
            height -= element.getBoundingClientRect().height + (parseFloat(childStyle.marginTop) || 0) + (parseFloat(childStyle.marginBottom) || 0);
        }
        mainCanvas.style.setProperty('--available-canvas-height', `${Math.max(60, height)}px`);
    }

    function toggleMobileTab(which) {
        appContainer.dataset.view = which;
        ['images', 'settings', 'preview'].forEach(view => {
            const button = document.getElementById(`tab-${view}`);
            button.classList.toggle('mobile-tab-active', view === which);
            button.setAttribute('aria-pressed', String(view === which));
        });
    }

    function clearSelection() {
        const path = appState.selectedImagePath;
        appState.selectedImagePath = null;
        renderImagePool(); renderActiveDiptychUI(true);
        if (path) document.querySelector(`.img-thumbnail[data-path="${CSS.escape(path)}"]`)?.focus();
    }

    function renderSelection() {
        const bar = document.getElementById('selection-bar');
        const path = appState.selectedImagePath;
        bar.hidden = !path;
        document.getElementById('selection-name').textContent = path ? `Selected: ${path}` : '';
        const pair = appState.diptychs[appState.activeDiptychIndex];
        const buttons = document.getElementById('selection-slots');
        buttons.replaceChildren();
        Layouts.keys(pair).forEach((slot, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-secondary btn-xs';
            button.dataset.slot = slot;
            const labelNoun = pair?.template ? 'cell' : 'slot';
            button.textContent = `${Layouts.get(pair, slot) ? 'Replace' : 'Place in'} ${labelNoun} ${index + 1}`;
            buttons.append(button);
        });
        fitCanvasToWorkspace();
    }

    function placeImage(path, slot) {
        if (!path) {
            showStatus('Select an image from Available or Placed, then choose a slot.');
            toggleMobileTab('images');
            return;
        }
        if (!appState.images.some(image => image.path === path)) return;
        const active = appState.diptychs[appState.activeDiptychIndex];
        const before = snapshot();
        const previousImage = appState.diptychs.flatMap(pairPhotos).find(image => image?.path === path);
        removeImageFromDiptychs(path);
        Layouts.set(active, slot, { ...previousImage, path, auto_rotate: false });
        appState.selectedImagePath = null;
        document.getElementById('placement-hint').textContent = 'Select an image, then click a slot. You can also drag images.';
        renderImagePool();
        renderDiptychTray();
        renderActiveDiptychUI();
        requestPreviewRefresh();
        toggleMobileTab('preview');
        document.querySelector(`.drop-zone[data-slot="${CSS.escape(String(slot))}"]`)?.focus();
        recordEdit(before, 'Place photo');
        persistDiptychOrder();
    }

    async function handleFileUpload(event) {
        const files = event.target.files;
        if (!files?.length) return;
        try {
            await uploadFiles(files);
        } finally {
            event.target.value = null;
        }
    }

    async function uploadFiles(files) {
        if (!files || !files.length) return;
        hideStatus();
        showLoading('Uploading images...');
        const formData = new FormData();
        Array.from(files).forEach(file => formData.append('files[]', file));
        try {
            const response = await fetch('/upload_images', { method: 'POST', body: formData });
            const result = await response.json().catch(() => ({}));
            if (!response.ok && !(result.uploaded || []).length) {
                throw new Error(result.error || 'No readable images found. Choose JPEG, PNG, WebP or TIFF files.');
            }
            let uploadedNames;
            let invalidNames = [];
            // The server returns an object with either a list of uploaded names
            // or both uploaded and invalid keys.  Support both formats.
            if (Array.isArray(result)) {
                uploadedNames = result;
            } else {
                uploadedNames = result.uploaded || [];
                invalidNames = result.invalid || [];
            }
            if (invalidNames.length) {
                showStatus(`Some files were not uploaded: ${invalidNames.join(', ')}`, 'warning');
            }
            const newImages = uploadedNames.map(name => ({ path: name }));
            newImages.forEach(newImg => {
                if (!appState.images.some(existing => existing.path === newImg.path)) {
                    appState.images.push(newImg);
                }
            });
            renderImagePool();
            showAppContainer();
            saveWorkspace();
        } catch (error) {
            console.error('Upload failed:', error);
            showStatus(`Upload failed: ${error.message}`, 'error');
        } finally {
            hideLoading();
        }
    }

    function addNewDiptych(andSwitch = true) {
        const before = snapshot();
        let baseConfig = { fit_mode: 'fit', gap: 20, width: 6, height: 4, orientation: 'landscape', dpi: 300, outer_border: 20, border_color: '#ffffff', crop_focus: [0.5, 0.5] };
        if (appState.diptychs.length > 0) {
            baseConfig = { ...appState.diptychs[appState.activeDiptychIndex].config };
        }
        const active = appState.diptychs[appState.activeDiptychIndex];
        const newDiptych = active?.template
            ? { template: JSON.parse(JSON.stringify(active.template)), assignments: {}, config: { ...baseConfig } }
            : { image1: null, image2: null, config: { ...baseConfig } };
        appState.diptychs.push(newDiptych);
        if (andSwitch) appState.activeDiptychIndex = appState.diptychs.length - 1;
        renderDiptychTray();
        if (andSwitch) { renderActiveDiptychUI(); requestPreviewRefresh(); }
        persistDiptychOrder();
        recordEdit(before, 'Add pair');
    }

    function switchActiveDiptych(index) {
        if (index >= 0 && index < appState.diptychs.length) {
            appState.activeDiptychIndex = index;
            renderDiptychTray();
            renderActiveDiptychUI();
            requestPreviewRefresh();
            saveWorkspace();
        }
    }

    function deleteDiptych(index) {
        if (appState.diptychs.length <= 1) return;
        if (index >= 0 && index < appState.diptychs.length) {
            const before = snapshot();
            appState.diptychs.splice(index, 1);
            if (index < appState.activeDiptychIndex) appState.activeDiptychIndex--;
            if (appState.activeDiptychIndex >= appState.diptychs.length) {
                appState.activeDiptychIndex = appState.diptychs.length - 1;
            }
            renderDiptychTray();
            renderImagePool();
            renderActiveDiptychUI();
            requestPreviewRefresh();
            persistDiptychOrder();
            recordEdit(before, 'Delete pair');
        }
    }

    async function autoPairImages() {
        if (appState.images.length === 0) return;
        if (appState.images.some(image => image.missing)) { showStatus('Relink missing photos before using Auto Pair.', 'warning'); return; }
        const before = snapshot();
        showLoading('Pairing images...');
        try {
            const baseConfig = appState.diptychs.length > 0
                ? { ...appState.diptychs[appState.activeDiptychIndex].config }
                : { fit_mode: 'fit', gap: 20, width: 6, height: 4, orientation: 'landscape', dpi: 300, outer_border: 20, border_color: '#ffffff' };
            // Determine grouping method from the selector.  Defaults to chronological.
            const method = groupingMethodSelect ? groupingMethodSelect.value : 'chronological';
            const response = await fetch('/auto_group', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, files: appState.images.map(image => image.path) }) });
            if (!response.ok) throw new Error('Auto grouping failed');
            const data = await response.json();
            const active = appState.diptychs[appState.activeDiptychIndex];
            if (active?.template) {
                const template = JSON.parse(JSON.stringify(active.template));
                const oldPairs = appState.diptychs;
                const previous = new Map(oldPairs.flatMap(pairPhotos).filter(Boolean).map(photo => [photo.path, photo]));
                const filenames = data.pairs.flat().filter(Boolean);
                appState.diptychs = [];
                for (let i = 0; i < filenames.length; i += template.cells.length) {
                    const pair = { template: JSON.parse(JSON.stringify(template)), assignments: {}, config: { ...baseConfig } };
                    template.cells.forEach((cell, j) => {
                        const path = filenames[i + j];
                        pair.assignments[cell.id] = path ? { ...previous.get(path), path, auto_rotate: false } : null;
                    });
                    const old = oldPairs.find(item => item.template?.id === template.id && Layouts.keys(pair).every(key => Layouts.get(item, key)?.path === Layouts.get(pair, key)?.path));
                    if (old?.selected === false) pair.selected = false;
                    appState.diptychs.push(pair);
                }
            } else {
                appState.diptychs = EditHistory.pair(data.pairs, appState.diptychs, baseConfig);
            }
            if (appState.diptychs.length === 0) addNewDiptych();
            appState.activeDiptychIndex = 0;
            renderDiptychTray();
            renderImagePool();
            renderActiveDiptychUI();
            requestPreviewRefresh();
            persistDiptychOrder();
            recordEdit(before, 'Auto Pair');
        } catch (err) {
            showStatus(`Auto pairing failed: ${err.message}`, 'error');
        } finally {
            hideLoading();
        }
    }


    function migrateMeasurements(config) {
        config.gap_inches ??= (config.gap || 0) / config.dpi;
        config.outer_border_inches ??= (config.outer_border || 0) / config.dpi;
    }

    function handleUnitChange() {
        if (!validateVisibleLengths()) {
            unitSelect.value = appState.measurementUnit;
            return;
        }
        appState.measurementUnit = unitSelect.value;
        renderActiveDiptychUI();
        saveSettings();
    }

    function handleOutputSizeChange() {
        if (outputSizeSelect.value === 'custom') {
            customWidthInput.focus();
            return;
        }
        const before = snapshot();
        const config = appState.diptychs[appState.activeDiptychIndex].config;
        [config.width, config.height] = outputSizeSelect.value.split('x').map(Number);
        if (config.width === config.height) config.orientation = 'landscape';
        renderActiveDiptychUI();
        handleConfigChange(undefined, before);
    }

    function saveSettings() {
        saveWorkspace();
        try {
            const config = appState.diptychs[appState.activeDiptychIndex]?.config;
            if (!config) return;
            localStorage.setItem('diptychSettings', JSON.stringify({ version: 2, unit: appState.measurementUnit, config }));
        } catch (err) { console.warn('Failed to save settings', err); }
    }

    function loadSavedSettings() {
        try {
            const settings = JSON.parse(localStorage.getItem('diptychSettings') || 'null');
            if (!settings) return;
            const active = appState.diptychs[appState.activeDiptychIndex];
            if (settings.version === 2 && settings.config) {
                active.config = { ...active.config, ...settings.config };
                appState.measurementUnit = ['mm', 'in', 'px'].includes(settings.unit) ? settings.unit : 'in';
            } else {
                // Migrate the original inch dimensions / pixel spacing preference.
                const dimensions = settings.outputSize === 'custom' ? [Number(settings.customWidth), Number(settings.customHeight)] : (settings.outputSize || '6x4').split('x').map(Number);
                if (dimensions.every(value => value > 0 && Number.isFinite(value))) [active.config.width, active.config.height] = dimensions;
                active.config.dpi = Number(settings.dpi) || 300;
                active.config.orientation = settings.orientation || 'landscape';
                active.config.gap = settings.border ?? 20;
                active.config.outer_border = settings.outerBorder ?? 20;
                active.config.fit_mode = settings.fitMode || 'fit';
                active.config.border_color = settings.borderColor || '#ffffff';
                active.config.crop_focus = settings.cropFocus || [0.5, 0.5];
            }
            migrateMeasurements(active.config);
            renderActiveDiptychUI();
        } catch (err) { console.warn('Failed to load settings', err); }
    }

    function visibleLengths(dpi = Number(outputDpiSelect.value)) {
        const unit = appState.measurementUnit;
        return [customWidthInput, customHeightInput, borderSizeSlider, outerBorderSizeSlider].map(input => Measurements.toInches(input.value || NaN, unit, dpi));
    }

    function validateVisibleLengths() {
        const lengths = visibleLengths();
        const dpi = Number(outputDpiSelect.value);
        let error = Measurements.validate(...lengths, dpi);
        if (!error && appState.diptychs[appState.activeDiptychIndex]?.template && lengths[0] * lengths[1] * dpi * dpi > 100000000) {
            error = 'Keep the output at or below 100 megapixels.';
        }
        const message = document.getElementById('dimension-error');
        message.textContent = error;
        message.classList.toggle('hidden', !error);
        [customWidthInput, customHeightInput, borderSizeSlider, outerBorderSizeSlider].forEach(input => input.setAttribute('aria-invalid', String(Boolean(error))));
        return !error;
    }

    function handleConfigChange(event, previous) {
        const active = appState.diptychs[appState.activeDiptychIndex];
        if (!active) return;
        if (active.template && (event?.target === customWidthInput || event?.target === customHeightInput)) {
            const ratio = active.template.canvas.width / active.template.canvas.height;
            const value = Number(event.target.value);
            if (Number.isFinite(value) && value > 0) {
                if (event.target === customWidthInput) customHeightInput.value = Number((value / ratio).toFixed(6));
                else customWidthInput.value = Number((value * ratio).toFixed(6));
            }
        }
        if (!validateVisibleLengths()) return;
        const before = previous || snapshot();
        const config = active.config;
        migrateMeasurements(config);
        const target = event?.target;
        const dpi = Number(outputDpiSelect.value);
        const [width, height, gap, border] = visibleLengths(dpi);
        const pixelDpiChange = target === outputDpiSelect && appState.measurementUnit === 'px';
        const fixedPixelTemplate = active.template?.canvas.unit === 'px' && target === outputDpiSelect && !pixelDpiChange;
        if (fixedPixelTemplate) {
            config.width *= config.dpi / dpi;
            config.height *= config.dpi / dpi;
        }
        if (target === customWidthInput || target === customHeightInput || pixelDpiChange) {
            config.width = Math.max(width, height);
            config.height = Math.min(width, height);
            config.orientation = width < height ? 'portrait' : 'landscape';
            if (!pixelDpiChange) outputSizeSelect.value = 'custom';
        }
        if (target === borderSizeSlider || pixelDpiChange) config.gap_inches = gap;
        if (target === outerBorderSizeSlider || pixelDpiChange) config.outer_border_inches = border;
        config.dpi = dpi;
        config.gap = Math.round(config.gap_inches * dpi);
        config.outer_border = Math.round(config.outer_border_inches * dpi);
        config.fit_mode = imageFittingSelect.value;
        config.border_color = borderColorInput.value;
        renderActiveDiptychUI(Boolean(target && [customWidthInput, customHeightInput, borderSizeSlider, outerBorderSizeSlider].includes(target)));
        updateActiveTrayPreview();
        requestPreviewRefresh();
        saveSettings();
        recordEdit(before, 'Change layout', event?.type === 'input' ? `${target.id}:${editGesture}` : null);
    }

    function applyLayoutToAll() {
        if (!validateVisibleLengths()) {
            showStatus('Correct the output dimensions, spacing or border before applying the layout.', 'warning');
            return;
        }
        const before = snapshot();
        const source = appState.diptychs[appState.activeDiptychIndex];
        const config = source.config;
        const changes = appState.diptychs.map(pair => Layouts.change(pair, source.template || null));
        const unassigned = changes.reduce((count, change) => count + change.unassigned.length, 0);
        if (unassigned && !window.confirm(`${unassigned} photo(s) will return to the library. Continue?`)) return;
        appState.diptychs = changes.map(change => ({ ...change.pair, config: JSON.parse(JSON.stringify(config)) }));
        renderImagePool(); renderDiptychTray(); renderActiveDiptychUI();
        requestPreviewRefresh(); persistDiptychOrder();
        recordEdit(before, 'Apply layout to all pairs');
        showStatus('Layout applied to all compositions. Individual photo framing was kept.');
    }

    function serializeDiptych(diptych) {
        const payload = JSON.parse(JSON.stringify(diptych));
        Layouts.keys(payload).forEach(key => { if (isMissing(Layouts.get(payload, key)?.path)) Layouts.set(payload, key, null); });
        pairPhotos(payload).filter(Boolean).forEach(image => {
            image.crop_focus ??= diptych.config.crop_focus || [0.5, 0.5];
            image.auto_rotate = false;
        });
        return payload;
    }

    function toggleOrientation() {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych || !validateVisibleLengths()) return;
        const before = snapshot();
        activeDiptych.config.orientation = activeDiptych.config.orientation === 'landscape' ? 'portrait' : 'landscape';
        renderActiveDiptychUI();
        updateActiveTrayPreview();
        requestPreviewRefresh();
        saveSettings();
        recordEdit(before, 'Change orientation');
    }

    function handleRotate(e) {
        const slot = e.target.closest('button').dataset.slot;
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        const image = activeDiptych && Layouts.get(activeDiptych, slot);
        if (image) {
            const before = snapshot();
            image.rotation = ((image.rotation || 0) + 90) % 360;
            image.auto_rotate = false;
            renderActiveDiptychUI();
            updateActiveTrayPreview();
            requestPreviewRefresh();
            recordEdit(before, 'Rotate photo');
        }
    }

    function handleRemove(e) {
        const slot = e.target.closest('button').dataset.slot;
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        const image = activeDiptych && Layouts.get(activeDiptych, slot);
        if (image) {
            const before = snapshot();
            Layouts.set(activeDiptych, slot, null);
            renderImagePool();
            renderActiveDiptychUI();
            updateActiveTrayPreview();
            requestPreviewRefresh();
            persistDiptychOrder();
            recordEdit(before, 'Remove photo');
        }
    }

    // Remove an image path from all diptychs. Used when dragging an image
    // to a new slot so it acts like a move instead of a copy.
    function removeImageFromDiptychs(path) {
        appState.diptychs.forEach(pair => Layouts.keys(pair).forEach(key => {
            if (Layouts.get(pair, key)?.path === path) Layouts.set(pair, key, null);
        }));
    }

    function handleTrayClick(e) {
        if (e.target.closest('.pair-selection')) return;
        if (e.target.closest('.delete-diptych-btn')) {
            const item = e.target.closest('.diptych-tray-item');
            if (item) deleteDiptych(parseInt(item.dataset.index, 10));
            return;
        }
        const item = e.target.closest('.diptych-tray-item');
        if (item) switchActiveDiptych(parseInt(item.dataset.index, 10));
        else if (e.target.closest('.add-diptych-btn')) addNewDiptych();
    }

    function scrollTray(amount) {
        diptychTray.scrollBy({ left: amount, behavior: 'smooth' });
    }

    function updateTrayNavButtons() {
        const leftBtn = document.getElementById('scroll-left-btn');
        const rightBtn = document.getElementById('scroll-right-btn');
        if (!leftBtn || !rightBtn) return;
        const maxScroll = Math.max(0, diptychTray.scrollWidth - diptychTray.clientWidth);
        leftBtn.disabled = diptychTray.scrollLeft <= 2;
        rightBtn.disabled = maxScroll <= 2 || diptychTray.scrollLeft >= maxScroll - 2;
    }

    // --- RENDERING ---
    function renderImagePool() {
        imagePool.innerHTML = '';
        usedImagePool.innerHTML = '';
        const usedPaths = appState.diptychs.flatMap(pair => pairPhotos(pair).map(image => image?.path)).filter(Boolean);
        const query = appState.libraryQuery.trim().toLocaleLowerCase();
        const matches = image => image.path.toLocaleLowerCase().includes(query);
        const allUnused = appState.images.filter(img => !usedPaths.includes(img.path));
        const allUsed = appState.images.filter(img => usedPaths.includes(img.path));
        const unusedImages = allUnused.filter(matches);
        const usedImages = allUsed.filter(matches);
        unpairedCount.textContent = allUnused.length;
        usedCount.textContent = allUsed.length;
        let showUnused = appState.libraryFilter !== 'placed';
        let showUsed = appState.libraryFilter !== 'available';
        if (appState.libraryFilter === 'all') {
            showUnused = unusedImages.length > 0 || usedImages.length === 0;
            showUsed = usedImages.length > 0;
        }
        document.getElementById('available-images-section').hidden = !showUnused;
        document.getElementById('library-clear').hidden = !query;
        document.querySelectorAll('.library-filters button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === appState.libraryFilter)));
        const shown = (showUnused ? unusedImages.length : 0) + (showUsed ? usedImages.length : 0);
        document.getElementById('library-results').textContent = query ? `${shown} matching photo${shown === 1 ? '' : 's'}` : `${appState.images.length} photos · ${allUnused.length} available`;
        function createThumb(imgData) {
            const thumbContainer = document.createElement('button');
            thumbContainer.type = 'button';
            thumbContainer.draggable = true;
            thumbContainer.setAttribute('aria-label', `Select ${imgData.path}`);
            thumbContainer.setAttribute('aria-pressed', String(appState.selectedImagePath === imgData.path));
            thumbContainer.title = imgData.path;
            thumbContainer.addEventListener('click', () => {
                appState.selectedImagePath = appState.selectedImagePath === imgData.path ? null : imgData.path;
                renderImagePool();
                renderActiveDiptychUI(true);
                document.querySelector(`.img-thumbnail[data-path="${CSS.escape(imgData.path)}"]`)?.focus();
                if (appState.selectedImagePath) document.getElementById('placement-hint').textContent = 'Choose a slot above, click the preview, or cancel to return to framing.';
                toggleMobileTab('preview');
            });
            thumbContainer.className = 'img-thumbnail thumbnail-loading';
            thumbContainer.dataset.path = imgData.path;
            const imgEl = document.createElement('img');
            // Provide alt text for accessibility.  Use the basename of the
            // uploaded file as a descriptive label so screen readers can
            // identify each image.  This also assists users with visual
            // impairments when navigating the image pool.
            const baseName = imgData.path.split(/[/\\]/).pop();
            imgEl.alt = baseName;
            if (!imgData.missing) imgEl.src = `/thumbnail/${encodeURIComponent(imgData.path)}`;
            else { thumbContainer.classList.remove('thumbnail-loading'); thumbContainer.classList.add('thumbnail-error'); imgEl.alt = 'Missing photo'; }
            imgEl.onload = () => { imgEl.classList.add('loaded'); thumbContainer.classList.remove('thumbnail-loading'); };
            imgEl.onerror = () => { thumbContainer.classList.remove('thumbnail-loading'); thumbContainer.classList.add('thumbnail-error'); imgEl.alt = `Preview unavailable: ${baseName}`; };
            const filenameDiv = document.createElement('div');
            filenameDiv.className = 'filename';
            imgData.path.split(/([_-])/).forEach((part, idx, arr) => {
                if (!part) return;
                filenameDiv.append(document.createTextNode(part));
                if ((part === '_' || part === '-') && idx < arr.length - 1) {
                    filenameDiv.append(document.createElement('wbr'));
                }
            });
            thumbContainer.append(imgEl, filenameDiv);
            const card = document.createElement('div'); card.className = 'library-card'; card.append(thumbContainer);
            if (imgData.missing) {
                const relink = document.createElement('button'); relink.className = 'photo-location missing-photo'; relink.type = 'button'; relink.textContent = 'Missing - relink photo';
                relink.setAttribute('aria-label', `Relink ${imgData.path}`);
                relink.addEventListener('click', () => { relinkPath = imgData.path; document.getElementById('relink-uploader').click(); }); card.append(relink);
            }
            const pairIndex = appState.diptychs.findIndex(pair => pairPhotos(pair).some(image => image?.path === imgData.path));
            if (pairIndex !== -1) {
                const pairKeys = Layouts.keys(appState.diptychs[pairIndex]);
                const slot = pairKeys.find(key => Layouts.get(appState.diptychs[pairIndex], key)?.path === imgData.path);
                const slotNumber = pairKeys.indexOf(slot) + 1;
                const isTemplate = Boolean(appState.diptychs[pairIndex].template);
                const location = document.createElement('button'); location.type = 'button'; location.className = 'photo-location';
                location.textContent = `${isTemplate ? 'Comp' : 'Pair'} ${pairIndex + 1} · Photo ${slotNumber}`;
                location.setAttribute('aria-label', `Go to ${isTemplate ? 'composition' : 'pair'} ${pairIndex + 1} containing ${imgData.path}`);
                location.addEventListener('click', () => { appState.selectedImagePath = null; switchActiveDiptych(pairIndex); renderImagePool(); document.querySelector(`.drop-zone[data-slot="${CSS.escape(String(slot))}"]`)?.focus(); }); card.append(location);
            }
            return card;
        }
        unusedImages.forEach(imgData => imagePool.appendChild(createThumb(imgData)));
        usedImages.forEach(imgData => usedImagePool.appendChild(createThumb(imgData)));
        if (!unusedImages.length) imagePool.innerHTML = `<p class="pool-empty">${query ? 'No available photos match. Clear the search or try another filename.' : 'All photos are placed. Browse Placed to find or move a photo.'}</p>`;
        if (!usedImages.length) usedImagePool.innerHTML = `<p class="pool-empty">${query ? 'No placed photos match. Clear the search or try another filename.' : 'Placed photos will appear here with their pair location.'}</p>`;
        document.getElementById('used-images-section').hidden = !showUsed;
        document.getElementById('used-images-section').classList.remove('hidden');
        // Enable drag-and-drop reordering on the used image pool.  Destroy any previous
        // Sortable instance to avoid duplicates.
        if (appState.usedSortable) {
            try { appState.usedSortable.destroy(); } catch (err) {}
            appState.usedSortable = null;
        }
        if (typeof Sortable !== 'undefined' && usedImages.length > 1 && !query) {
            appState.usedSortable = new Sortable(usedImagePool, {
                animation: 150,
                onEnd: () => {
                    // Determine new order of used images based on DOM order
                    const newOrderPaths = Array.from(usedImagePool.querySelectorAll('.img-thumbnail')).map(el => el.dataset.path);
                    const newImages = [];
                    // Add used images in new order
                    newOrderPaths.forEach(path => {
                        const img = appState.images.find(i => i.path === path);
                        if (img) newImages.push(img);
                    });
                    // Append any remaining unused images preserving their order
                    appState.images.forEach(img => {
                        if (!newOrderPaths.includes(img.path)) {
                            newImages.push(img);
                        }
                    });
                    appState.images = newImages;
                    saveWorkspace();
                    // Re-render image pools to reflect new order
                    renderImagePool();
                }
            });
        }
    }

    function renderActiveDiptychUI(preserveCustom = false) {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;
        const { config } = activeDiptych;
        renderLayoutCells(activeDiptych);
        renderSelection();
        const firstTwo = pairPhotos(activeDiptych).slice(0, 2);
        document.getElementById('swap-photos-btn').disabled = firstTwo.length < 2 || !firstTwo.every(Boolean);
        const select = document.getElementById('layout-select');
        const template = activeDiptych.template;
        if (template && !Array.from(select.options).some(option => option.value === template.id)) {
            select.add(new Option(`${template.name} (saved)`, template.id));
        }
        select.value = template?.id || 'legacy';
        document.getElementById('layout-help').textContent = template
            ? `${template.name} · ${template.cells.length} cell${template.cells.length === 1 ? '' : 's'}. Dimensions scale proportionally.`
            : 'Classic diptych with adjustable spacing and border.';
        const diagram = document.getElementById('layout-diagram');
        diagram.hidden = !template;
        diagram.replaceChildren();
        if (template) {
            const c = template.canvas;
            diagram.style.aspectRatio = `${c.width} / ${c.height}`;
            template.cells.forEach((cell, index) => {
                const el = document.createElement('span');
                Object.assign(el.style, {
                    left: `${100 * cell.x / c.width}%`,
                    top: `${100 * cell.y / c.height}%`,
                    width: `${100 * cell.width / c.width}%`,
                    height: `${100 * cell.height / c.height}%`
                });
                el.textContent = String(index + 1);
                diagram.append(el);
            });
        }
        const currentFile = template && availableLayouts.find(item => item.id === template.id);
        document.getElementById('layout-update-btn').hidden = !currentFile || JSON.stringify(currentFile) === JSON.stringify(template);
        outputSizeSelect.disabled = Boolean(template);
        borderSizeSlider.disabled = Boolean(template);
        outerBorderSizeSlider.disabled = Boolean(template);
        borderColorInput.disabled = Boolean(template);
        document.getElementById('pair-heading').textContent = `${template ? 'Composition' : 'Pair'} ${appState.activeDiptychIndex + 1} of ${appState.diptychs.length}`;
        autoPairBtn.querySelector('span').textContent = template ? 'Auto Fill' : 'Auto Pair';
        migrateMeasurements(config);
        const [outputWidth, outputHeight] = Measurements.outputSize(config);
        const unit = appState.measurementUnit;
        const pixels = template ? Math.round : Math.floor;
        const pixelSummary = `${pixels(outputWidth * config.dpi)} × ${pixels(outputHeight * config.dpi)} px`;
        document.getElementById('output-summary').textContent = unit === 'px' ? `${pixelSummary} · ${config.dpi} DPI` : `${Measurements.display(outputWidth, unit, config.dpi)} × ${Measurements.display(outputHeight, unit, config.dpi)} ${unit} · ${pixelSummary}`;
        document.getElementById('resolution-help').textContent = unit === 'px' ? 'DPI changes print size; pixel dimensions stay fixed.' : 'DPI changes pixel resolution; print dimensions and spacing stay fixed.';
        unitSelect.value = unit;
        document.querySelectorAll('.length-unit').forEach(label => label.textContent = unit);
        customWidthInput.setAttribute('aria-label', `Output width (${unit})`);
        customHeightInput.setAttribute('aria-label', `Output height (${unit})`);
        [customWidthInput, customHeightInput, borderSizeSlider, outerBorderSizeSlider].forEach(input => { input.step = 'any'; input.min = input === borderSizeSlider || input === outerBorderSizeSlider ? '0' : unit === 'px' ? '2' : '0.01'; });
        for (const option of outputSizeSelect.options) {
            if (option.value === 'custom') continue;
            const [w, h] = option.value.split('x').map(Number);
            option.textContent = `${Measurements.display(w, unit, config.dpi)} × ${Measurements.display(h, unit, config.dpi)} ${unit}${w === h ? ' (square)' : ''}`;
        }
        document.querySelectorAll('.drop-zone').forEach(zone => {
            const placed = Layouts.get(activeDiptych, zone.dataset.slot);
            const missing = isMissing(placed?.path);
            const filled = Boolean(placed) && !missing;
            zone.classList.toggle('slot-missing', missing);
            zone.classList.toggle('slot-filled', filled);
            zone.setAttribute('aria-label', filled && !appState.selectedImagePath ? `Adjust photo ${zone.dataset.slot} in preview` : `${filled ? 'Replace' : 'Place selected image in'} slot ${zone.dataset.slot}`);
            zone.querySelector('span > span').textContent = missing ? 'Missing photo - relink in the library' : filled ? (appState.selectedImagePath ? 'Click to replace photo' : 'Adjust framing') : 'Select an image, then place it here';
        });
        updateCanvasAspectRatio(config);
        const preset = Array.from(outputSizeSelect.options).find(option => {
            const [w, h] = option.value.split('x').map(Number);
            return Math.abs(w - config.width) < 0.00001 && Math.abs(h - config.height) < 0.00001;
        });
        if (!preserveCustom) {
            outputSizeSelect.value = preset ? preset.value : 'custom';
            customWidthInput.value = Measurements.display(outputWidth, unit, config.dpi);
            customHeightInput.value = Measurements.display(outputHeight, unit, config.dpi);
            borderSizeSlider.value = Measurements.display(config.gap_inches, unit, config.dpi);
            outerBorderSizeSlider.value = Measurements.display(config.outer_border_inches, unit, config.dpi);
            document.getElementById('dimension-error').classList.add('hidden');
            [customWidthInput, customHeightInput, borderSizeSlider, outerBorderSizeSlider].forEach(input => input.setAttribute('aria-invalid', 'false'));
        }
        customDimContainer.classList.remove('hidden');
        outputDpiSelect.value = config.dpi;
        imageFittingSelect.value = config.fit_mode;
        borderSizeSlider.setAttribute('aria-label', `Space between photos (${unit})`);
        outerBorderSizeSlider.setAttribute('aria-label', `Outer border (${unit})`);
        borderSizeValue.textContent = unit;
        outerBorderSizeValue.textContent = unit;
        borderColorInput.value = config.border_color;
        const hexReadout = document.getElementById('border-color-hex');
        if (hexReadout) hexReadout.textContent = (config.border_color || '#ffffff').toUpperCase();
        const activeHex = (config.border_color || '#ffffff').toLowerCase();
        document.querySelectorAll('.mat-swatch').forEach(swatch => {
            const matches = (swatch.dataset.color || '').toLowerCase() === activeHex;
            swatch.classList.toggle('is-active', matches);
            swatch.setAttribute('aria-pressed', String(matches));
            swatch.disabled = Boolean(template);
        });
        // Sync preview background with current border color
        previewImage.style.backgroundColor = config.border_color;
        mainCanvas.style.backgroundColor = config.border_color;
        orientationBtn.innerHTML = config.orientation === 'landscape'
            ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2" ry="2"></rect></svg>`
            : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="2" ry="2"></rect></svg>`;
        orientationBtn.setAttribute('aria-label', `Toggle to ${config.orientation === 'landscape' ? 'portrait' : 'landscape'}`);
        const isSquare = config.width === config.height;
        orientationBtn.disabled = isSquare || Boolean(template);
        orientationBtn.classList.toggle('opacity-50', isSquare || Boolean(template));
        orientationBtn.classList.toggle('cursor-not-allowed', isSquare || Boolean(template));
        if (!appState.selectedImagePath) document.getElementById('placement-hint').textContent = pairPhotos(activeDiptych).some(Boolean) ? 'Click a photo to adjust it. Select an image from the library to replace it.' : 'Select an image, then click a slot. You can also drag images.';
        document.getElementById('image-1-controls').classList.toggle('hidden', Boolean(template) || !activeDiptych.image1);
        document.getElementById('image-2-controls').classList.toggle('hidden', Boolean(template) || !activeDiptych.image2);
        renderTemplatePhotoControls(activeDiptych);
        [1, 2].forEach(slot => {
            const image = activeDiptych[`image${slot}`];
            const thumb = document.getElementById(`image-${slot}-thumb`);
            if (!image) {
                if (thumb) thumb.removeAttribute('src');
                return;
            }
            const nameEl = document.getElementById(`image-${slot}-name`);
            nameEl.textContent = image.path;
            nameEl.title = image.path;
            document.getElementById(`image-${slot}-summary`).textContent = `${(image.fit_mode || config.fit_mode) === 'fill' ? 'Fill' : 'Fit'} · ${Math.round((image.zoom || 1) * 100)}% · ${image.rotation || 0}°`;
            if (thumb) {
                if (isMissing(image.path)) thumb.removeAttribute('src');
                else thumb.src = `/thumbnail/${encodeURIComponent(image.path)}`;
            }
        });
    }

    function renderLayoutCells(pair) {
        const signature = JSON.stringify(pair.template || null);
        if (canvasGrid.dataset.layoutSignature === signature) return;
        canvasGrid.dataset.layoutSignature = signature;
        canvasGrid.replaceChildren();
        canvasGrid.classList.toggle('template-grid', Boolean(pair.template));
        if (pair.template) {
            canvasGrid.style.gridTemplateColumns = '';
            canvasGrid.style.gridTemplateRows = '';
        }
        Layouts.keys(pair).forEach((key, index) => {
            const zone = document.createElement('button');
            zone.type = 'button';
            zone.className = 'drop-zone';
            zone.dataset.slot = key;
            const title = document.createElement('span');
            title.className = 'slot-badge';
            title.append(document.createTextNode(String(index + 1)));
            const caption = document.createElement('span');
            caption.className = 'slot-caption';
            title.append(caption);
            zone.append(title);
            if (pair.template) {
                const cell = pair.template.cells[index], c = pair.template.canvas;
                Object.assign(zone.style, {
                    position: 'absolute',
                    left: `${100 * cell.x / c.width}%`,
                    top: `${100 * cell.y / c.height}%`,
                    width: `${100 * cell.width / c.width}%`,
                    height: `${100 * cell.height / c.height}%`
                });
            }
            canvasGrid.append(zone);
        });
    }

    function renderTemplatePhotoControls(pair) {
        let container = document.getElementById('template-photo-controls');
        if (!container) {
            container = document.createElement('div');
            container.id = 'template-photo-controls';
            document.getElementById('image-1-controls').before(container);
        }
        container.replaceChildren();
        if (!pair.template) return;
        const { config } = pair;
        Layouts.keys(pair).forEach((key, index) => {
            const image = Layouts.get(pair, key);
            if (!image) return;
            const card = document.createElement('div');
            card.className = 'inspector-section photo-inspector-card template-photo-control';

            const head = document.createElement('div');
            head.className = 'photo-card-head';
            const pill = document.createElement('span');
            pill.className = 'slot-pill';
            pill.textContent = String(index + 1).padStart(2, '0');
            const thumb = document.createElement('img');
            thumb.className = 'inspector-thumb';
            thumb.alt = '';
            if (!isMissing(image.path)) thumb.src = `/thumbnail/${encodeURIComponent(image.path)}`;
            const meta = document.createElement('div');
            meta.className = 'photo-card-meta';
            const title = document.createElement('h3');
            title.className = 'photo-card-title';
            title.textContent = `Photo ${index + 1}`;
            const name = document.createElement('p');
            name.className = 'photo-name';
            name.textContent = image.path;
            name.title = image.path;
            meta.append(title, name);
            head.append(pill, thumb, meta);

            const summary = document.createElement('p');
            summary.className = 'framing-spec-pill';
            summary.textContent = `${(image.fit_mode || config.fit_mode) === 'fill' ? 'Fill' : 'Fit'} · ${Math.round((image.zoom || 1) * 100)}% · ${image.rotation || 0}°`;

            const frameBtn = document.createElement('button');
            frameBtn.type = 'button';
            frameBtn.dataset.slot = key;
            frameBtn.className = 'btn-frame btn btn-secondary btn-compact w-full';
            frameBtn.setAttribute('aria-label', `Adjust photo ${index + 1}`);
            frameBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.13 1 6 16a2 2 0 0 0 2 2h15"/><path d="M1 6.13 16 6a2 2 0 0 1 2 2v15"/></svg><span>Crop, position &amp; resize</span>`;

            const actions = document.createElement('div');
            actions.className = 'photo-card-actions';
            const rotateBtn = document.createElement('button');
            rotateBtn.type = 'button';
            rotateBtn.dataset.slot = key;
            rotateBtn.className = 'btn-rotate btn btn-ghost btn-xs';
            rotateBtn.setAttribute('aria-label', `Rotate photo ${index + 1}`);
            rotateBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg><span>Rotate</span>`;

            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.dataset.slot = key;
            removeBtn.className = 'btn-remove btn btn-ghost btn-danger-ghost btn-xs';
            removeBtn.setAttribute('aria-label', `Remove photo ${index + 1}`);
            removeBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg><span>Remove</span>`;

            actions.append(rotateBtn, removeBtn);
            card.append(head, summary, frameBtn, actions);
            container.append(card);
        });
    }

    function renderDiptychTray() {
        diptychTray.innerHTML = '';
        const activeKeys = new Set();
        appState.diptychs.forEach((diptych, index) => {
            const item = document.createElement('div');
            item.className = 'diptych-tray-item';
            item.dataset.index = index;

            const well = document.createElement('div');
            well.className = 'tray-preview-well';

            const preview = document.createElement('button');
            preview.type = 'button';
            preview.setAttribute('aria-label', `Edit ${diptych.template ? 'composition' : 'pair'} ${index + 1}`);
            preview.setAttribute('aria-pressed', String(index === appState.activeDiptychIndex));
            preview.className = 'diptych-tray-preview';
            if (index === appState.activeDiptychIndex) preview.classList.add('active');
            well.appendChild(preview);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.setAttribute('aria-label', `Delete ${diptych.template ? 'composition' : 'pair'} ${index + 1}`);
            delBtn.disabled = appState.diptychs.length === 1;
            delBtn.className = 'delete-diptych-btn';
            delBtn.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

            const footer = document.createElement('div');
            footer.className = 'tray-card-footer';
            const number = document.createElement('span');
            number.className = 'diptych-tray-number';
            number.textContent = index + 1;

            const selection = document.createElement('label');
            selection.className = 'pair-selection';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = diptych.selected !== false;
            checkbox.setAttribute('aria-label', `Select pair ${index + 1} for download`);
            checkbox.addEventListener('change', () => {
                const before = snapshot();
                diptych.selected = checkbox.checked;
                updateDownloadSelection();
                recordEdit(before, 'Change download selection');
            });
            selection.append(checkbox, document.createTextNode('Export'));
            footer.append(number, selection);

            item.append(well, delBtn, footer);
            diptychTray.appendChild(item);
            const cacheKey = updateTrayPreview(preview, diptych);
            if (cacheKey) activeKeys.add(cacheKey);
        });
        pruneTrayPreviewCache(activeKeys);

        const addButton = document.createElement('button');
        addButton.type = 'button';
        const templateMode = Boolean(appState.diptychs[appState.activeDiptychIndex]?.template);
        addButton.setAttribute('aria-label', templateMode ? 'Add composition' : 'Add pair');
        addButton.className = 'add-diptych-btn';
        addButton.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg><span>${templateMode ? 'Add composition' : 'Add pair'}</span>`;
        diptychTray.appendChild(addButton);

        // Enable drag-and-drop reordering of diptychs
        if (appState.traySortable) {
            try { appState.traySortable.destroy(); } catch (err) {}
            appState.traySortable = null;
        }
        const trayItems = diptychTray.querySelectorAll('.diptych-tray-item');
        if (typeof Sortable !== 'undefined' && trayItems.length > 1) {
            appState.traySortable = new Sortable(diptychTray, {
                animation: 150,
                filter: '.add-diptych-btn, .pair-selection',
                preventOnFilter: false,
                onEnd: () => {
                    const before = snapshot();
                    const order = Array.from(diptychTray.querySelectorAll('.diptych-tray-item'))
                        .map(el => parseInt(el.dataset.index, 10));
                    const newDiptychs = order.map(i => appState.diptychs[i]);
                    const newActive = order.indexOf(appState.activeDiptychIndex);
                    appState.diptychs = newDiptychs;
                    if (newActive !== -1) appState.activeDiptychIndex = newActive;
                    renderDiptychTray();
                    renderActiveDiptychUI();
                    recordEdit(before, 'Reorder pairs');
                    persistDiptychOrder();
                }
            });
        }
        updateDownloadSelection();
        requestAnimationFrame(() => {
            keepActivePairVisible();
            updateTrayNavButtons();
        });
    }

    function updateDownloadSelection() {
        const count = appState.diptychs.filter(pair => pair.selected !== false && pairPhotos(pair).some(Boolean)).length;
        downloadSelectedBtn.textContent = `Download Selected (${count})`;
        downloadSelectedBtn.disabled = count === 0;
    }

    function keepActivePairVisible() {
        const active = diptychTray.querySelector('.diptych-tray-item:has(.diptych-tray-preview.active)') || diptychTray.querySelector('.diptych-tray-preview.active');
        if (!active || !diptychTray.clientWidth) return;
        const frame = diptychTray.getBoundingClientRect(), card = active.getBoundingClientRect();
        if (card.left < frame.left + 12) diptychTray.scrollLeft -= frame.left + 12 - card.left;
        else if (card.right > frame.right - 12) diptychTray.scrollLeft += card.right - frame.right + 12;
    }

    function updateActiveTrayPreview() {
        updateDownloadSelection();
        const item = diptychTray.querySelectorAll('.diptych-tray-item')[appState.activeDiptychIndex];
        if (item) {
            const preview = item.querySelector('.diptych-tray-preview');
            if (preview) updateTrayPreview(preview, appState.diptychs[appState.activeDiptychIndex]);
        }
    }

    async function persistDiptychOrder() {
        saveWorkspace();
        try {
            const order = appState.diptychs.map(d => ({
                image1: d.image1 ? d.image1.path : null,
                image2: d.image2 ? d.image2.path : null,
            }));
            await fetch('/update_diptych_order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order })
            });
        } catch (err) {
            console.error('Failed to persist diptych order:', err);
        }
    }

    // --- WYSIWYG PREVIEW SYSTEM ---
    function requestPreviewRefresh() {
        clearTimeout(appState.previewDebounceTimer);
        appState.previewDebounceTimer = setTimeout(refreshWysiwygPreview, PREVIEW_DEBOUNCE_DELAY);
    }

    function showLowResPreview(diptych) {
        const container = document.getElementById('lowres-preview');
        const img1 = document.getElementById('lowres-img1');
        const img2 = document.getElementById('lowres-img2');
        if (!diptych) return;
        container.classList.remove('hidden');
        container.classList.toggle('portrait', diptych.config.orientation === 'portrait');
        container.classList.toggle('landscape', diptych.config.orientation !== 'portrait');
        container.style.backgroundColor = diptych.config.border_color;
        if (diptych.image1) {
            img1.src = `/thumbnail/${encodeURIComponent(diptych.image1.path)}`;
            img1.classList.remove('hidden');
        } else {
            img1.classList.add('hidden');
            img1.removeAttribute('src');
        }
        if (diptych.image2) {
            img2.src = `/thumbnail/${encodeURIComponent(diptych.image2.path)}`;
            img2.classList.remove('hidden');
        } else {
            img2.classList.add('hidden');
            img2.removeAttribute('src');
        }
    }

    function hideLowResPreview() {
        const container = document.getElementById('lowres-preview');
        container.classList.add('hidden');
    }

    async function refreshWysiwygPreview() {
        const requestSeq = ++appState.previewRequestSeq;
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych || !pairPhotos(activeDiptych).some(image => image && !isMissing(image.path))) {
            previewImage.classList.add('hidden');
            mainCanvas.classList.remove('preview-loading');
            hideLowResPreview();
            return;
        }
        // Ensure preview background matches outer border color
        previewImage.style.backgroundColor = activeDiptych.config.border_color;
        mainCanvas.style.backgroundColor = activeDiptych.config.border_color;
        if (!activeDiptych.template) showLowResPreview(serializeDiptych(activeDiptych));
        try {
            mainCanvas.classList.add('preview-loading');
            // Create a deep copy of the diptych and attach crop_focus to each image
            const diptychPayload = serializeDiptych(activeDiptych);
            const response = await fetch('/get_wysiwyg_preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ diptych: diptychPayload })
            });
            if (!response.ok) {
                throw new Error(`Preview failed: ${response.statusText}`);
            }
            const blob = await response.blob();
            const imageUrl = URL.createObjectURL(blob);
            if (requestSeq !== appState.previewRequestSeq) {
                URL.revokeObjectURL(imageUrl);
                return;
            }
            previewImage.onload = () => {
                if (requestSeq !== appState.previewRequestSeq) {
                    URL.revokeObjectURL(imageUrl);
                    return;
                }
                previewImage.classList.remove('hidden');
                mainCanvas.classList.remove('preview-loading');
                hideLowResPreview();
                URL.revokeObjectURL(imageUrl);
            };
            previewImage.onerror = () => {
                URL.revokeObjectURL(imageUrl);
                if (requestSeq !== appState.previewRequestSeq) return;
                previewImage.classList.add('hidden');
                mainCanvas.classList.remove('preview-loading');
                hideLowResPreview();
                showStatus('Preview could not be rendered. Change a layout setting to retry.', 'error');
            };
            previewImage.src = imageUrl;
        } catch (error) {
            if (requestSeq !== appState.previewRequestSeq) return;
            console.error('Preview generation failed:', error);
            showStatus('Preview could not be rendered. Change a layout setting to retry.', 'error');
            previewImage.classList.add('hidden');
            mainCanvas.classList.remove('preview-loading');
            hideLowResPreview();
        }
    }

    function pruneTrayPreviewCache(activeKeys) {
        for (const [key, url] of trayPreviewCache.entries()) {
            if (!activeKeys.has(key)) {
                URL.revokeObjectURL(url);
                trayPreviewCache.delete(key);
            }
        }
    }

    function updateTrayPreview(element, diptych) {
        if (element && diptych) {
            element.classList.toggle('portrait', diptych.config.orientation === 'portrait');
            element.classList.toggle('landscape', diptych.config.orientation !== 'portrait');
            element.textContent = pairPhotos(diptych).some(image => isMissing(image?.path)) ? 'Missing' : !pairPhotos(diptych).some(Boolean) ? 'Empty' : '';
        }
        if (!element || !diptych || !pairPhotos(diptych).some(image => image && !isMissing(image.path))) {
            if (element) element.style.backgroundImage = 'none';
            return null;
        }
        const diptychPayload = serializeDiptych(diptych);
        const cacheKey = JSON.stringify(diptychPayload);
        element.dataset.previewKey = cacheKey;
        const cachedUrl = trayPreviewCache.get(cacheKey);
        if (cachedUrl) {
            element.style.backgroundImage = `url(${cachedUrl})`;
            return cacheKey;
        }
        fetch('/get_wysiwyg_preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ diptych: diptychPayload })
        }).then(async response => {
            if (!response.ok) throw new Error('Tray preview failed');
            const imageBlob = await response.blob();
            let objectUrl = trayPreviewCache.get(cacheKey);
            if (!objectUrl) {
                objectUrl = URL.createObjectURL(imageBlob);
                trayPreviewCache.set(cacheKey, objectUrl);
            }
            if (element.isConnected && element.dataset.previewKey === cacheKey) {
                element.style.backgroundImage = `url(${objectUrl})`;
            }
        }).catch(error => {
            console.error("Tray preview failed:", error);
            if (element.isConnected && element.dataset.previewKey === cacheKey) {
                element.style.backgroundImage = 'none';
            }
        });
        return cacheKey;
    }

    // --- INDEPENDENT PHOTO FRAMING ---
    function initializeFraming() {
        const canvas = document.getElementById('framing-canvas');
        const close = () => framingDialog.close();
        ['framing-close', 'framing-cancel'].forEach(id => document.getElementById(id).addEventListener('click', close));
        framingDialog.addEventListener('close', () => {
            const trigger = appState.framing?.trigger;
            appState.framing = null;
            trigger?.focus();
        });
        document.getElementById('framing-mode').addEventListener('change', event => {
            const frame = appState.framing;
            frame.draft.fit_mode = event.target.value;
            frame.draft.zoom = 1;
            updateFraming();
        });
        ['zoom', 'x', 'y'].forEach(axis => document.getElementById(`framing-${axis}`).addEventListener('input', event => {
            const draft = appState.framing.draft;
            if (axis === 'zoom') draft.zoom = Number(event.target.value);
            else draft.crop_focus[axis === 'x' ? 0 : 1] = Number(event.target.value);
            updateFraming();
        }));
        document.getElementById('framing-rotate').addEventListener('click', () => {
            const frame = appState.framing;
            frame.draft.rotation = ((frame.draft.rotation || 0) + 90) % 360;
            frame.rotated = null;
            updateFraming();
        });
        document.getElementById('framing-reset').addEventListener('click', () => {
            Object.assign(appState.framing.draft, { rotation: 0, zoom: 1, crop_focus: [0.5, 0.5] });
            appState.framing.rotated = null;
            updateFraming();
        });
        document.getElementById('framing-apply').addEventListener('click', () => {
            const frame = appState.framing;
            if (!frame?.source || !frame.ready) return;
            const before = snapshot();
            Layouts.set(frame.pair, frame.slot, { ...frame.draft, crop_focus: [...frame.draft.crop_focus], auto_rotate: false });
            framingDialog.close();
            recordEdit(before, 'Adjust photo framing');
            renderActiveDiptychUI();
            updateActiveTrayPreview();
            requestPreviewRefresh();
        });
        let drag = null;
        canvas.addEventListener('pointerdown', event => {
            const frame = appState.framing;
            if (!frame?.ready || event.button !== 0) return;
            canvas.focus();
            canvas.setPointerCapture(event.pointerId);
            drag = { x: event.clientX, y: event.clientY, focus: [...frame.draft.crop_focus] };
        });
        canvas.addEventListener('pointermove', event => {
            if (!drag || !appState.framing?.geometry) return;
            const frame = appState.framing;
            const geometry = frame.geometry;
            const rect = canvas.getBoundingClientRect();
            const dx = (event.clientX - drag.x) * canvas.width / rect.width;
            const dy = (event.clientY - drag.y) * canvas.height / rect.height;
            const rangeX = canvas.width - geometry.width;
            const rangeY = canvas.height - geometry.height;
            if (Math.abs(rangeX) > 0.5) frame.draft.crop_focus[0] = clamp(drag.focus[0] + dx / rangeX);
            if (Math.abs(rangeY) > 0.5) frame.draft.crop_focus[1] = clamp(drag.focus[1] + dy / rangeY);
            updateFraming();
        });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => canvas.addEventListener(name, () => { drag = null; }));
        canvas.addEventListener('keydown', event => {
            const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, -1], ArrowDown: [1, 1] }[event.key];
            if (!direction || !appState.framing?.geometry) return;
            event.preventDefault();
            const frame = appState.framing;
            const axis = direction[0];
            const range = axis === 0 ? canvas.width - frame.geometry.width : canvas.height - frame.geometry.height;
            if (Math.abs(range) > 0.5) frame.draft.crop_focus[axis] = clamp(frame.draft.crop_focus[axis] + direction[1] * (range > 0 ? 1 : -1) * (event.shiftKey ? 0.1 : 0.01));
            updateFraming();
        });
        canvas.addEventListener('wheel', event => {
            const frame = appState.framing;
            if (!frame?.ready) return;
            event.preventDefault();
            const isFit = frame.draft.fit_mode === 'fit';
            const min = isFit ? 0.1 : 1;
            const max = isFit ? 1 : 4;
            const step = isFit ? 0.04 : 0.1;
            const delta = event.deltaY < 0 ? step : -step;
            frame.draft.zoom = Math.min(max, Math.max(min, Number((frame.draft.zoom + delta).toFixed(2))));
            updateFraming();
        }, { passive: false });
    }

    function clamp(value) { return Math.min(1, Math.max(0, value)); }

    function openFraming(slot) {
        if (!validateVisibleLengths()) {
            showStatus('Correct the output dimensions before adjusting a photo.', 'warning');
            return;
        }
        const pair = appState.diptychs[appState.activeDiptychIndex];
        const image = Layouts.get(pair, slot);
        if (!image) return;
        if (isMissing(image.path)) { showStatus('This photo is missing. Relink it in the photo library to keep its framing.', 'warning'); return; }
        const slotIndex = Layouts.keys(pair).indexOf(String(slot));
        const frame = {
            pair, slot, source: new Image(), ready: false, rotated: null,
            trigger: document.querySelector(`.btn-frame[data-slot="${CSS.escape(String(slot))}"]`),
            draft: { ...image, rotation: image.rotation || 0, zoom: image.zoom || 1, fit_mode: image.fit_mode || pair.config.fit_mode, crop_focus: [...(image.crop_focus || pair.config.crop_focus || [0.5, 0.5])], auto_rotate: false }
        };
        appState.framing = frame;
        document.getElementById('framing-title').textContent = `Adjust photo ${slotIndex !== -1 ? slotIndex + 1 : slot}`;
        document.getElementById('framing-filename').textContent = image.path;
        document.getElementById('framing-error').classList.add('hidden');
        document.getElementById('framing-help').textContent = 'Loading photo…';
        framingDialog.showModal();
        updateFraming();
        frame.source.onload = () => {
            if (appState.framing !== frame) return;
            frame.ready = true;
            updateFraming();
        };
        frame.source.onerror = () => {
            if (appState.framing !== frame) return;
            document.getElementById('framing-error').textContent = 'Photo could not be loaded. Cancel and upload it again.';
            document.getElementById('framing-error').classList.remove('hidden');
            document.getElementById('framing-help').textContent = 'The photo is unavailable.';
        };
        frame.source.src = `/framing_source/${encodeURIComponent(image.path)}`;
    }

    function updateFraming() {
        const frame = appState.framing;
        if (!frame) return;
        const { draft, pair } = frame;
        const canvas = document.getElementById('framing-canvas');
        const config = pair.config;
        const [w, h] = Measurements.outputSize(config).map(value => Math.floor(value * config.dpi));
        const border = Math.round(Measurements.spacing(config, 'outer_border') * config.dpi);
        const gap = pair.image1 && pair.image2 ? Math.round(Measurements.spacing(config, 'gap') * config.dpi) : 0;
        const cellW = w >= h ? Math.floor((w - 2 * border - gap) / 2) : w - 2 * border;
        const cellH = w >= h ? h - 2 * border : Math.floor((h - 2 * border - gap) / 2);
        const templateCell = pair.template?.cells.find(cell => cell.id === frame.slot);
        const ratio = templateCell ? templateCell.width / templateCell.height : cellW / cellH;
        canvas.width = Math.round(Math.min(650, 480 * ratio));
        canvas.height = Math.round(canvas.width / ratio);
        document.getElementById('framing-stage').style.aspectRatio = String(ratio);
        const context = canvas.getContext('2d');
        context.fillStyle = config.border_color;
        context.fillRect(0, 0, canvas.width, canvas.height);
        document.getElementById('framing-mode').value = draft.fit_mode;
        const zoom = document.getElementById('framing-zoom');
        zoom.min = draft.fit_mode === 'fit' ? '0.1' : '1';
        zoom.max = draft.fit_mode === 'fit' ? '1' : '4';
        draft.zoom = Math.min(Number(zoom.max), Math.max(Number(zoom.min), draft.zoom));
        zoom.value = draft.zoom;
        document.getElementById('framing-zoom-value').textContent = `${Math.round(draft.zoom * 100)}%`;
        document.getElementById('framing-size-help').textContent = draft.fit_mode === 'fill' ? '100% fills the frame. Zoom in to crop closer.' : '100% fits the whole photo. Reduce size to add space around it.';
        ['x', 'y'].forEach((axis, index) => {
            document.getElementById(`framing-${axis}`).value = draft.crop_focus[index];
            document.getElementById(`framing-${axis}-value`).textContent = `${Math.round(draft.crop_focus[index] * 100)}%`;
        });
        document.getElementById('framing-apply').disabled = !frame.ready;
        zoom.disabled = !frame.ready;
        if (!frame.ready) {
            document.getElementById('framing-x').disabled = true;
            document.getElementById('framing-y').disabled = true;
            return;
        }
        document.getElementById('framing-help').textContent = 'Drag to reposition · Scroll to zoom · Arrow keys nudge precisely';
        if (!frame.rotated) {
            const rotated = document.createElement('canvas');
            const swap = draft.rotation % 180 !== 0;
            rotated.width = swap ? frame.source.naturalHeight : frame.source.naturalWidth;
            rotated.height = swap ? frame.source.naturalWidth : frame.source.naturalHeight;
            const sourceContext = rotated.getContext('2d');
            sourceContext.translate(rotated.width / 2, rotated.height / 2);
            sourceContext.rotate(draft.rotation * Math.PI / 180);
            sourceContext.drawImage(frame.source, -frame.source.naturalWidth / 2, -frame.source.naturalHeight / 2);
            frame.rotated = rotated;
        }
        const source = frame.rotated;
        const scale = (draft.fit_mode === 'fill' ? Math.max : Math.min)(canvas.width / source.width, canvas.height / source.height) * draft.zoom;
        const width = source.width * scale, height = source.height * scale;
        frame.geometry = { width, height };
        context.drawImage(source, (canvas.width - width) * draft.crop_focus[0], (canvas.height - height) * draft.crop_focus[1], width, height);
        const xEnabled = Math.abs(canvas.width - width) > 0.5, yEnabled = Math.abs(canvas.height - height) > 0.5;
        document.getElementById('framing-x').disabled = !xEnabled;
        document.getElementById('framing-y').disabled = !yEnabled;
        canvas.classList.toggle('can-pan', xEnabled || yEnabled);
        // Dual-stroke rule-of-thirds guides stay legible on both light and dark regions.
        // Guides never appear in the exported image.
        for (const [strokeStyle, lineWidth] of [['rgba(0, 0, 0, 0.28)', 2], ['rgba(255, 255, 255, 0.65)', 1]]) {
            context.strokeStyle = strokeStyle;
            context.lineWidth = lineWidth;
            for (const fraction of [1 / 3, 2 / 3]) {
                context.beginPath(); context.moveTo(canvas.width * fraction, 0); context.lineTo(canvas.width * fraction, canvas.height); context.stroke();
                context.beginPath(); context.moveTo(0, canvas.height * fraction); context.lineTo(canvas.width, canvas.height * fraction); context.stroke();
            }
        }
    }

    // --- DRAG & DROP ---
    function initializeDragAndDrop() {
        let isDragging = false;
        const zones = () => canvasGrid.querySelectorAll('.drop-zone');
        document.addEventListener('dragstart', (e) => {
            const thumbnail = e.target.closest('.img-thumbnail');
            if (!thumbnail) return;
            isDragging = true;
            e.dataTransfer.setData('text/plain', thumbnail.dataset.path);
            e.dataTransfer.effectAllowed = 'move';
            zones().forEach(z => z.classList.add('drag-active'));
        });
        document.addEventListener('dragend', () => {
            isDragging = false;
            zones().forEach(zone => zone.classList.remove('drag-over', 'drag-active'));
        });
        canvasGrid.addEventListener('dragenter', (e) => {
            const zone = e.target.closest('.drop-zone');
            if (isDragging && zone) {
                e.preventDefault();
                zone.classList.add('drag-over');
            }
        });
        canvasGrid.addEventListener('dragover', (e) => {
            const zone = e.target.closest('.drop-zone');
            if (isDragging && zone) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                zone.classList.add('drag-over');
            }
        });
        canvasGrid.addEventListener('dragleave', (e) => {
            const zone = e.target.closest('.drop-zone');
            if (zone && (!e.relatedTarget || !zone.contains(e.relatedTarget))) {
                zone.classList.remove('drag-over');
            }
        });
        canvasGrid.addEventListener('drop', (e) => {
            if (!isDragging) return;
            const zone = e.target.closest('.drop-zone');
            if (!zone) return;
            e.preventDefault();
            zones().forEach(item => item.classList.remove('drag-over', 'drag-active'));
            const path = e.dataTransfer.getData('text/plain');
            placeImage(path, zone.dataset.slot);
        });
    }

    // --- FINAL GENERATION ---
    async function generateDiptychs(selectedOnly) {
        if (appState.isGenerating) return;
        const missingPair = appState.diptychs.findIndex(pair => (!selectedOnly || pair.selected !== false) && pairPhotos(pair).some(image => isMissing(image?.path)));
        if (missingPair !== -1) {
            switchActiveDiptych(missingPair); appState.libraryFilter = 'placed'; appState.libraryQuery = ''; document.getElementById('library-search').value = ''; renderImagePool();
            showStatus(`Pair ${missingPair+1} has a missing photo. Relink it in the library before downloading.`, 'warning'); return;
        }
        if (!validateVisibleLengths()) {
            showStatus('Correct the output dimensions, spacing or border before downloading.', 'warning');
            customWidthInput.focus();
            return;
        }
        const pairsToGenerate = appState.diptychs.filter(d => (!selectedOnly || d.selected !== false) && pairPhotos(d).some(Boolean));
        if (pairsToGenerate.length === 0) {
            showStatus("Add at least one image before downloading.", 'warning');
            return;
        }
        appState.isGenerating = true;
        showLoading('Preparing generation...', 0);
        const payload = {
            pairs: pairsToGenerate.map(d => {
                // Copy image objects and attach crop_focus to each
                const framed = serializeDiptych(d);
                if (d.template) return { composition: framed };
                const img1 = framed.image1;
                const img2 = framed.image2;
                return { pair: [img1, img2], config: d.config };
            }),
            order: appState.diptychs.map(d => ({
                image1: d.image1 ? d.image1.path : null,
                image2: d.image2 ? d.image2.path : null,
            })),
            zip: zipToggle.checked
        };
        try {
            const startResponse = await fetch('/generate_diptychs', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!startResponse.ok) throw new Error('Failed to start generation on server.');
            const startResult = await startResponse.json();
            const jobId = startResult.job_id;
            const progressInterval = setInterval(async () => {
                try {
                    const progressResponse = await fetch(`/get_generation_progress?job_id=${encodeURIComponent(jobId)}`);
                    if (!progressResponse.ok) throw new Error('Failed to check generation progress.');
                    const progress = await progressResponse.json();
                    // Check for server-side errors
                    if (progress.error) {
                        clearInterval(progressInterval);
                        hideLoading();
                        showStatus(`Generation failed: ${progress.error}`, 'error');
                        appState.isGenerating = false;
                        return;
                    }
                    const percent = progress.total > 0 ? (progress.processed / progress.total) * 100 : 0;
                    const current = Math.min(progress.processed + 1, progress.total);
                    updateLoadingProgress(percent, `Generating diptych ${current} of ${progress.total}...`);
                    if (progress.processed >= progress.total) {
                        clearInterval(progressInterval);
                        updateLoadingProgress(100, 'Finalizing download...');
                        const finalResponse = await fetch(`/finalize_download?job_id=${encodeURIComponent(jobId)}`);
                        const finalResult = await finalResponse.json();
                        hideLoading();
                        if (finalResult.error) {
                            showStatus(`Download failed: ${finalResult.error}`, 'error');
                        } else if (finalResult.download_id) {
                            window.location.href = `/download_file?id=${encodeURIComponent(finalResult.download_id)}`;
                        } else if (finalResult.download_path) {
                            window.location.href = `/download_file?path=${encodeURIComponent(finalResult.download_path)}`;
                        } else if (finalResult.download_ids) {
                            finalResult.download_ids.forEach((id, index) => {
                                setTimeout(() => {
                                    const a = document.createElement('a');
                                    a.href = `/download_file?id=${encodeURIComponent(id)}`;
                                    document.body.appendChild(a);
                                    a.click();
                                    document.body.removeChild(a);
                                }, 300 * index);
                            });
                        } else if (finalResult.download_paths) {
                            finalResult.download_paths.forEach((path, index) => {
                                setTimeout(() => {
                                    const a = document.createElement('a');
                                    a.href = `/download_file?path=${encodeURIComponent(path)}`;
                                    a.download = path.split(/[\\/]/).pop();
                                    document.body.appendChild(a);
                                    a.click();
                                    document.body.removeChild(a);
                                }, 300 * index);
                            });
                        }
                        appState.isGenerating = false;
                    }
                } catch (pollError) {
                    clearInterval(progressInterval);
                    hideLoading();
                    showStatus(`Export interrupted: ${pollError.message}`, 'error');
                    appState.isGenerating = false;
                }
            }, 1000);
        } catch (error) {
            hideLoading();
            showStatus(`An error occurred: ${error.message}`, 'error');
            appState.isGenerating = false;
        }
    }

    // --- UI HELPERS ---
    function showLoading(text, percent = 0) {
        progressText.textContent = text;
        progressBar.style.width = `${percent}%`;
        // Update ARIA attribute on progress bar so screen readers can
        // announce the current progress value.  Round to the nearest
        // integer for clarity.
        progressBar.setAttribute('aria-valuenow', Math.round(percent));
        if (loadingOverlay.classList.contains('hidden')) loadingFocus = document.activeElement;
        appContainer.inert = true; welcomeScreen.inert = true;
        loadingOverlay.classList.remove('hidden');
        loadingOverlay.focus();
    }
    function updateLoadingProgress(percent, text) {
        progressText.textContent = text;
        progressBar.style.width = `${percent}%`;
        progressBar.setAttribute('aria-valuenow', Math.round(percent));
    }
    function hideLoading() {
        loadingOverlay.classList.add('hidden');
        appContainer.inert = false; welcomeScreen.inert = false;
        if (loadingFocus?.isConnected && loadingFocus !== document.body && !loadingFocus.closest('[hidden], .hidden')) loadingFocus.focus();
        else if (loadingFocus) {
            if (appContainer.classList.contains('hidden')) selectImagesBtn.focus();
            else diptychTray.querySelector('.diptych-tray-preview.active')?.focus();
        }
        loadingFocus = null;
    }

    function showStatus(message, type = 'info') {
        if (!statusBanner || !statusMessage) return;
        statusMessage.textContent = message;
        statusBanner.classList.remove('hidden', 'status-error', 'status-warning', 'status-info');
        statusBanner.classList.add(`status-${type}`);
    }

    function hideStatus() {
        if (statusBanner) statusBanner.classList.add('hidden');
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', () => DiptychApp.init());
