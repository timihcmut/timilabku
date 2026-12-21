(function () {
  'use strict';

  const QuizApp = (window.QuizApp = window.QuizApp || {});

  const VIEW_IDS = {
    home: 'view-home',
    subject: 'view-subject',
    theory: 'view-theory',
    study: 'view-study',
    exam: 'view-exam',
    admin: 'view-admin',
  };

  let navToken = 0;
  let activeView = null;
  let expectedHash = null;
  let confirmResolver = null;
  let lastFocusedElement = null;
  let initialized = false;

  function getEl(id) {
    return document.getElementById(id);
  }

  /* ------------------------------------------------------------------------
     Theme Management
     ------------------------------------------------------------------------ */

  function readThemeSafe() {
    const Storage = QuizApp.Storage;
    if (Storage && typeof Storage.getTheme === 'function') {
      return Storage.getTheme();
    }
    try {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'dark' || attr === 'light') return attr;
      const saved = localStorage.getItem('quiz_app_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (e) {
      // Ignore storage access errors
    }
    return 'light';
  }

  function applyTheme(theme) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);
    const btn = getEl('btn-theme-toggle');
    if (btn) {
      const isDark = normalized === 'dark';
      btn.setAttribute('aria-pressed', String(isDark));
      btn.setAttribute(
        'title',
        isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'
      );
    }
  }

  function setupThemeToggle() {
    const initialTheme = readThemeSafe();
    applyTheme(initialTheme);

    const btn = getEl('btn-theme-toggle');
    if (!btn) return;

    btn.addEventListener('click', () => {
      const current =
        document.documentElement.getAttribute('data-theme') === 'dark'
          ? 'dark'
          : 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      if (QuizApp.Storage && typeof QuizApp.Storage.setTheme === 'function') {
        QuizApp.Storage.setTheme(next);
      } else {
        try {
          localStorage.setItem('quiz_app_theme', next);
        } catch (e) {
          // Ignore storage access errors
        }
      }
      applyTheme(next);
    });
  }

  /* ------------------------------------------------------------------------
     Toast Notifications
     ------------------------------------------------------------------------ */

  function showToast(message, type) {
    const container = getEl('toast-container');
    if (!container) return;

    const kind =
      type === 'success' || type === 'error' || type === 'info' ? type : 'info';

    while (container.children.length >= 4) {
      container.removeChild(container.firstElementChild);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${kind}`;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

    const msgEl = document.createElement('span');
    msgEl.className = 'toast-message';
    msgEl.textContent = String(message || '');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.textContent = '×';

    let timerId = null;
    const removeToast = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    };

    closeBtn.addEventListener('click', removeToast);
    toast.appendChild(msgEl);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    timerId = setTimeout(removeToast, 3800);
  }

  /* ------------------------------------------------------------------------
     Confirm Modal
     ------------------------------------------------------------------------ */

  function closeConfirmModal(result) {
    const modal = getEl('confirm-modal');
    if (modal) {
      modal.classList.add('hidden');
    }
    const resolver = confirmResolver;
    confirmResolver = null;
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
      try {
        lastFocusedElement.focus();
      } catch (e) {
        // Ignore focus errors
      }
    }
    lastFocusedElement = null;
    if (resolver) {
      resolver(Boolean(result));
    }
  }

  function dismissConfirm() {
    const modal = getEl('confirm-modal');
    const isOpen = modal && !modal.classList.contains('hidden');
    if (confirmResolver !== null || isOpen) {
      closeConfirmModal(false);
    }
  }

  function getModalFocusables(modal) {
    if (!modal) return [];
    const selector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(modal.querySelectorAll(selector)).filter(
      (el) => el.offsetParent !== null
    );
  }

  function setupConfirmModal() {
    const modal = getEl('confirm-modal');
    const cancelBtn = getEl('confirm-modal-cancel');
    const confirmBtn = getEl('confirm-modal-confirm');
    const closeBtn = getEl('confirm-modal-close');
    if (!modal) return;

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => closeConfirmModal(false));
    }
    if (closeBtn) {
      closeBtn.addEventListener('click', () => closeConfirmModal(false));
    }
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => closeConfirmModal(true));
    }

    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeConfirmModal(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      const isOpen = !modal.classList.contains('hidden');
      if (confirmResolver === null && !isOpen) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        closeConfirmModal(false);
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getModalFocusables(modal);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !modal.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !modal.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  }

  function showConfirm(opts) {
    const modal = getEl('confirm-modal');
    const titleEl = getEl('confirm-modal-title');
    const msgEl = getEl('confirm-modal-message');
    const confirmBtn = getEl('confirm-modal-confirm');
    const cancelBtn = getEl('confirm-modal-cancel');

    if (!modal || !titleEl || !msgEl || !confirmBtn || !cancelBtn) {
      return Promise.resolve(false);
    }

    if (confirmResolver !== null) {
      closeConfirmModal(false);
    }

    const options = opts || {};
    titleEl.textContent = options.title ? String(options.title) : 'Xác nhận';
    msgEl.textContent = options.message ? String(options.message) : '';
    confirmBtn.textContent = options.confirmText
      ? String(options.confirmText)
      : 'Xác nhận';
    cancelBtn.textContent = options.cancelText
      ? String(options.cancelText)
      : 'Hủy';

    confirmBtn.classList.remove('btn-primary', 'btn-danger');
    confirmBtn.classList.add(options.danger ? 'btn-danger' : 'btn-primary');

    lastFocusedElement = document.activeElement;
    modal.classList.remove('hidden');

    return new Promise((resolve) => {
      confirmResolver = resolve;
      setTimeout(() => {
        confirmBtn.focus();
      }, 0);
    });
  }

  /* ------------------------------------------------------------------------
     Hash Router & View Lifecycle
     ------------------------------------------------------------------------ */

  function normalizeMode(rawMode) {
    if (typeof rawMode !== 'string') return null;
    const clean = rawMode.trim().toLowerCase();
    if (clean === 'sets' || clean === 'mock' || clean === 'chapter') {
      return clean;
    }
    return null;
  }

  function parseHash(rawHash) {
    const cleaned = String(rawHash || '').replace(/^#\/?/, '').trim();
    if (!cleaned || cleaned === 'home') {
      return { viewName: 'home', subjectCode: null, topic: null, step: null, mode: null };
    }

    const qIdx = cleaned.indexOf('?');
    const pathPart = qIdx === -1 ? cleaned : cleaned.slice(0, qIdx);
    const queryPart = qIdx === -1 ? '' : cleaned.slice(qIdx + 1);

    let topic = null;
    let step = null;
    let mode = null;
    if (queryPart) {
      try {
        const params = new URLSearchParams(queryPart);
        const t = params.get('topic');
        if (t && t.trim()) {
          topic = t.trim();
        }
        const st = params.get('step');
        if (st && (st.trim() === 'theory' || st.trim() === 'exercise')) {
          step = st.trim();
        }
        mode = normalizeMode(params.get('mode'));
      } catch (e) {
        // Ignore malformed query
      }
    }

    const slashIdx = pathPart.indexOf('/');
    const head = (slashIdx === -1 ? pathPart : pathPart.slice(0, slashIdx)).toLowerCase();
    const tail = slashIdx === -1 ? '' : pathPart.slice(slashIdx + 1).trim();

    if (head === 'admin') {
      return { viewName: 'admin', subjectCode: null, topic: null, step: null, mode: null };
    }

    if (head === 'subject' || head === 'theory' || head === 'study' || head === 'exam') {
      let decoded = tail;
      try {
        decoded = decodeURIComponent(tail);
      } catch (e) {
        // Keep raw tail if malformed encoding
      }
      if (head === 'theory' && step === 'exercise') {
        return {
          viewName: 'study',
          subjectCode: decoded || null,
          topic,
          step: null,
          mode: 'chapter',
        };
      }
      return { viewName: head, subjectCode: decoded || null, topic, step, mode };
    }

    return { viewName: 'home', subjectCode: null, topic: null, step: null, mode: null };
  }

  function buildHash(viewName, subjectCode, options) {
    if (viewName === 'admin') {
      return '#admin';
    }
    if (
      (viewName === 'subject' || viewName === 'theory' || viewName === 'study' || viewName === 'exam') &&
      subjectCode
    ) {
      let base = `#${viewName}/${encodeURIComponent(subjectCode)}`;
      const params = new URLSearchParams();
      if (options && typeof options.topic === 'string' && options.topic.trim()) {
        params.set('topic', options.topic.trim());
      }
      if (options) {
        const modeVal = normalizeMode(options.mode);
        if (modeVal) {
          params.set('mode', modeVal);
        }
      }
      if (viewName === 'theory' && options && (options.step === 'theory' || options.step === 'exercise')) {
        params.set('step', options.step);
      }
      const qs = params.toString();
      if (qs) {
        base += `?${qs}`;
      }
      return base;
    }
    return '#home';
  }

  function replaceHashSilently(targetHash) {
    if (window.location.hash === targetHash) return;
    try {
      window.history.replaceState(null, '', targetHash);
    } catch (e) {
      expectedHash = targetHash;
      window.location.hash = targetHash;
    }
  }

  function cleanupActiveView() {
    if (activeView && typeof activeView.cleanup === 'function') {
      try {
        activeView.cleanup();
      } catch (e) {
        // Ensure navigation proceeds even if cleanup throws
      }
    }
    activeView = null;
  }

  function clearAllViewsAndShow(targetViewName) {
    Object.keys(VIEW_IDS).forEach((name) => {
      const el = getEl(VIEW_IDS[name]);
      if (!el) return;
      if (name === targetViewName) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
        el.textContent = '';
      }
    });
  }

  function updateHeader(viewName, subjectName) {
    const backBtn = getEl('btn-back-home');
    const subtitleEl = getEl('header-subtitle');

    if (backBtn) {
      if (viewName === 'home') {
        backBtn.classList.add('hidden');
      } else {
        backBtn.classList.remove('hidden');
      }
    }

    if (subtitleEl) {
      if (viewName === 'admin') {
        subtitleEl.textContent = 'Trang Quản trị (Admin)';
      } else if (viewName === 'subject') {
        subtitleEl.textContent = subjectName
          ? `Môn học — ${subjectName}`
          : 'Trang môn học';
      } else if (viewName === 'theory') {
        subtitleEl.textContent = subjectName
          ? `Lý thuyết — ${subjectName}`
          : 'Học lý thuyết theo chương';
      } else if (viewName === 'study') {
        subtitleEl.textContent = subjectName
          ? `Luyện câu hỏi — ${subjectName}`
          : 'Chế độ Luyện tập';
      } else if (viewName === 'exam') {
        subtitleEl.textContent = subjectName
          ? `Ôn thi — ${subjectName}`
          : 'Chế độ Ôn thi';
      } else {
        subtitleEl.textContent = 'Danh sách môn học';
      }
    }
  }

  function renderLoadingState(container, message) {
    container.textContent = '';
    const box = document.createElement('div');
    box.className = 'loading-state';

    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');

    const text = document.createElement('p');
    text.className = 'text-secondary';
    text.textContent = message || 'Đang tải dữ liệu...';

    box.appendChild(spinner);
    box.appendChild(text);
    container.appendChild(box);
  }

  function renderErrorState(container, message, onRetry) {
    container.textContent = '';
    const box = document.createElement('div');
    box.className = 'error-banner';

    const title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent = 'Không thể tải dữ liệu';

    const msg = document.createElement('p');
    msg.className = 'text-secondary';
    msg.textContent =
      message ||
      'Đã xảy ra lỗi khi tải dữ liệu. Nếu bạn đang mở trực tiếp qua file://, hãy chạy qua máy chủ tĩnh (HTTP server).';

    const actions = document.createElement('div');
    actions.className = 'row-wrap';

    if (typeof onRetry === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-primary';
      retryBtn.textContent = 'Thử lại';
      retryBtn.addEventListener('click', onRetry);
      actions.appendChild(retryBtn);
    }

    const homeBtn = document.createElement('button');
    homeBtn.type = 'button';
    homeBtn.className = 'btn btn-outline';
    homeBtn.textContent = 'Về Trang chủ';
    homeBtn.addEventListener('click', () => navigate('home'));
    actions.appendChild(homeBtn);

    box.appendChild(title);
    box.appendChild(msg);
    box.appendChild(actions);
    container.appendChild(box);
  }

  function findSubjectByCode(subjects, code) {
    if (!Array.isArray(subjects) || !code) return null;
    const exact = subjects.find((s) => s && s.code === code);
    if (exact) return exact;
    const lower = String(code).toLowerCase();
    return (
      subjects.find((s) => s && String(s.code).toLowerCase() === lower) || null
    );
  }

  function normalizeNavigationTarget(viewName, options) {
    let normalizedView =
      viewName === 'admin' ||
      viewName === 'subject' ||
      viewName === 'theory' ||
      viewName === 'study' ||
      viewName === 'exam'
        ? viewName
        : 'home';
    let nextOptions = options ? Object.assign({}, options) : null;
    if (normalizedView === 'theory' && nextOptions && nextOptions.step === 'exercise') {
      normalizedView = 'study';
      delete nextOptions.step;
      nextOptions.mode = 'chapter';
    }
    if (nextOptions && nextOptions.mode) {
      const m = normalizeMode(nextOptions.mode);
      if (m) {
        nextOptions.mode = m;
      } else {
        delete nextOptions.mode;
      }
    }
    if (nextOptions && Object.keys(nextOptions).length === 0) {
      nextOptions = null;
    }
    return { viewName: normalizedView, options: nextOptions };
  }

  async function routeTo(viewName, subjectCode, options) {
    const token = ++navToken;
    dismissConfirm();
    cleanupActiveView();

    const target = normalizeNavigationTarget(viewName, options);
    const normalizedView = target.viewName;
    const normalizedOptions = target.options;

    clearAllViewsAndShow(normalizedView);
    updateHeader(normalizedView, '');

    const targetContainer = getEl(VIEW_IDS[normalizedView]);
    if (!targetContainer) return;

    if (normalizedView === 'admin') {
      const AdminView = QuizApp.AdminView;
      if (!AdminView || typeof AdminView.render !== 'function') {
        renderErrorState(
          targetContainer,
          'Mô-đun Trang Quản trị chưa sẵn sàng.'
        );
        return;
      }
      activeView = AdminView;
      targetContainer.textContent = '';
      try {
        await AdminView.render(targetContainer);
      } catch (err) {
        if (token !== navToken) return;
        renderErrorState(
          targetContainer,
          err && err.message ? err.message : 'Không thể tải trang Quản trị.',
          () => routeTo('admin', null)
        );
      }
      return;
    }

    if (normalizedView === 'home') {
      const HomeView = QuizApp.HomeView;
      if (!HomeView || typeof HomeView.render !== 'function') {
        renderErrorState(
          targetContainer,
          'Mô-đun Trang chủ chưa sẵn sàng.'
        );
        return;
      }
      activeView = HomeView;
      targetContainer.textContent = '';
      try {
        await HomeView.render(targetContainer);
        if (token === navToken && targetContainer.children.length === 0) {
          await HomeView.render(targetContainer);
        }
      } catch (err) {
        if (token !== navToken) return;
        renderErrorState(
          targetContainer,
          err && err.message ? err.message : 'Không thể tải danh sách môn học.',
          () => routeTo('home', null)
        );
      }
      return;
    }

    if (!subjectCode) {
      showToast('Không tìm thấy môn học', 'error');
      replaceHashSilently('#home');
      routeTo('home', null);
      return;
    }

    const DataLoader = QuizApp.DataLoader;
    if (!DataLoader || typeof DataLoader.loadSubjects !== 'function') {
      renderErrorState(
        targetContainer,
        'Mô-đun tải dữ liệu chưa sẵn sàng.'
      );
      return;
    }

    renderLoadingState(targetContainer, 'Đang tải thông tin môn học...');

    let subjects;
    try {
      subjects = await DataLoader.loadSubjects();
    } catch (err) {
      if (token !== navToken) return;
      renderErrorState(
        targetContainer,
        err && err.message
          ? err.message
          : 'Không thể tải danh mục môn học (data/subjects.json).',
        () => routeTo(normalizedView, subjectCode, normalizedOptions)
      );
      return;
    }

    if (token !== navToken) return;

    const subjectMeta = findSubjectByCode(subjects, subjectCode);
    if (!subjectMeta) {
      showToast('Không tìm thấy môn học', 'error');
      replaceHashSilently('#home');
      routeTo('home', null);
      return;
    }

    const canonicalHash = buildHash(normalizedView, subjectMeta.code, normalizedOptions);
    if (window.location.hash !== canonicalHash) {
      replaceHashSilently(canonicalHash);
    }

    updateHeader(normalizedView, subjectMeta.name);

    const viewObj =
      normalizedView === 'subject'
        ? QuizApp.SubjectView
        : normalizedView === 'theory'
          ? QuizApp.TheoryView
          : normalizedView === 'study'
            ? QuizApp.StudyView
            : QuizApp.ExamView;

    if (!viewObj || typeof viewObj.render !== 'function') {
      const label =
        normalizedView === 'subject'
          ? 'Trang môn học'
          : normalizedView === 'theory'
            ? 'Lý thuyết theo chương'
            : normalizedView === 'study'
              ? 'Học tập'
              : 'Ôn thi';
      renderErrorState(
        targetContainer,
        `Mô-đun ${label} chưa sẵn sàng.`
      );
      return;
    }

    activeView = viewObj;
    try {
      await viewObj.render(targetContainer, subjectMeta, normalizedOptions || null);
    } catch (err) {
      if (token !== navToken) return;
      renderErrorState(
        targetContainer,
        err && err.message ? err.message : 'Không thể hiển thị nội dung môn học.',
        () => routeTo(normalizedView, subjectMeta.code, normalizedOptions)
      );
    }
  }

  function navigate(viewName, subjectCode, options) {
    const target = normalizeNavigationTarget(viewName, options);
    const normalizedView = target.viewName;
    const normalizedOptions = target.options;
    const targetHash = buildHash(normalizedView, subjectCode, normalizedOptions);

    if (window.location.hash !== targetHash) {
      expectedHash = targetHash;
      window.location.hash = targetHash;
    } else {
      expectedHash = null;
    }

    routeTo(normalizedView, subjectCode || null, normalizedOptions || null);
  }

  function buildParsedOptions(parsed) {
    if (!parsed) return null;
    const opts = {};
    if (parsed.topic) opts.topic = parsed.topic;
    if (parsed.step) opts.step = parsed.step;
    if (parsed.mode) opts.mode = parsed.mode;
    return Object.keys(opts).length > 0 ? opts : null;
  }

  function handleHashChange() {
    const currentHash = window.location.hash || '#home';
    if (expectedHash !== null && currentHash === expectedHash) {
      expectedHash = null;
      return;
    }
    expectedHash = null;
    const parsed = parseHash(currentHash);
    routeTo(parsed.viewName, parsed.subjectCode, buildParsedOptions(parsed));
  }

  function init() {
    if (initialized) return;
    initialized = true;

    setupThemeToggle();
    setupConfirmModal();

    if (QuizApp.BgCustomizer && typeof QuizApp.BgCustomizer.init === 'function') {
      QuizApp.BgCustomizer.init();
    }

    const backBtn = getEl('btn-back-home');
    if (backBtn) {
      backBtn.addEventListener('click', () => navigate('home'));
    }

    const adminNavBtn = getEl('btn-admin-nav');
    if (adminNavBtn) {
      adminNavBtn.addEventListener('click', () => navigate('admin'));
    }

    window.addEventListener('hashchange', handleHashChange);

    if (!window.location.hash) {
      replaceHashSilently('#home');
    }

    const initial = parseHash(window.location.hash);
    routeTo(initial.viewName, initial.subjectCode, buildParsedOptions(initial));
  }

  QuizApp.App = {
    navigate,
    showToast,
    showConfirm,
    dismissConfirm,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
