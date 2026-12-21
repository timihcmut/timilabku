(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  var URL_PROBE_TIMEOUT_MS = 8000;

  var GRADIENT_PRESETS = [
    { id: 'default', name: 'Mặc định', desc: 'Giao diện chuẩn theo chủ đề Sáng/Tối' },
    { id: 'indigo', name: 'Tím Indigo', desc: 'Ánh tím chàm dịu mắt, hiện đại' },
    { id: 'ocean', name: 'Biển Ngọc', desc: 'Xanh đại dương trong lành' },
    { id: 'sunset', name: 'Hoàng Hôn', desc: 'Cam hồng ấm áp, rực rỡ' },
    { id: 'mint', name: 'Bạc Hà', desc: 'Xanh ngọc lục bảo thư giãn' },
    { id: 'aurora-night', name: 'Đêm Cực Quang', desc: 'Nền đêm sâu thẳm tương phản cao' }
  ];

  var SOLID_SWATCHES = [
    '#eef2ff',
    '#e0f2fe',
    '#ecfdf5',
    '#fff7ed',
    '#fdf2f8',
    '#1e1b4b',
    '#0f172a',
    '#132a23'
  ];

  var ANIM_PRESETS = [
    { id: 'aurora-wave', name: 'Sóng cực quang', desc: 'Dải cực quang chuyển sắc mượt mà' },
    { id: 'floating-orbs', name: 'Hạt sáng trôi', desc: 'Bokeh ánh sáng bồng bềnh nhẹ nhàng' },
    { id: 'starfield-twinkle', name: 'Bầu trời sao', desc: 'Bầu trời đêm lấp lánh & sao băng' },
    { id: 'geometric-grid', name: 'Lưới ánh sáng', desc: 'Lưới chéo & điểm sáng chuyển động' }
  ];

  var TABS = [
    { id: 'gradient', label: 'Nền / Gradient' },
    { id: 'solid', label: 'Tự chọn màu' },
    { id: 'image', label: 'Ảnh nền' },
    { id: 'anim-preset', label: 'Ảnh động sẵn' },
    { id: 'anim-upload', label: 'Ảnh động riêng' }
  ];

  var activeObjectUrl = null;
  var activeApplyToken = 0;
  var activeTabId = 'gradient';
  var isInitialized = false;
  var lastFocusedEl = null;
  var keydownBound = false;
  var modalRefs = null;

  function getEl(id) {
    return document.getElementById(id);
  }

  function showToast(msg, type) {
    if (QuizApp.App && typeof QuizApp.App.showToast === 'function') {
      QuizApp.App.showToast(msg, type);
    }
  }

  function revokeActiveObjectUrl() {
    if (activeObjectUrl) {
      try {
        URL.revokeObjectURL(activeObjectUrl);
      } catch (e) {
        // Ignore revoke errors
      }
      activeObjectUrl = null;
    }
  }

  function getSafeConfig() {
    if (QuizApp.Storage && typeof QuizApp.Storage.getBgConfig === 'function') {
      return QuizApp.Storage.getBgConfig();
    }
    return {
      version: 1,
      mode: 'default',
      presetId: 'default',
      solidColor: '#eef2ff',
      imageUrl: '',
      mediaKind: 'image',
      overlayOpacity: 0.18
    };
  }

  function saveConfig(partial) {
    var current = getSafeConfig();
    var next = {
      version: 1,
      mode: typeof partial.mode === 'string' ? partial.mode : current.mode,
      presetId: typeof partial.presetId === 'string' ? partial.presetId : current.presetId,
      solidColor: typeof partial.solidColor === 'string' ? partial.solidColor : current.solidColor,
      imageUrl: typeof partial.imageUrl === 'string' ? partial.imageUrl : current.imageUrl,
      mediaKind: partial.mediaKind === 'video' ? 'video' : (partial.mediaKind === 'image' ? 'image' : current.mediaKind),
      overlayOpacity: typeof partial.overlayOpacity === 'number' ? partial.overlayOpacity : current.overlayOpacity
    };
    if (QuizApp.Storage && typeof QuizApp.Storage.saveBgConfig === 'function') {
      return QuizApp.Storage.saveBgConfig(next);
    }
    return next;
  }

  function buildAnimContent(presetId, isPreview) {
    var wrap = document.createElement('div');
    wrap.className = 'bg-anim-stage bg-anim-' + presetId + (isPreview ? ' is-preview' : '');

    if (presetId === 'aurora-wave') {
      var ribbon1 = document.createElement('div');
      ribbon1.className = 'bg-aurora-ribbon is-1';
      var ribbon2 = document.createElement('div');
      ribbon2.className = 'bg-aurora-ribbon is-2';
      wrap.appendChild(ribbon1);
      wrap.appendChild(ribbon2);
    } else if (presetId === 'floating-orbs') {
      for (var i = 1; i <= 5; i += 1) {
        var orb = document.createElement('div');
        orb.className = 'bg-orb is-orb-' + i;
        wrap.appendChild(orb);
      }
    } else if (presetId === 'starfield-twinkle') {
      var svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'bg-starfield-svg');
      svg.setAttribute('viewBox', '0 0 800 500');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      svg.setAttribute('aria-hidden', 'true');

      var stars = [
        [45, 55, 1.8, 1], [120, 140, 1.2, 2], [210, 42, 2.2, 3], [295, 190, 1.5, 1],
        [360, 82, 1.9, 2], [440, 155, 1.3, 3], [520, 48, 2.1, 1], [610, 128, 1.6, 2],
        [690, 72, 2.2, 3], [755, 185, 1.4, 1], [85, 290, 1.7, 2], [175, 360, 1.3, 3],
        [260, 270, 2.0, 1], [340, 410, 1.5, 2], [430, 320, 1.8, 3], [510, 430, 1.3, 1],
        [600, 285, 2.1, 2], [685, 375, 1.6, 3], [740, 445, 1.8, 1], [30, 420, 1.4, 2],
        [150, 230, 1.6, 3], [485, 235, 1.4, 2], [645, 215, 1.8, 1], [385, 260, 1.2, 3]
      ];
      for (var s = 0; s < stars.length; s += 1) {
        var st = stars[s];
        var circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', String(st[0]));
        circle.setAttribute('cy', String(st[1]));
        circle.setAttribute('r', String(st[2]));
        circle.setAttribute('class', 'bg-star is-g' + st[3]);
        svg.appendChild(circle);
      }

      var shoot1 = document.createElementNS(SVG_NS, 'line');
      shoot1.setAttribute('x1', '120');
      shoot1.setAttribute('y1', '40');
      shoot1.setAttribute('x2', '210');
      shoot1.setAttribute('y2', '95');
      shoot1.setAttribute('class', 'bg-shooting-star is-s1');
      svg.appendChild(shoot1);

      var shoot2 = document.createElementNS(SVG_NS, 'line');
      shoot2.setAttribute('x1', '520');
      shoot2.setAttribute('y1', '70');
      shoot2.setAttribute('x2', '620');
      shoot2.setAttribute('y2', '130');
      shoot2.setAttribute('class', 'bg-shooting-star is-s2');
      svg.appendChild(shoot2);

      wrap.appendChild(svg);
    } else if (presetId === 'geometric-grid') {
      var gridLines = document.createElement('div');
      gridLines.className = 'bg-grid-lines';
      var glow = document.createElement('div');
      glow.className = 'bg-grid-glow';
      wrap.appendChild(gridLines);
      wrap.appendChild(glow);
    }

    return wrap;
  }

  function appendOverlay(layer, opacityVal) {
    var overlay = document.createElement('div');
    overlay.className = 'app-bg-overlay';
    var clamped = Math.max(0, Math.min(0.75, Number(opacityVal) || 0));
    overlay.style.opacity = String(clamped);
    layer.appendChild(overlay);
  }

  function resetToDefaultWithError(msg) {
    revokeActiveObjectUrl();
    if (QuizApp.Storage && typeof QuizApp.Storage.clearBgConfig === 'function') {
      QuizApp.Storage.clearBgConfig();
    }
    applyConfig({
      version: 1,
      mode: 'default',
      presetId: 'default',
      solidColor: '#eef2ff',
      imageUrl: '',
      mediaKind: 'image',
      overlayOpacity: 0.18
    });
    if (msg) {
      showToast(msg, 'error');
    }
    syncModalControls();
  }

  function mountMediaElement(layer, srcUrl, mediaKind, cfg, isObjectUrl) {
    var handledError = false;
    var onMediaFail = function () {
      if (handledError) return;
      handledError = true;
      resetToDefaultWithError('Không thể hiển thị tệp/ảnh nền đã chọn, đã khôi phục nền mặc định.');
    };

    var el;
    if (mediaKind === 'video') {
      el = document.createElement('video');
      el.className = 'app-bg-media';
      el.autoplay = true;
      el.loop = true;
      el.muted = true;
      el.playsInline = true;
      el.setAttribute('autoplay', '');
      el.setAttribute('loop', '');
      el.setAttribute('muted', '');
      el.setAttribute('playsinline', '');
      el.addEventListener('error', onMediaFail);
      el.src = srcUrl;
      try {
        var playPromise = el.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(function () {
            // Autoplay might be deferred in headless/muted environments; keep element mounted
          });
        }
      } catch (err) {
        // Ignore synchronous play errors
      }
    } else {
      el = document.createElement('img');
      el.className = 'app-bg-media';
      el.alt = '';
      el.setAttribute('aria-hidden', 'true');
      el.addEventListener('error', onMediaFail);
      if (isObjectUrl) {
        el.addEventListener('load', function () {
          // Keep activeObjectUrl alive while displayed (in case of future DOM re-renders)
        });
      }
      el.src = srcUrl;
    }

    layer.appendChild(el);
    appendOverlay(layer, cfg.overlayOpacity);
  }

  function applyConfig(cfg, preloadedMediaUrl) {
    var token = ++activeApplyToken;
    var layer = getEl('app-bg-layer');
    if (!layer) return;

    var config = cfg || getSafeConfig();
    layer.textContent = '';
    layer.removeAttribute('data-bg-preset');
    layer.style.backgroundColor = '';
    layer.style.backgroundImage = '';

    if (config.mode === 'default') {
      revokeActiveObjectUrl();
      document.documentElement.removeAttribute('data-custom-bg');
      return;
    }

    document.documentElement.setAttribute('data-custom-bg', 'true');

    if (config.mode === 'gradient') {
      revokeActiveObjectUrl();
      var presetId = config.presetId && config.presetId !== 'default' ? config.presetId : 'indigo';
      layer.setAttribute('data-bg-preset', presetId);
      appendOverlay(layer, config.overlayOpacity);
      return;
    }

    if (config.mode === 'solid') {
      revokeActiveObjectUrl();
      layer.style.backgroundColor = config.solidColor || '#eef2ff';
      appendOverlay(layer, config.overlayOpacity);
      return;
    }

    if (config.mode === 'anim-preset') {
      revokeActiveObjectUrl();
      var animId = config.presetId || 'aurora-wave';
      layer.appendChild(buildAnimContent(animId, false));
      appendOverlay(layer, config.overlayOpacity);
      return;
    }

    if (config.mode === 'image-url') {
      revokeActiveObjectUrl();
      if (!isAllowedImageUrl(config.imageUrl)) {
        resetToDefaultWithError('URL ảnh nền không hợp lệ, đã khôi phục mặc định.');
        return;
      }
      mountMediaElement(layer, config.imageUrl, 'image', config, false);
      return;
    }

    if (config.mode === 'image-upload' || config.mode === 'anim-upload') {
      if (preloadedMediaUrl) {
        mountMediaElement(layer, preloadedMediaUrl, config.mediaKind, config, true);
        return;
      }
      revokeActiveObjectUrl();
      if (!QuizApp.Storage || typeof QuizApp.Storage.getBgMedia !== 'function') {
        resetToDefaultWithError('Không thể khôi phục tệp hình nền đã lưu.');
        return;
      }
      QuizApp.Storage.getBgMedia().then(function (media) {
        if (token !== activeApplyToken) return;
        if (!media || (!media.blob && !media.dataUrl)) {
          resetToDefaultWithError('');
          return;
        }
        var urlToUse = null;
        var isObj = false;
        if (media.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          urlToUse = URL.createObjectURL(media.blob);
          activeObjectUrl = urlToUse;
          isObj = true;
        } else if (media.dataUrl) {
          urlToUse = media.dataUrl;
        }
        if (!urlToUse) {
          resetToDefaultWithError('Không thể tạo đường dẫn hiển thị tệp hình nền.');
          return;
        }
        var kind = media.mediaKind || config.mediaKind || 'image';
        mountMediaElement(layer, urlToUse, kind, config, isObj);
      });
    }
  }

  function isAllowedImageUrl(raw) {
    if (typeof raw !== 'string') return false;
    var trimmed = raw.trim();
    if (!trimmed) return false;
    if (/^data:image\/[a-z0-9.+-]+;/i.test(trimmed)) {
      return true;
    }
    try {
      var parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  function probeImageUrl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var done = false;
      var timerId = setTimeout(function () {
        if (done) return;
        done = true;
        img.onload = null;
        img.onerror = null;
        reject(new Error('Quá thời gian chờ tải ảnh (8 giây). Vui lòng kiểm tra lại URL.'));
      }, URL_PROBE_TIMEOUT_MS);

      img.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timerId);
        resolve(url);
      };
      img.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timerId);
        reject(new Error('Không thể tải ảnh từ URL này. Vui lòng kiểm tra lại đường dẫn.'));
      };
      img.src = url;
    });
  }

  function detectFileMediaKind(file, allowVideo) {
    var mime = (file && typeof file.type === 'string' ? file.type : '').toLowerCase();
    var name = (file && typeof file.name === 'string' ? file.name : '').toLowerCase();

    if (allowVideo && (mime === 'video/mp4' || mime === 'video/webm' || /\.(mp4|webm)$/.test(name))) {
      return 'video';
    }
    if (
      mime === 'image/png' ||
      mime === 'image/jpeg' ||
      mime === 'image/webp' ||
      mime === 'image/bmp' ||
      mime === 'image/svg+xml' ||
      mime === 'image/gif' ||
      mime === 'image/apng' ||
      /\.(png|jpe?g|webp|bmp|svg|gif|apng)$/.test(name)
    ) {
      return 'image';
    }
    return null;
  }

  function handleUploadFile(file, mode, allowVideo) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      showToast('Dung lượng tệp vượt quá giới hạn 15 MB. Vui lòng chọn tệp nhỏ hơn.', 'error');
      return;
    }
    var mediaKind = detectFileMediaKind(file, allowVideo);
    if (!mediaKind) {
      showToast(
        allowVideo
          ? 'Định dạng không hỗ trợ. Chỉ chấp nhận GIF, WebP, APNG, PNG, MP4 hoặc WebM.'
          : 'Định dạng ảnh không hỗ trợ. Chỉ chấp nhận PNG, JPG, WebP, BMP hoặc SVG.',
        'error'
      );
      return;
    }
    if (!QuizApp.Storage || typeof QuizApp.Storage.saveBgMedia !== 'function') {
      showToast('Bộ nhớ lưu hình nền chưa sẵn sàng.', 'error');
      return;
    }

    QuizApp.Storage.saveBgMedia(file, { mediaKind: mediaKind })
      .then(function () {
        revokeActiveObjectUrl();
        var objUrl = URL.createObjectURL(file);
        activeObjectUrl = objUrl;
        var saved = saveConfig({
          mode: mode,
          mediaKind: mediaKind,
          imageUrl: ''
        });
        applyConfig(saved, objUrl);
        syncModalControls();
        showToast('Đã áp dụng hình nền từ tệp tải lên.', 'success');
      })
      .catch(function (err) {
        showToast(err && err.message ? err.message : 'Không thể lưu tệp hình nền.', 'error');
      });
  }

  function createCloseIcon() {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var l1 = document.createElementNS(SVG_NS, 'line');
    l1.setAttribute('x1', '18');
    l1.setAttribute('y1', '6');
    l1.setAttribute('x2', '6');
    l1.setAttribute('y2', '18');
    var l2 = document.createElementNS(SVG_NS, 'line');
    l2.setAttribute('x1', '6');
    l2.setAttribute('y1', '6');
    l2.setAttribute('x2', '18');
    l2.setAttribute('y2', '18');
    svg.appendChild(l1);
    svg.appendChild(l2);
    return svg;
  }

  function isValidHex(val) {
    return typeof val === 'string' && /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(val.trim());
  }

  function normalizeHex(val) {
    var trimmed = val.trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(trimmed)) {
      return '#' + trimmed[1] + trimmed[1] + trimmed[2] + trimmed[2] + trimmed[3] + trimmed[3];
    }
    return trimmed;
  }

  function buildModalDom(modal) {
    modal.textContent = '';

    var card = document.createElement('div');
    card.className = 'modal-card bg-modal-card';

    var header = document.createElement('div');
    header.className = 'modal-header';

    var title = document.createElement('h2');
    title.id = 'bg-modal-title';
    title.className = 'modal-title';
    title.textContent = 'Tùy chỉnh hình nền';

    var closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon btn-sm';
    closeX.setAttribute('aria-label', 'Đóng hộp thoại tùy chỉnh hình nền');
    closeX.appendChild(createCloseIcon());
    closeX.addEventListener('click', closeModal);

    header.appendChild(title);
    header.appendChild(closeX);

    var tabsBar = document.createElement('div');
    tabsBar.className = 'bg-tabs';
    tabsBar.setAttribute('role', 'tablist');
    var tabButtons = {};

    TABS.forEach(function (tab) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab-btn bg-tab-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-bg-tab', tab.id);
      btn.textContent = tab.label;
      btn.addEventListener('click', function () {
        activeTabId = tab.id;
        syncModalControls();
      });
      tabButtons[tab.id] = btn;
      tabsBar.appendChild(btn);
    });

    var body = document.createElement('div');
    body.className = 'modal-body bg-modal-body';

    // Panel 1: Gradient Presets
    var panelGradient = document.createElement('div');
    panelGradient.className = 'bg-panel stack-md';
    var gradGrid = document.createElement('div');
    gradGrid.className = 'bg-preset-grid';
    var gradCards = {};

    GRADIENT_PRESETS.forEach(function (preset) {
      var pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'bg-preset-card';
      pBtn.setAttribute('data-preset-id', preset.id);

      var swatch = document.createElement('div');
      swatch.className = 'bg-preset-swatch bg-swatch-' + preset.id;

      var meta = document.createElement('div');
      meta.className = 'bg-preset-meta';
      var nameEl = document.createElement('span');
      nameEl.className = 'bg-preset-name';
      nameEl.textContent = preset.name;
      var descEl = document.createElement('span');
      descEl.className = 'bg-preset-desc';
      descEl.textContent = preset.desc;
      meta.appendChild(nameEl);
      meta.appendChild(descEl);

      pBtn.appendChild(swatch);
      pBtn.appendChild(meta);
      pBtn.addEventListener('click', function () {
        if (preset.id === 'default') {
          if (QuizApp.Storage && typeof QuizApp.Storage.clearBgConfig === 'function') {
            QuizApp.Storage.clearBgConfig();
          }
          revokeActiveObjectUrl();
          applyConfig(getSafeConfig());
          syncModalControls();
          showToast('Đã khôi phục nền mặc định.', 'info');
        } else {
          var next = saveConfig({ mode: 'gradient', presetId: preset.id });
          applyConfig(next);
          syncModalControls();
        }
      });
      gradCards[preset.id] = pBtn;
      gradGrid.appendChild(pBtn);
    });
    panelGradient.appendChild(gradGrid);

    // Panel 2: Solid Color
    var panelSolid = document.createElement('div');
    panelSolid.className = 'bg-panel stack-md';

    var solidRow = document.createElement('div');
    solidRow.className = 'bg-solid-controls';

    var colorPicker = document.createElement('input');
    colorPicker.type = 'color';
    colorPicker.className = 'bg-color-input';
    colorPicker.setAttribute('aria-label', 'Chọn màu nền');

    var hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'input bg-hex-input';
    hexInput.placeholder = '#eef2ff';
    hexInput.setAttribute('aria-label', 'Mã màu hex');
    hexInput.maxLength = 7;

    var applyHexBtn = document.createElement('button');
    applyHexBtn.type = 'button';
    applyHexBtn.className = 'btn btn-primary btn-sm';
    applyHexBtn.textContent = 'Áp dụng màu';

    colorPicker.addEventListener('input', function () {
      hexInput.value = colorPicker.value;
      applyConfig(Object.assign({}, getSafeConfig(), { mode: 'solid', solidColor: colorPicker.value }));
    });
    colorPicker.addEventListener('change', function () {
      var saved = saveConfig({ mode: 'solid', solidColor: colorPicker.value });
      applyConfig(saved);
      syncModalControls();
    });

    applyHexBtn.addEventListener('click', function () {
      if (!isValidHex(hexInput.value)) {
        showToast('Mã màu hex không hợp lệ (ví dụ: #eef2ff).', 'error');
        return;
      }
      var normalized = normalizeHex(hexInput.value);
      colorPicker.value = normalized;
      var saved = saveConfig({ mode: 'solid', solidColor: normalized });
      applyConfig(saved);
      syncModalControls();
    });

    solidRow.appendChild(colorPicker);
    solidRow.appendChild(hexInput);
    solidRow.appendChild(applyHexBtn);

    var swatchLabel = document.createElement('div');
    swatchLabel.className = 'text-sm font-semibold text-secondary';
    swatchLabel.textContent = 'Màu gợi ý nhanh';

    var swatchRow = document.createElement('div');
    swatchRow.className = 'bg-swatch-row';
    var swatchBtns = {};
    SOLID_SWATCHES.forEach(function (hex) {
      var sb = document.createElement('button');
      sb.type = 'button';
      sb.className = 'bg-color-swatch';
      sb.style.backgroundColor = hex;
      sb.setAttribute('aria-label', 'Chọn màu ' + hex);
      sb.title = hex;
      sb.addEventListener('click', function () {
        colorPicker.value = hex;
        hexInput.value = hex;
        var saved = saveConfig({ mode: 'solid', solidColor: hex });
        applyConfig(saved);
        syncModalControls();
      });
      swatchBtns[hex] = sb;
      swatchRow.appendChild(sb);
    });

    panelSolid.appendChild(solidRow);
    panelSolid.appendChild(swatchLabel);
    panelSolid.appendChild(swatchRow);

    // Panel 3: Custom Image (URL + Upload)
    var panelImage = document.createElement('div');
    panelImage.className = 'bg-panel stack-md';

    var urlGroup = document.createElement('div');
    urlGroup.className = 'stack-sm';
    var urlLabel = document.createElement('label');
    urlLabel.className = 'config-label';
    urlLabel.textContent = 'Dán URL ảnh nền (https://, http:// hoặc data:image/)';
    var urlRow = document.createElement('div');
    urlRow.className = 'bg-url-row';

    var urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'input';
    urlInput.placeholder = 'https://example.com/background.jpg';
    urlInput.setAttribute('aria-label', 'Đường dẫn URL ảnh nền');

    var urlBtn = document.createElement('button');
    urlBtn.type = 'button';
    urlBtn.className = 'btn btn-primary';
    urlBtn.textContent = 'Áp dụng URL';

    urlBtn.addEventListener('click', function () {
      var rawUrl = (urlInput.value || '').trim();
      if (!isAllowedImageUrl(rawUrl)) {
        showToast('URL không hợp lệ. Chỉ chấp nhận http://, https:// hoặc data:image/.', 'error');
        return;
      }
      urlBtn.disabled = true;
      var origLabel = urlBtn.textContent;
      urlBtn.textContent = 'Đang kiểm tra...';
      probeImageUrl(rawUrl)
        .then(function (validUrl) {
          var saved = saveConfig({ mode: 'image-url', imageUrl: validUrl, mediaKind: 'image' });
          applyConfig(saved);
          syncModalControls();
          showToast('Đã áp dụng ảnh nền từ URL.', 'success');
        })
        .catch(function (err) {
          showToast(err && err.message ? err.message : 'Không thể tải ảnh từ URL này.', 'error');
        })
        .finally(function () {
          urlBtn.disabled = false;
          urlBtn.textContent = origLabel;
        });
    });

    urlRow.appendChild(urlInput);
    urlRow.appendChild(urlBtn);
    urlGroup.appendChild(urlLabel);
    urlGroup.appendChild(urlRow);

    var imgUploadGroup = document.createElement('div');
    imgUploadGroup.className = 'stack-sm';
    var imgUploadLabel = document.createElement('div');
    imgUploadLabel.className = 'config-label';
    imgUploadLabel.textContent = 'Hoặc tải ảnh từ máy tính (PNG, JPG, WebP, BMP, SVG · tối đa 15 MB)';

    var imgDrop = document.createElement('label');
    imgDrop.className = 'bg-upload-dropzone';
    var imgInput = document.createElement('input');
    imgInput.type = 'file';
    imgInput.className = 'sr-only';
    imgInput.accept = 'image/png,image/jpeg,image/webp,image/bmp,image/svg+xml';
    imgInput.addEventListener('change', function () {
      if (imgInput.files && imgInput.files[0]) {
        handleUploadFile(imgInput.files[0], 'image-upload', false);
        imgInput.value = '';
      }
    });
    var imgDropTitle = document.createElement('span');
    imgDropTitle.className = 'font-semibold';
    imgDropTitle.textContent = 'Chọn tệp ảnh nền từ thiết bị';
    var imgDropSub = document.createElement('span');
    imgDropSub.className = 'text-xs text-muted';
    imgDropSub.textContent = 'Lưu bền vững trong IndexedDB, giữ nguyên khi tải lại trang (F5)';
    imgDrop.appendChild(imgInput);
    imgDrop.appendChild(imgDropTitle);
    imgDrop.appendChild(imgDropSub);

    imgUploadGroup.appendChild(imgUploadLabel);
    imgUploadGroup.appendChild(imgDrop);

    panelImage.appendChild(urlGroup);
    panelImage.appendChild(imgUploadGroup);

    // Panel 4: Animated Presets
    var panelAnimPreset = document.createElement('div');
    panelAnimPreset.className = 'bg-panel stack-md';
    var animGrid = document.createElement('div');
    animGrid.className = 'bg-preset-grid';
    var animCards = {};

    ANIM_PRESETS.forEach(function (preset) {
      var aBtn = document.createElement('button');
      aBtn.type = 'button';
      aBtn.className = 'bg-preset-card';
      aBtn.setAttribute('data-anim-id', preset.id);

      var preview = document.createElement('div');
      preview.className = 'bg-anim-preview';
      preview.appendChild(buildAnimContent(preset.id, true));

      var meta = document.createElement('div');
      meta.className = 'bg-preset-meta';
      var nameEl = document.createElement('span');
      nameEl.className = 'bg-preset-name';
      nameEl.textContent = preset.name;
      var descEl = document.createElement('span');
      descEl.className = 'bg-preset-desc';
      descEl.textContent = preset.desc;
      meta.appendChild(nameEl);
      meta.appendChild(descEl);

      aBtn.appendChild(preview);
      aBtn.appendChild(meta);
      aBtn.addEventListener('click', function () {
        var saved = saveConfig({ mode: 'anim-preset', presetId: preset.id });
        applyConfig(saved);
        syncModalControls();
      });
      animCards[preset.id] = aBtn;
      animGrid.appendChild(aBtn);
    });
    panelAnimPreset.appendChild(animGrid);

    // Panel 5: Upload Animated Media
    var panelAnimUpload = document.createElement('div');
    panelAnimUpload.className = 'bg-panel stack-md';

    var animInfo = document.createElement('p');
    animInfo.className = 'text-sm text-secondary';
    animInfo.textContent = 'Tải lên ảnh động (.gif, .webp, .apng) hoặc video nền lặp không tiếng (.mp4, .webm) tối đa 15 MB.';

    var animDrop = document.createElement('label');
    animDrop.className = 'bg-upload-dropzone';
    var animInput = document.createElement('input');
    animInput.type = 'file';
    animInput.className = 'sr-only';
    animInput.accept = '.gif,.webp,.apng,.png,.mp4,.webm,image/gif,image/webp,image/apng,video/mp4,video/webm';
    animInput.addEventListener('change', function () {
      if (animInput.files && animInput.files[0]) {
        handleUploadFile(animInput.files[0], 'anim-upload', true);
        animInput.value = '';
      }
    });
    var animDropTitle = document.createElement('span');
    animDropTitle.className = 'font-semibold';
    animDropTitle.textContent = 'Chọn tệp ảnh động hoặc video nền';
    var animDropSub = document.createElement('span');
    animDropSub.className = 'text-xs text-muted';
    animDropSub.textContent = 'Hỗ trợ GIF, WebP, APNG, MP4, WebM · tự phát lặp lại và bảo toàn sau F5';
    animDrop.appendChild(animInput);
    animDrop.appendChild(animDropTitle);
    animDrop.appendChild(animDropSub);

    var animActiveStatus = document.createElement('div');
    animActiveStatus.className = 'text-xs text-muted';

    panelAnimUpload.appendChild(animInfo);
    panelAnimUpload.appendChild(animDrop);
    panelAnimUpload.appendChild(animActiveStatus);

    body.appendChild(panelGradient);
    body.appendChild(panelSolid);
    body.appendChild(panelImage);
    body.appendChild(panelAnimPreset);
    body.appendChild(panelAnimUpload);

    // Footer
    var footer = document.createElement('div');
    footer.className = 'modal-footer bg-modal-footer';

    var opacityWrap = document.createElement('div');
    opacityWrap.className = 'bg-opacity-control';
    var opacityLabel = document.createElement('label');
    opacityLabel.className = 'text-sm font-semibold';
    opacityLabel.textContent = 'Độ mờ lớp phủ: ';
    var opacityValEl = document.createElement('span');
    opacityValEl.className = 'text-primary';
    opacityLabel.appendChild(opacityValEl);

    var opacitySlider = document.createElement('input');
    opacitySlider.type = 'range';
    opacitySlider.min = '0';
    opacitySlider.max = '0.75';
    opacitySlider.step = '0.05';
    opacitySlider.className = 'bg-opacity-slider';
    opacitySlider.setAttribute('aria-label', 'Độ mờ lớp phủ nền');

    opacitySlider.addEventListener('input', function () {
      var val = Math.max(0, Math.min(0.75, Number(opacitySlider.value) || 0));
      opacityValEl.textContent = Math.round(val * 100) + '%';
      var overlay = document.querySelector('#app-bg-layer .app-bg-overlay');
      if (overlay) {
        overlay.style.opacity = String(val);
      }
    });
    opacitySlider.addEventListener('change', function () {
      var val = Math.max(0, Math.min(0.75, Number(opacitySlider.value) || 0));
      var current = getSafeConfig();
      if (current.mode !== 'default') {
        saveConfig({ overlayOpacity: val });
      }
    });

    opacityWrap.appendChild(opacityLabel);
    opacityWrap.appendChild(opacitySlider);

    var footerBtns = document.createElement('div');
    footerBtns.className = 'row-wrap';

    var resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-outline btn-sm';
    resetBtn.textContent = 'Khôi phục mặc định';
    resetBtn.addEventListener('click', function () {
      revokeActiveObjectUrl();
      if (QuizApp.Storage && typeof QuizApp.Storage.clearBgConfig === 'function') {
        QuizApp.Storage.clearBgConfig();
      }
      applyConfig(getSafeConfig());
      syncModalControls();
      showToast('Đã khôi phục hình nền mặc định.', 'info');
    });

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-primary btn-sm';
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', closeModal);

    footerBtns.appendChild(resetBtn);
    footerBtns.appendChild(closeBtn);
    footer.appendChild(opacityWrap);
    footer.appendChild(footerBtns);

    card.appendChild(header);
    card.appendChild(tabsBar);
    card.appendChild(body);
    card.appendChild(footer);
    modal.appendChild(card);

    modalRefs = {
      modal: modal,
      tabButtons: tabButtons,
      panels: {
        gradient: panelGradient,
        solid: panelSolid,
        image: panelImage,
        'anim-preset': panelAnimPreset,
        'anim-upload': panelAnimUpload
      },
      gradCards: gradCards,
      animCards: animCards,
      colorPicker: colorPicker,
      hexInput: hexInput,
      swatchBtns: swatchBtns,
      urlInput: urlInput,
      animActiveStatus: animActiveStatus,
      opacitySlider: opacitySlider,
      opacityValEl: opacityValEl
    };
  }

  function syncModalControls() {
    if (!modalRefs) return;
    var cfg = getSafeConfig();

    Object.keys(modalRefs.tabButtons).forEach(function (tId) {
      var btn = modalRefs.tabButtons[tId];
      var panel = modalRefs.panels[tId];
      var isAct = tId === activeTabId;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
      if (panel) {
        panel.classList.toggle('hidden', !isAct);
      }
    });

    Object.keys(modalRefs.gradCards).forEach(function (pId) {
      var active = (cfg.mode === 'default' && pId === 'default') || (cfg.mode === 'gradient' && cfg.presetId === pId);
      modalRefs.gradCards[pId].classList.toggle('is-active', active);
    });

    Object.keys(modalRefs.animCards).forEach(function (aId) {
      var active = cfg.mode === 'anim-preset' && cfg.presetId === aId;
      modalRefs.animCards[aId].classList.toggle('is-active', active);
    });

    var hex = cfg.solidColor || '#eef2ff';
    modalRefs.colorPicker.value = hex;
    modalRefs.hexInput.value = hex;
    Object.keys(modalRefs.swatchBtns).forEach(function (sw) {
      modalRefs.swatchBtns[sw].classList.toggle('is-active', cfg.mode === 'solid' && sw.toLowerCase() === hex.toLowerCase());
    });

    if (cfg.mode === 'image-url' && cfg.imageUrl) {
      modalRefs.urlInput.value = cfg.imageUrl;
    }

    modalRefs.animActiveStatus.textContent = cfg.mode === 'anim-upload'
      ? 'Đang sử dụng tệp ảnh động tùy chỉnh (' + (cfg.mediaKind === 'video' ? 'Video' : 'Ảnh động') + ').'
      : '';

    var op = typeof cfg.overlayOpacity === 'number' ? cfg.overlayOpacity : 0.18;
    modalRefs.opacitySlider.value = String(op);
    modalRefs.opacityValEl.textContent = Math.round(op * 100) + '%';
  }

  function getModalFocusables(modal) {
    if (!modal) return [];
    var selector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.prototype.slice.call(modal.querySelectorAll(selector)).filter(function (el) {
      return el.offsetParent !== null;
    });
  }

  function openModal() {
    var modal = getEl('bg-customizer-modal');
    if (!modal) return;
    if (!modalRefs) {
      buildModalDom(modal);
    }

    var cfg = getSafeConfig();
    if (cfg.mode === 'solid') activeTabId = 'solid';
    else if (cfg.mode === 'image-url' || cfg.mode === 'image-upload') activeTabId = 'image';
    else if (cfg.mode === 'anim-preset') activeTabId = 'anim-preset';
    else if (cfg.mode === 'anim-upload') activeTabId = 'anim-upload';
    else activeTabId = 'gradient';

    syncModalControls();
    lastFocusedEl = document.activeElement;
    modal.classList.remove('hidden');

    var focusables = getModalFocusables(modal);
    if (focusables.length > 0) {
      setTimeout(function () {
        try { focusables[0].focus(); } catch (e) {}
      }, 0);
    }
  }

  function closeModal() {
    var modal = getEl('bg-customizer-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      try { lastFocusedEl.focus(); } catch (e) {}
    }
    lastFocusedEl = null;
  }

  function setupModalEvents() {
    var modal = getEl('bg-customizer-modal');
    if (!modal) return;
    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        closeModal();
      }
    });
    if (!keydownBound) {
      keydownBound = true;
      document.addEventListener('keydown', function (e) {
        var m = getEl('bg-customizer-modal');
        if (!m || m.classList.contains('hidden')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          closeModal();
          return;
        }
        if (e.key === 'Tab') {
          var focusables = getModalFocusables(m);
          if (focusables.length === 0) {
            e.preventDefault();
            return;
          }
          var first = focusables[0];
          var last = focusables[focusables.length - 1];
          var active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || !m.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || !m.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      });
    }
  }

  function init() {
    applyConfig(getSafeConfig());
    if (isInitialized) return;
    isInitialized = true;

    var trigger = getEl('btn-bg-customizer');
    if (trigger) {
      trigger.addEventListener('click', openModal);
    }
    setupModalEvents();
  }

  QuizApp.BgCustomizer = {
    init: init,
    openModal: openModal,
    closeModal: closeModal,
    applyCurrentConfig: function () {
      applyConfig(getSafeConfig());
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
