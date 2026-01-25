// review_app/static/js/app.js

const DiptychApp = (() => {
    // --- STATE MANAGEMENT ---
    let appState = {
        images: [],
        diptychs: [],
        activeDiptychIndex: 0,
        previewDebounceTimer: null,
        isGenerating: false,
        // Holds the Sortable instance for used images; allows us to destroy
        // the instance before creating a new one when the pool is re-rendered.
        usedSortable: null,
        // Sortable instance for the diptych tray so pairs can be reordered
        traySortable: null,
        // Track current preview blob URL for cleanup
        currentPreviewUrl: null,
        // Debounce timer for tray preview updates
        trayPreviewDebounceTimer: null,
    };
    const PREVIEW_DEBOUNCE_DELAY = 300;

    function pxToMm(px, dpi) {
        return Math.round((px / dpi) * 25.4);
    }

    function mmToPx(mm, dpi) {
        return Math.round((mm * dpi) / 25.4);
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
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const outputSizeSelect = document.getElementById('output-size');
    const orientationBtn = document.getElementById('orientation-btn');
    const customDimContainer = document.getElementById('custom-dim-container');
    const customWidthInput = document.getElementById('custom-width');
    const customHeightInput = document.getElementById('custom-height');
    const outputDpiSelect = document.getElementById('output-dpi');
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
    // Crop focus selectors (horizontal and vertical) allow the user to
    // choose which part of the image is preserved when cropping.  Values
    // correspond to 0 (start), 0.5 (center) and 1 (end).
    const cropFocusHSelect = document.getElementById('crop-focus-h');
    const cropFocusVSelect = document.getElementById('crop-focus-v');
    const applyToAllBtn = document.getElementById('apply-to-all-btn');
    const focalPointOverlay = document.getElementById('focal-point-overlay');
    const focalPointIndicator1 = document.getElementById('focal-point-indicator-1');
    const focalPointIndicator2 = document.getElementById('focal-point-indicator-2');
    const hamburgerIcon = `<svg fill="none" height="20" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24" width="20"><line x1="3" x2="21" y1="12" y2="12"></line><line x1="3" x2="21" y1="6" y2="6"></line><line x1="3" x2="21" y1="18" y2="18"></line></svg>`;
    const closeIcon = `<svg fill="none" height="20" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24" width="20"><line x1="18" x2="6" y1="6" y2="18"></line><line x1="6" x2="18" y1="6" y2="18"></line></svg>`;

    // --- INITIALIZATION ---
    function init() {
        addEventListeners();
        addNewDiptych();
        loadSavedSettings();
        initializeDragAndDrop();
        initFocalPointDrag();
        updateMobileMenuIcon();
    }

    // --- EVENT LISTENERS ---
    function addEventListeners() {
        [selectImagesBtn, uploadMoreBtn, uploadLabel].forEach(el => el.addEventListener('click', () => fileUploader.click()));
        fileUploader.addEventListener('change', handleFileUpload);
        downloadBtn.addEventListener('click', () => generateDiptychs(false));
        if (downloadSelectedBtn) downloadSelectedBtn.addEventListener('click', () => generateDiptychs(true));
        autoPairBtn.addEventListener('click', autoPairImages);
        mobileMenuBtn.addEventListener('click', toggleMobilePanels);
        outputSizeSelect.addEventListener('change', handleOutputSizeChange);
        orientationBtn.addEventListener('click', toggleOrientation);
        [customWidthInput, customHeightInput].forEach(el => el.addEventListener('input', handleConfigChange));
        outputDpiSelect.addEventListener('change', handleConfigChange);
        borderSizeSlider.addEventListener('input', handleConfigChange);
        outerBorderSizeSlider.addEventListener('input', handleConfigChange);
        borderColorInput.addEventListener('input', handleConfigChange);
        // Per-image fit mode controls
        document.getElementById('image-1-fit-mode')?.addEventListener('change', () => handleImageFitModeChange(1));
        document.getElementById('image-2-fit-mode')?.addEventListener('change', () => handleImageFitModeChange(2));
        document.getElementById('image-1-scale')?.addEventListener('input', () => handleImageScaleChange(1));
        document.getElementById('image-2-scale')?.addEventListener('input', () => handleImageScaleChange(2));
        if (cropFocusHSelect) cropFocusHSelect.addEventListener('change', handleConfigChange);
        if (cropFocusVSelect) cropFocusVSelect.addEventListener('change', handleConfigChange);
        if (applyToAllBtn) applyToAllBtn.addEventListener('click', applyConfigToAll);
        document.addEventListener('click', (e) => {
            if (e.target.closest('.btn-rotate')) handleRotate(e);
            if (e.target.closest('.btn-remove')) handleRemove(e);
        });
        diptychTray.addEventListener('click', handleTrayClick);
        document.getElementById('scroll-left-btn').addEventListener('click', () => scrollTray(-200));
        document.getElementById('scroll-right-btn').addEventListener('click', () => scrollTray(200));
        if (tabImagesBtn && tabSettingsBtn) {
            tabImagesBtn.addEventListener('click', () => toggleMobileTab('images'));
            tabSettingsBtn.addEventListener('click', () => toggleMobileTab('settings'));
        }
    }

    // --- UI & STATE ---
    function showAppContainer() {
        if (!welcomeScreen.classList.contains('hidden')) {
            welcomeScreen.classList.add('hidden');
            appContainer.classList.remove('hidden');
            if (window.innerWidth >= 768) {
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
    }

    function updateMobileMenuIcon() {
        mobileMenuBtn.innerHTML = (leftPanel.classList.contains('hidden') && rightPanel.classList.contains('hidden')) ? hamburgerIcon : closeIcon;
    }

    function toggleMobilePanels() {
        const leftPanel = document.getElementById('left-panel');
        const rightPanel = document.getElementById('right-panel');
        const isHidden = leftPanel.classList.contains('hidden');
        if (isHidden) {
            leftPanel.classList.remove('hidden');
            rightPanel.classList.remove('hidden');
        } else {
            leftPanel.classList.add('hidden');
            rightPanel.classList.add('hidden');
        }
        updateMobileMenuIcon();
    }

    function toggleMobileTab(which) {
        if (which === 'images') {
            const currentlyVisible = !leftPanel.classList.contains('hidden');
            leftPanel.classList.toggle('hidden', currentlyVisible);
            rightPanel.classList.add('hidden');
            tabImagesBtn.classList.toggle('mobile-tab-active', !currentlyVisible);
            tabSettingsBtn.classList.remove('mobile-tab-active');
        } else if (which === 'settings') {
            const currentlyVisible = !rightPanel.classList.contains('hidden');
            rightPanel.classList.toggle('hidden', currentlyVisible);
            leftPanel.classList.add('hidden');
            tabSettingsBtn.classList.toggle('mobile-tab-active', !currentlyVisible);
            tabImagesBtn.classList.remove('mobile-tab-active');
        }
        updateMobileMenuIcon();
    }

    async function handleFileUpload(event) {
        const files = event.target.files;
        if (!files.length) return;
        showLoading('Uploading images...');
        const formData = new FormData();
        Array.from(files).forEach(file => formData.append('files[]', file));
        try {
            const response = await fetch('/upload_images', { method: 'POST', body: formData });
            if (!response.ok) throw new Error('Upload failed');
            const result = await response.json();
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
                alert(`Some files were not uploaded (unsupported type):\n${invalidNames.join(', ')}`);
            }
            const newImages = uploadedNames.map(name => ({ path: name }));
            newImages.forEach(newImg => {
                if (!appState.images.some(existing => existing.path === newImg.path)) {
                    appState.images.push(newImg);
                }
            });
            renderImagePool();
            showAppContainer();
        } catch (error) {
            console.error('Upload failed:', error);
            alert(`Upload failed: ${error.message}`);
        } finally {
            hideLoading();
            event.target.value = null;
        }
    }

    function addNewDiptych(andSwitch = true) {
        let baseConfig = { fit_mode: 'fit', gap_mm: 2, width: 6, height: 4, orientation: 'landscape', dpi: 300, outer_border_mm: 2, border_color: '#ffffff', crop_focus: [0.5, 0.5] };
        if (appState.diptychs.length > 0) {
            baseConfig = { ...appState.diptychs[appState.activeDiptychIndex].config };
        }
        const newDiptych = {
            image1: null,
            image2: null,
            config: { ...baseConfig },
            selected: true
        };
        appState.diptychs.push(newDiptych);
        if (andSwitch) appState.activeDiptychIndex = appState.diptychs.length - 1;
        renderDiptychTray();
        if (andSwitch) renderActiveDiptychUI();
        persistDiptychOrder();
    }

    function switchActiveDiptych(index) {
        if (index >= 0 && index < appState.diptychs.length) {
            appState.activeDiptychIndex = index;
            renderDiptychTray();
            renderActiveDiptychUI();
        }
    }

    function deleteDiptych(index) {
        if (appState.diptychs.length <= 1) return;
        if (index >= 0 && index < appState.diptychs.length) {
            appState.diptychs.splice(index, 1);
            if (appState.activeDiptychIndex >= appState.diptychs.length) {
                appState.activeDiptychIndex = appState.diptychs.length - 1;
            }
            renderDiptychTray();
            renderImagePool();
            renderActiveDiptychUI();
            persistDiptychOrder();
        }
    }

    async function autoPairImages() {
        if (appState.images.length === 0) return;
        showLoading('Pairing images...');
        try {
            const baseConfig = appState.diptychs.length > 0
                ? { ...appState.diptychs[appState.activeDiptychIndex].config }
                : { fit_mode: 'fit', gap_mm: 2, width: 6, height: 4, orientation: 'landscape', dpi: 300, outer_border_mm: 2, border_color: '#ffffff', crop_focus: [0.5, 0.5] };
            // Determine grouping method from the selector.  Defaults to chronological.
            const method = groupingMethodSelect ? groupingMethodSelect.value : 'chronological';
            const response = await fetch('/auto_group', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method }) });
            if (!response.ok) throw new Error('Auto grouping failed');
            const data = await response.json();
            const defaultFitMode = baseConfig.fit_mode || 'fit';
            appState.diptychs = data.pairs.map(p => ({
                image1: p[0] ? {
                    path: p[0],
                    rotation: 0,
                    fit_mode: defaultFitMode,
                    scale_factor: 1.0,
                    crop_focus: [0.5, 0.5]
                } : null,
                image2: p[1] ? {
                    path: p[1],
                    rotation: 0,
                    fit_mode: defaultFitMode,
                    scale_factor: 1.0,
                    crop_focus: [0.5, 0.5]
                } : null,
                config: { ...baseConfig },
                selected: true
            }));
            if (appState.diptychs.length === 0) addNewDiptych();
            appState.activeDiptychIndex = 0;
            renderDiptychTray();
            renderImagePool();
            renderActiveDiptychUI();
            persistDiptychOrder();
        } catch (err) {
            alert('Auto pairing failed: ' + err.message);
        } finally {
            hideLoading();
        }
    }


    function handleOutputSizeChange() {
        const selected = outputSizeSelect.value;
        const isCustom = selected === 'custom';
        if (customDimContainer) {
            if (isCustom) {
                customDimContainer.classList.remove('hidden');
            } else {
                customDimContainer.classList.add('hidden');
            }
        }
        if (isCustom) {
            const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
            if (activeDiptych) {
                customWidthInput.value = activeDiptych.config.width;
                customHeightInput.value = activeDiptych.config.height;
            }
            if (customWidthInput) customWidthInput.focus();
        }
        handleConfigChange();
    }

    function saveSettings() {
        try {
            const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
            if (!activeDiptych) return;
            const settings = {
                outputSize: outputSizeSelect.value,
                customWidth: customWidthInput.value,
                customHeight: customHeightInput.value,
                orientation: activeDiptych.config.orientation,
                gap_mm: activeDiptych.config.gap_mm,
                outer_border_mm: activeDiptych.config.outer_border_mm,
                dpi: outputDpiSelect.value,
                zip: zipToggle.checked
            };
            localStorage.setItem('diptychSettings', JSON.stringify(settings));
        } catch (err) {
            console.warn('Failed to save settings', err);
        }
    }

    function loadSavedSettings() {
        try {
            const raw = localStorage.getItem('diptychSettings');
            if (!raw) return;
            const settings = JSON.parse(raw);
            if (settings.outputSize) outputSizeSelect.value = settings.outputSize;
            if (settings.customWidth) customWidthInput.value = settings.customWidth;
            if (settings.customHeight) customHeightInput.value = settings.customHeight;
            if (settings.dpi) outputDpiSelect.value = settings.dpi;
            if (settings.zip !== undefined) zipToggle.checked = settings.zip;
            // Show custom dimension container if custom size was saved
            if (settings.outputSize === 'custom') {
                customDimContainer.classList.remove('hidden');
            }
            const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
            if (activeDiptych) {
                if (settings.orientation) {
                    activeDiptych.config.orientation = settings.orientation;
                }
                // Load mm values if present, otherwise migrate from old pixel values
                if (settings.gap_mm !== undefined) {
                    activeDiptych.config.gap_mm = settings.gap_mm;
                    borderSizeSlider.value = settings.gap_mm;
                } else if (settings.border !== undefined) {
                    // Migrate old pixel value to mm (assume 300 DPI for old settings)
                    const migratedGapMm = pxToMm(settings.border, 300);
                    activeDiptych.config.gap_mm = migratedGapMm;
                    borderSizeSlider.value = migratedGapMm;
                }
                if (settings.outer_border_mm !== undefined) {
                    activeDiptych.config.outer_border_mm = settings.outer_border_mm;
                    outerBorderSizeSlider.value = settings.outer_border_mm;
                } else if (settings.outerBorder !== undefined) {
                    // Migrate old pixel value to mm (assume 300 DPI for old settings)
                    const migratedBorderMm = pxToMm(settings.outerBorder, 300);
                    activeDiptych.config.outer_border_mm = migratedBorderMm;
                    outerBorderSizeSlider.value = migratedBorderMm;
                }
            }
            handleConfigChange();
        } catch (err) {
            console.warn('Failed to load settings', err);
        }
    }

    function handleConfigChange() {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;
        const config = activeDiptych.config;
        const selectedSize = outputSizeSelect.value;
        if (selectedSize === 'custom') {
            // Clamp custom dimensions to range [1, 60] inches
            let width = parseFloat(customWidthInput.value) || 10;
            let height = parseFloat(customHeightInput.value) || 8;
            config.width = Math.max(1, Math.min(60, width));
            config.height = Math.max(1, Math.min(60, height));
            // Update inputs if values were clamped
            if (config.width !== width) customWidthInput.value = config.width;
            if (config.height !== height) customHeightInput.value = config.height;
        } else {
            [config.width, config.height] = selectedSize.split('x').map(parseFloat);
        }
        config.dpi = parseInt(outputDpiSelect.value, 10);
        config.gap_mm = parseFloat(borderSizeSlider.value);
        borderSizeValue.textContent = `${config.gap_mm} mm`;
        config.outer_border_mm = parseFloat(outerBorderSizeSlider.value);
        outerBorderSizeValue.textContent = `${config.outer_border_mm} mm`;
        config.border_color = borderColorInput.value;
        // Update crop focus from selectors if present
        if (cropFocusHSelect && cropFocusVSelect) {
            const hValue = parseFloat(cropFocusHSelect.value);
            const vValue = parseFloat(cropFocusVSelect.value);
            if (!isNaN(hValue) && !isNaN(vValue)) {
                config.crop_focus = [hValue, vValue];
            }
        }
        // Keep preview background in sync with selected border color
        previewImage.style.backgroundColor = config.border_color;
        mainCanvas.style.backgroundColor = config.border_color;
        // Update UI elements that depend on config changes
        renderActiveDiptychUI();
        requestTrayPreviewRefresh();
        requestPreviewRefresh();
        saveSettings();
    }

    function handleImageFitModeChange(slot) {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;

        const imageKey = `image${slot}`;
        const image = activeDiptych[imageKey];
        if (!image) return;

        const select = document.getElementById(`image-${slot}-fit-mode`);
        const scaleContainer = document.getElementById(`image-${slot}-scale-container`);

        image.fit_mode = select.value;

        // Show scale slider only for custom_size mode
        if (scaleContainer) {
            scaleContainer.classList.toggle('hidden', select.value !== 'custom_size');
        }

        // Update focal point overlay (only visible for fill or custom_size modes)
        showFocalPointOverlay();

        requestTrayPreviewRefresh();
        requestPreviewRefresh();
    }

    function handleImageScaleChange(slot) {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;

        const imageKey = `image${slot}`;
        const image = activeDiptych[imageKey];
        if (!image) return;

        const slider = document.getElementById(`image-${slot}-scale`);
        const valueDisplay = document.getElementById(`image-${slot}-scale-value`);

        image.scale_factor = parseFloat(slider.value);
        if (valueDisplay) {
            valueDisplay.textContent = `${Math.round(image.scale_factor * 100)}%`;
        }

        requestTrayPreviewRefresh();
        requestPreviewRefresh();
    }

    function toggleOrientation() {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;
        activeDiptych.config.orientation = activeDiptych.config.orientation === 'landscape' ? 'portrait' : 'landscape';
        renderActiveDiptychUI();
        requestTrayPreviewRefresh();
        requestPreviewRefresh();
        saveSettings();
    }

    function applyConfigToAll() {
        const activeConfig = { ...appState.diptychs[appState.activeDiptychIndex].config };
        appState.diptychs.forEach((d, i) => {
            if (i !== appState.activeDiptychIndex) {
                d.config = { ...activeConfig };
            }
        });
        renderDiptychTray();
    }

    function handleRotate(e) {
        const slot = e.target.closest('button').dataset.slot;
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        const imageKey = `image${slot}`;
        if (activeDiptych?.[imageKey]) {
            // Ensure rotation property exists and increment by 90 degrees
            const currentRotation = activeDiptych[imageKey].rotation || 0;
            activeDiptych[imageKey].rotation = (currentRotation + 90) % 360;
            console.log(`Rotated image ${slot} to ${activeDiptych[imageKey].rotation}°`);
            // Update focal point overlay positions in case orientation changed
            showFocalPointOverlay();
            requestTrayPreviewRefresh();
            requestPreviewRefresh();
        }
    }

    function handleRemove(e) {
        const slot = e.target.closest('button').dataset.slot;
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        const imageKey = `image${slot}`;
        if (activeDiptych?.[imageKey]) {
            activeDiptych[imageKey] = null;
            renderImagePool();
            renderActiveDiptychUI();
            requestTrayPreviewRefresh();
        }
    }

    // Remove an image path from the active diptych. Used when dragging an image
    // to a new slot so it acts like a move instead of a copy.
    function removeImageFromDiptychs(path, targetSlot = null) {
        const d = appState.diptychs[appState.activeDiptychIndex];
        if (!d) return;
        if (d.image1 && d.image1.path === path && targetSlot !== '1') {
            d.image1 = null;
            requestTrayPreviewRefresh();
        }
        if (d.image2 && d.image2.path === path && targetSlot !== '2') {
            d.image2 = null;
            requestTrayPreviewRefresh();
        }
    }

    function handleTrayClick(e) {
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
        diptychTray.parentElement.scrollBy({ left: amount, behavior: 'smooth' });
    }

    // --- RENDERING ---
    function renderImagePool() {
        imagePool.innerHTML = '';
        usedImagePool.innerHTML = '';
        const usedPaths = appState.diptychs.flatMap(d => [d.image1?.path, d.image2?.path]).filter(Boolean);
        const unusedImages = appState.images.filter(img => !usedPaths.includes(img.path));
        const usedImages = appState.images.filter(img => usedPaths.includes(img.path));
        unpairedCount.textContent = unusedImages.length;
        usedCount.textContent = usedImages.length;
        function createThumb(imgData) {
            const thumbContainer = document.createElement('div');
            thumbContainer.className = 'img-thumbnail thumbnail-loading';
            thumbContainer.dataset.path = imgData.path;
            const imgEl = document.createElement('img');
            // Provide alt text for accessibility.  Use the basename of the
            // uploaded file as a descriptive label so screen readers can
            // identify each image.  This also assists users with visual
            // impairments when navigating the image pool.
            const baseName = imgData.path.split(/[/\\]/).pop();
            imgEl.alt = baseName;
            imgEl.src = `/thumbnail/${encodeURIComponent(imgData.path)}`;
            imgEl.onload = () => { imgEl.classList.add('loaded'); thumbContainer.classList.remove('thumbnail-loading'); };
            let retryCount = 0;
            const maxRetries = 5;
            imgEl.onerror = () => {
                if (retryCount < maxRetries) {
                    const delay = Math.min(1000 * Math.pow(2, retryCount), 16000);
                    retryCount++;
                    setTimeout(() => { imgEl.src = `/thumbnail/${encodeURIComponent(imgData.path)}?t=${Date.now()}` }, delay);
                } else {
                    thumbContainer.classList.remove('thumbnail-loading');
                    thumbContainer.classList.add('thumbnail-error');
                }
            };
            const filenameDiv = document.createElement('div');
            filenameDiv.className = 'filename';
            filenameDiv.textContent = imgData.path;
            thumbContainer.append(imgEl, filenameDiv);
            return thumbContainer;
        }
        unusedImages.forEach(imgData => imagePool.appendChild(createThumb(imgData)));
        usedImages.forEach(imgData => usedImagePool.appendChild(createThumb(imgData)));
        // Enable drag-and-drop reordering on the used image pool.  Destroy any previous
        // Sortable instance to avoid duplicates.
        if (appState.usedSortable) {
            try { appState.usedSortable.destroy(); } catch (err) {}
            appState.usedSortable = null;
        }
        if (typeof Sortable !== 'undefined' && usedImages.length > 1) {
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
                    // Re-render image pools to reflect new order
                    renderImagePool();
                }
            });
        }
    }

    function renderActiveDiptychUI() {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;
        const { config } = activeDiptych;
        updateCanvasAspectRatio(config);
        // Update grid layout for portrait vs landscape orientation
        const canvasGrid = document.getElementById('canvas-grid');
        if (config.orientation === 'portrait') {
            canvasGrid.classList.remove('grid-cols-2');
            canvasGrid.classList.add('grid-rows-2');
        } else {
            canvasGrid.classList.remove('grid-rows-2');
            canvasGrid.classList.add('grid-cols-2');
        }
        // Only update dropdown if user hasn't explicitly selected 'custom'
        // (avoid overriding user's selection when they've chosen custom size)
        if (outputSizeSelect.value !== 'custom') {
            const sizeValue = `${config.width}x${config.height}`;
            const matchingOption = outputSizeSelect.querySelector(`option[value="${sizeValue}"]`);
            if (matchingOption) {
                outputSizeSelect.value = sizeValue;
            }
        }
        // Sync container visibility with dropdown state
        if (customDimContainer) {
            customDimContainer.classList.toggle('hidden', outputSizeSelect.value !== 'custom');
        }
        customWidthInput.value = config.width;
        customHeightInput.value = config.height;
        outputDpiSelect.value = config.dpi;
        borderSizeSlider.value = config.gap_mm;
        borderSizeValue.textContent = `${config.gap_mm} mm`;
        outerBorderSizeSlider.value = config.outer_border_mm;
        outerBorderSizeValue.textContent = `${config.outer_border_mm} mm`;
        borderColorInput.value = config.border_color;
        // Sync crop focus selectors with the configuration
        if (cropFocusHSelect && cropFocusVSelect && Array.isArray(config.crop_focus)) {
            cropFocusHSelect.value = String(config.crop_focus[0]);
            cropFocusVSelect.value = String(config.crop_focus[1]);
        }
        // Hide dropdown crop focus controls since we now have interactive positioning
        const cropFocusContainer = document.getElementById('crop-focus-container');
        if (cropFocusContainer) {
            cropFocusContainer.classList.add('hidden');
        }
        // Sync preview background with current border color
        previewImage.style.backgroundColor = config.border_color;
        mainCanvas.style.backgroundColor = config.border_color;
        orientationBtn.innerHTML = config.orientation === 'landscape'
            ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2" ry="2"></rect></svg>`
            : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="2" ry="2"></rect></svg>`;
        orientationBtn.setAttribute('aria-label', `Toggle to ${config.orientation === 'landscape' ? 'portrait' : 'landscape'}`);
        const isSquare = config.width === config.height;
        orientationBtn.disabled = isSquare;
        orientationBtn.classList.toggle('opacity-50', isSquare);
        orientationBtn.classList.toggle('cursor-not-allowed', isSquare);
        document.getElementById('image-1-controls').classList.toggle('hidden', !activeDiptych.image1);
        document.getElementById('image-2-controls').classList.toggle('hidden', !activeDiptych.image2);

        // Sync per-image fit mode controls
        [1, 2].forEach(slot => {
            const imageKey = `image${slot}`;
            const image = activeDiptych[imageKey];
            const select = document.getElementById(`image-${slot}-fit-mode`);
            const scaleSlider = document.getElementById(`image-${slot}-scale`);
            const scaleValue = document.getElementById(`image-${slot}-scale-value`);
            const scaleContainer = document.getElementById(`image-${slot}-scale-container`);

            if (image && select) {
                // Set fit mode dropdown
                select.value = image.fit_mode || 'fit';

                // Set scale slider value and display
                if (scaleSlider && scaleValue) {
                    const factor = image.scale_factor || 1.0;
                    scaleSlider.value = factor;
                    scaleValue.textContent = `${Math.round(factor * 100)}%`;
                }

                // Show/hide scale container based on mode
                if (scaleContainer) {
                    scaleContainer.classList.toggle('hidden', image.fit_mode !== 'custom_size');
                }
            }
        });

        showFocalPointOverlay();
        requestPreviewRefresh();
    }

    function renderDiptychTray() {
        diptychTray.innerHTML = '';
        appState.diptychs.forEach((diptych, index) => {
            const item = document.createElement('div');
            item.className = 'diptych-tray-item';
            item.dataset.index = index;
            const preview = document.createElement('div');
            preview.className = 'diptych-tray-preview';
            if (index === appState.activeDiptychIndex) preview.classList.add('active');
            const number = document.createElement('span');
            number.className = 'diptych-tray-number';
            number.textContent = index + 1;
            const delBtn = document.createElement('div');
            delBtn.className = 'delete-diptych-btn';
            delBtn.innerHTML = `<svg fill="currentColor" height="12" viewBox="0 0 256 256" width="12"><path d="M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.51a12,12,0,0,1,17,17L145,128Z"></path></svg>`;
            // Selection checkbox for download
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'diptych-select-checkbox';
            checkbox.checked = diptych.selected !== false;
            checkbox.addEventListener('change', (e) => {
                e.stopPropagation();
                diptych.selected = checkbox.checked;
                updateDownloadButtons();
            });
            item.append(preview, number, delBtn, checkbox);
            diptychTray.appendChild(item);
            updateTrayPreview(preview, diptych);
        });
        updateDownloadButtons();
        const addButton = document.createElement('div');
        addButton.className = 'add-diptych-btn';
        addButton.innerHTML = `<svg fill="currentColor" height="24" viewBox="0 0 256 256" width="24"><path d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"></path></svg>`;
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
                filter: '.add-diptych-btn',
                onEnd: () => {
                    const order = Array.from(diptychTray.querySelectorAll('.diptych-tray-item'))
                        .map(el => parseInt(el.dataset.index, 10));
                    const newDiptychs = order.map(i => appState.diptychs[i]);
                    const newActive = order.indexOf(appState.activeDiptychIndex);
                    appState.diptychs = newDiptychs;
                    if (newActive !== -1) appState.activeDiptychIndex = newActive;
                    renderDiptychTray();
                    persistDiptychOrder();
                }
            });
        }
    }

    function updateDownloadButtons() {
        const completePairs = appState.diptychs.filter(d => d.image1 && d.image2);
        const selectedPairs = completePairs.filter(d => d.selected !== false);
        if (downloadSelectedBtn) {
            downloadSelectedBtn.textContent = `Download Selected (${selectedPairs.length})`;
            downloadSelectedBtn.disabled = selectedPairs.length === 0;
        }
    }

    function updateActiveTrayPreview() {
        const item = diptychTray.querySelectorAll('.diptych-tray-item')[appState.activeDiptychIndex];
        if (item) {
            const preview = item.querySelector('.diptych-tray-preview');
            if (preview) updateTrayPreview(preview, appState.diptychs[appState.activeDiptychIndex]);
        }
    }

    async function persistDiptychOrder() {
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

    function requestTrayPreviewRefresh() {
        clearTimeout(appState.trayPreviewDebounceTimer);
        appState.trayPreviewDebounceTimer = setTimeout(updateActiveTrayPreview, PREVIEW_DEBOUNCE_DELAY);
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
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych || (!activeDiptych.image1 && !activeDiptych.image2)) {
            previewImage.classList.add('hidden');
            mainCanvas.classList.remove('preview-loading');
            hideLowResPreview();
            return;
        }
        // Ensure preview background matches outer border color
        previewImage.style.backgroundColor = activeDiptych.config.border_color;
        mainCanvas.style.backgroundColor = activeDiptych.config.border_color;
        showLowResPreview(activeDiptych);
        try {
            mainCanvas.classList.add('preview-loading');
            // Create a deep copy of the diptych and use per-image crop_focus (fallback to config)
            const diptychPayload = JSON.parse(JSON.stringify(activeDiptych));
            if (diptychPayload.image1) {
                diptychPayload.image1.crop_focus = activeDiptych.image1.crop_focus || activeDiptych.config.crop_focus;
            }
            if (diptychPayload.image2) {
                diptychPayload.image2.crop_focus = activeDiptych.image2.crop_focus || activeDiptych.config.crop_focus;
            }
            // Convert mm to pixels using the SAME DPI the backend will use for preview (capped at 150)
            const previewDpi = Math.min(diptychPayload.config.dpi, 150);
            diptychPayload.config.gap = mmToPx(diptychPayload.config.gap_mm, previewDpi);
            diptychPayload.config.outer_border = mmToPx(diptychPayload.config.outer_border_mm, previewDpi);
            const response = await fetch('/get_wysiwyg_preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ diptych: diptychPayload })
            });
            if (!response.ok) {
                throw new Error(`Preview failed: ${response.statusText}`);
            }
            const blob = await response.blob();
            // Revoke previous preview URL to prevent memory leak
            if (appState.currentPreviewUrl) {
                URL.revokeObjectURL(appState.currentPreviewUrl);
            }
            const imageUrl = URL.createObjectURL(blob);
            appState.currentPreviewUrl = imageUrl;
            previewImage.onload = () => {
                previewImage.classList.remove('hidden');
                mainCanvas.classList.remove('preview-loading');
                hideLowResPreview();
                // Only revoke if this is still the current preview
                if (appState.currentPreviewUrl === imageUrl) {
                    URL.revokeObjectURL(imageUrl);
                    appState.currentPreviewUrl = null;
                }
            };
            previewImage.src = imageUrl;
        } catch (error) {
            console.error('Preview generation failed:', error);
            previewImage.classList.add('hidden');
            mainCanvas.classList.remove('preview-loading');
            hideLowResPreview();
        }
    }

    async function updateTrayPreview(element, diptych) {
        if (!element || !diptych || (!diptych.image1 && !diptych.image2)) {
            if(element) element.style.backgroundImage = 'none';
            return;
        }
        element.classList.toggle('portrait', diptych.config.orientation === 'portrait');
        element.classList.toggle('landscape', diptych.config.orientation !== 'portrait');
        try {
            // Use per-image crop_focus (fallback to config)
            const diptychPayload = JSON.parse(JSON.stringify(diptych));
            if (diptychPayload.image1) {
                diptychPayload.image1.crop_focus = diptych.image1.crop_focus || diptych.config.crop_focus;
            }
            if (diptychPayload.image2) {
                diptychPayload.image2.crop_focus = diptych.image2.crop_focus || diptych.config.crop_focus;
            }
            // Convert mm to pixels using the SAME DPI the backend will use for preview (capped at 150)
            const trayDpi = Math.min(diptychPayload.config.dpi, 150);
            diptychPayload.config.gap = mmToPx(diptychPayload.config.gap_mm, trayDpi);
            diptychPayload.config.outer_border = mmToPx(diptychPayload.config.outer_border_mm, trayDpi);
            const response = await fetch('/get_wysiwyg_preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ diptych: diptychPayload })
            });
            if (response.ok) {
                const imageBlob = await response.blob();
                element.style.backgroundImage = `url(${URL.createObjectURL(imageBlob)})`;
            } else {
                element.style.backgroundImage = 'none';
            }
        } catch (error) {
            console.error("Tray preview failed:", error);
            element.style.backgroundImage = 'none';
        }
    }

    // --- DRAG & DROP ---
    function initializeDragAndDrop() {
        const dropZones = document.querySelectorAll('.drop-zone');
        // Track if we're currently dragging
        let isDragging = false;
        // Handle drag events for thumbnails
        document.addEventListener('dragstart', (e) => {
            const thumbnail = e.target.closest('.img-thumbnail');
            if (thumbnail) {
                isDragging = true;
                e.dataTransfer.setData('text/plain', thumbnail.dataset.path);
                e.dataTransfer.effectAllowed = 'move';
                dropZones.forEach(z => z.classList.add('drag-active'));
            }
        });
        document.addEventListener('dragend', () => {
            isDragging = false;
            dropZones.forEach(zone => {
                zone.classList.remove('drag-over');
                zone.classList.remove('drag-active');
            });
        });
        // Handle drop zone events
        dropZones.forEach(zone => {
            zone.addEventListener('dragenter', (e) => {
                if (isDragging) {
                    e.preventDefault();
                    zone.classList.add('drag-over');
                }
            });
            zone.addEventListener('dragover', (e) => {
                if (isDragging) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                }
            });
            zone.addEventListener('dragleave', (e) => {
                if (!e.relatedTarget || !zone.contains(e.relatedTarget)) {
                    zone.classList.remove('drag-over');
                }
            });
            zone.addEventListener('drop', (e) => {
                e.preventDefault();
                zone.classList.remove('drag-over');
                zone.classList.remove('drag-active');
                const path = e.dataTransfer.getData('text/plain');
                const slot = zone.dataset.slot;
                const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
                if (activeDiptych) {
                    // Move the image from any existing pair to the new slot
                    // Pass targetSlot to allow same image on both sides
                    removeImageFromDiptychs(path, slot);
                    const imageKey = `image${slot}`;
                    const defaultFitMode = activeDiptych.config.fit_mode || 'fit';
                    activeDiptych[imageKey] = {
                        path,
                        rotation: 0,
                        fit_mode: defaultFitMode,
                        scale_factor: 1.0,
                        crop_focus: [0.5, 0.5]
                    };
                    renderImagePool();
                    renderDiptychTray();
                    renderActiveDiptychUI();
                    requestTrayPreviewRefresh();
                    requestPreviewRefresh();
                }
            });
        });
    }

    // --- FOCAL POINT DRAG SYSTEM ---
    function initFocalPointDrag() {
        if (!focalPointOverlay || !focalPointIndicator1 || !focalPointIndicator2) return;

        let isDragging = false;
        let currentSlot = null;

        function handleDragStart(e, slot) {
            e.preventDefault();
            isDragging = true;
            currentSlot = slot;
            const indicator = slot === 1 ? focalPointIndicator1 : focalPointIndicator2;
            indicator.classList.add('dragging');
        }

        function handleDragMove(e) {
            if (!isDragging || !currentSlot) return;
            const bounds = getSlotBounds(currentSlot);
            if (!bounds) return;

            const rect = mainCanvas.getBoundingClientRect();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;

            // Calculate position relative to the slot
            const x = Math.max(0, Math.min(1, (clientX - rect.left - bounds.left) / bounds.width));
            const y = Math.max(0, Math.min(1, (clientY - rect.top - bounds.top) / bounds.height));

            updateFocalPoint(currentSlot, x, y);
        }

        function handleDragEnd() {
            if (!isDragging) return;
            isDragging = false;
            const indicator = currentSlot === 1 ? focalPointIndicator1 : focalPointIndicator2;
            indicator.classList.remove('dragging');
            currentSlot = null;
            // Trigger preview refresh
            requestTrayPreviewRefresh();
            requestPreviewRefresh();
        }

        // Mouse events
        focalPointIndicator1.addEventListener('mousedown', (e) => handleDragStart(e, 1));
        focalPointIndicator2.addEventListener('mousedown', (e) => handleDragStart(e, 2));
        document.addEventListener('mousemove', handleDragMove);
        document.addEventListener('mouseup', handleDragEnd);

        // Touch events
        focalPointIndicator1.addEventListener('touchstart', (e) => handleDragStart(e, 1), { passive: false });
        focalPointIndicator2.addEventListener('touchstart', (e) => handleDragStart(e, 2), { passive: false });
        document.addEventListener('touchmove', handleDragMove, { passive: false });
        document.addEventListener('touchend', handleDragEnd);
    }

    function getSlotBounds(slot) {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return null;

        const rect = mainCanvas.getBoundingClientRect();
        const isPortrait = activeDiptych.config.orientation === 'portrait';

        if (isPortrait) {
            // Portrait: slots stacked vertically
            const halfHeight = rect.height / 2;
            return slot === 1
                ? { left: 0, top: 0, width: rect.width, height: halfHeight }
                : { left: 0, top: halfHeight, width: rect.width, height: halfHeight };
        } else {
            // Landscape: slots side by side
            const halfWidth = rect.width / 2;
            return slot === 1
                ? { left: 0, top: 0, width: halfWidth, height: rect.height }
                : { left: halfWidth, top: 0, width: halfWidth, height: rect.height };
        }
    }

    function updateFocalPoint(slot, x, y) {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych) return;

        const imageKey = `image${slot}`;
        if (activeDiptych[imageKey]) {
            activeDiptych[imageKey].crop_focus = [x, y];
        }

        positionFocalPointIndicator(slot, x, y);
    }

    function positionFocalPointIndicator(slot, x, y) {
        const bounds = getSlotBounds(slot);
        if (!bounds) return;

        const indicator = slot === 1 ? focalPointIndicator1 : focalPointIndicator2;
        const pixelX = bounds.left + x * bounds.width;
        const pixelY = bounds.top + y * bounds.height;

        indicator.style.left = `${pixelX}px`;
        indicator.style.top = `${pixelY}px`;
    }

    function showFocalPointOverlay() {
        const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
        if (!activeDiptych || !focalPointOverlay) return;

        // Check which images use crop focus (fill or custom_size modes)
        const image1UsesCropFocus = activeDiptych.image1 &&
            (activeDiptych.image1.fit_mode === 'fill' || activeDiptych.image1.fit_mode === 'custom_size');
        const image2UsesCropFocus = activeDiptych.image2 &&
            (activeDiptych.image2.fit_mode === 'fill' || activeDiptych.image2.fit_mode === 'custom_size');

        // Show overlay if at least one image uses crop focus
        if (image1UsesCropFocus || image2UsesCropFocus) {
            focalPointOverlay.classList.remove('hidden');

            // Show/position indicator 1 only if image1 uses crop focus
            if (image1UsesCropFocus) {
                const focus1 = activeDiptych.image1.crop_focus || [0.5, 0.5];
                positionFocalPointIndicator(1, focus1[0], focus1[1]);
                focalPointIndicator1.classList.remove('hidden');
            } else {
                focalPointIndicator1.classList.add('hidden');
            }

            // Show/position indicator 2 only if image2 uses crop focus
            if (image2UsesCropFocus) {
                const focus2 = activeDiptych.image2.crop_focus || [0.5, 0.5];
                positionFocalPointIndicator(2, focus2[0], focus2[1]);
                focalPointIndicator2.classList.remove('hidden');
            } else {
                focalPointIndicator2.classList.add('hidden');
            }
        } else {
            focalPointOverlay.classList.add('hidden');
        }
    }

    // --- FINAL GENERATION ---
    async function generateDiptychs(selectedOnly = false) {
        if (appState.isGenerating) return;
        let pairsToGenerate = appState.diptychs.filter(d => d.image1 && d.image2);
        if (selectedOnly) {
            pairsToGenerate = pairsToGenerate.filter(d => d.selected !== false);
        }
        if (pairsToGenerate.length === 0) {
            alert("Please create at least one complete diptych pair before downloading.");
            return;
        }
        appState.isGenerating = true;
        showLoading('Preparing generation...', 0);
        const payload = {
            pairs: pairsToGenerate.map(d => {
                // Copy image objects and use per-image crop_focus (fallback to config)
                const img1 = d.image1 ? { ...d.image1, crop_focus: d.image1.crop_focus || d.config.crop_focus } : null;
                const img2 = d.image2 ? { ...d.image2, crop_focus: d.image2.crop_focus || d.config.crop_focus } : null;
                // Convert mm to pixels at full DPI for final generation
                const configCopy = { ...d.config };
                configCopy.gap = mmToPx(d.config.gap_mm, d.config.dpi);
                configCopy.outer_border = mmToPx(d.config.outer_border_mm, d.config.dpi);
                return { pair: [img1, img2], config: configCopy };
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
            const progressInterval = setInterval(async () => {
                const progressResponse = await fetch('/get_generation_progress');
                const progress = await progressResponse.json();
                // Check for server-side errors
                if (progress.error) {
                    clearInterval(progressInterval);
                    hideLoading();
                    alert(`Generation failed: ${progress.error}`);
                    appState.isGenerating = false;
                    return;
                }
                const percent = progress.total > 0 ? (progress.processed / progress.total) * 100 : 0;
                const current = Math.min(progress.processed + 1, progress.total);
                updateLoadingProgress(percent, `Generating diptych ${current} of ${progress.total}...`);
                if (progress.processed >= progress.total) {
                    clearInterval(progressInterval);
                    updateLoadingProgress(100, 'Finalizing download...');
                    const finalResponse = await fetch('/finalize_download');
                    const finalResult = await finalResponse.json();
                    hideLoading();
                    if (finalResult.download_path) {
                        window.location.href = `/download_file?path=${encodeURIComponent(finalResult.download_path)}`;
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
            }, 1000);
        } catch (error) {
            hideLoading();
            alert(`An error occurred: ${error.message}`);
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
        loadingOverlay.classList.remove('hidden');
    }
    function updateLoadingProgress(percent, text) {
        progressText.textContent = text;
        progressBar.style.width = `${percent}%`;
        progressBar.setAttribute('aria-valuenow', Math.round(percent));
    }
    function hideLoading() {
        loadingOverlay.classList.add('hidden');
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', () => DiptychApp.init());