(() => {
  'use strict';

  const root = document.documentElement;

  /* ------------------------------------------------------------------------
     1. Theme Toggle
     ------------------------------------------------------------------------ */
  const themeToggle = document.getElementById('theme-toggle');

  function getActiveTheme() {
    const attr = root.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme, persist = false) {
    root.setAttribute('data-theme', theme);
    if (persist) {
      try {
        localStorage.setItem('theme', theme);
      } catch {
        // Ignore storage errors (private mode, disabled storage)
      }
    }
    if (themeToggle) {
      const isDark = theme === 'dark';
      themeToggle.setAttribute('aria-pressed', String(isDark));
      themeToggle.setAttribute(
        'aria-label',
        isDark ? 'Switch to light theme' : 'Switch to dark theme'
      );
      themeToggle.setAttribute(
        'title',
        isDark ? 'Switch to light theme' : 'Switch to dark theme'
      );
    }
    syncGiscusTheme(theme);
  }

  /* ------------------------------------------------------------------------
     1b. Giscus Comments Loader & Theme Sync
     ------------------------------------------------------------------------ */
  const giscusWrap = document.querySelector('.giscus-wrap');

  function getGiscusTheme(theme) {
    if (!giscusWrap) return theme === 'dark' ? 'dark' : 'light';
    return theme === 'dark'
      ? (giscusWrap.dataset.themeDark || 'dark')
      : (giscusWrap.dataset.themeLight || 'light');
  }

  function syncGiscusTheme(theme) {
    const iframe = document.querySelector('iframe.giscus-frame');
    if (!iframe || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      { giscus: { setConfig: { theme: getGiscusTheme(theme) } } },
      'https://giscus.app'
    );
  }

  if (giscusWrap) {
    const script = document.createElement('script');
    script.src = 'https://giscus.app/client.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.setAttribute('data-repo', giscusWrap.dataset.repo || '');
    script.setAttribute('data-repo-id', giscusWrap.dataset.repoId || '');
    script.setAttribute('data-category', giscusWrap.dataset.category || '');
    script.setAttribute('data-category-id', giscusWrap.dataset.categoryId || '');
    script.setAttribute('data-mapping', giscusWrap.dataset.mapping || 'pathname');
    script.setAttribute('data-strict', giscusWrap.dataset.strict || '0');
    script.setAttribute('data-reactions-enabled', giscusWrap.dataset.reactionsEnabled || '1');
    script.setAttribute('data-emit-metadata', giscusWrap.dataset.emitMetadata || '0');
    script.setAttribute('data-input-position', giscusWrap.dataset.inputPosition || 'top');
    script.setAttribute('data-theme', getGiscusTheme(getActiveTheme()));
    script.setAttribute('data-lang', giscusWrap.dataset.lang || 'en');
    script.setAttribute('data-loading', 'lazy');
    giscusWrap.appendChild(script);

    let syncedOnReady = false;
    window.addEventListener('message', (event) => {
      if (event.origin !== 'https://giscus.app' || syncedOnReady) return;
      if (event.data && typeof event.data === 'object' && 'giscus' in event.data) {
        syncedOnReady = true;
        syncGiscusTheme(getActiveTheme());
      }
    });
  }

  if (themeToggle) {
    applyTheme(getActiveTheme(), false);
    themeToggle.addEventListener('click', () => {
      const next = getActiveTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next, true);
    });
  }

  /* ------------------------------------------------------------------------
     2. Mobile Menu Toggle
     ------------------------------------------------------------------------ */
  const menuToggle = document.getElementById('menu-toggle');
  const mobileNav = document.querySelector('.mobile-nav');

  function setMenuOpen(open) {
    if (!menuToggle || !mobileNav) return;
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    mobileNav.classList.toggle('is-open', open);
    if (open) {
      mobileNav.removeAttribute('hidden');
    } else {
      mobileNav.setAttribute('hidden', '');
    }
  }

  if (menuToggle && mobileNav) {
    const initiallyOpen = menuToggle.getAttribute('aria-expanded') === 'true';
    setMenuOpen(initiallyOpen);

    menuToggle.addEventListener('click', () => {
      const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
      setMenuOpen(!isOpen);
    });

    mobileNav.addEventListener('click', (event) => {
      if (event.target.closest('a')) {
        setMenuOpen(false);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenuOpen(false);
        menuToggle.focus();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 640 && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenuOpen(false);
      }
    });
  }

  /* ------------------------------------------------------------------------
     3. Instant Client-Side Archive Filter
     ------------------------------------------------------------------------ */
  const searchInput = document.getElementById('post-search');
  if (searchInput) {
    const items = Array.from(document.querySelectorAll('.post-item[data-search]'));
    const yearGroups = Array.from(document.querySelectorAll('.archive-year'));
    let emptyState = document.getElementById('search-empty') || document.querySelector('.archive-empty');

    if (!emptyState && yearGroups.length > 0) {
      emptyState = document.createElement('p');
      emptyState.id = 'search-empty';
      emptyState.className = 'archive-empty';
      emptyState.textContent = 'No articles match your search.';
      emptyState.setAttribute('role', 'status');
      emptyState.setAttribute('aria-live', 'polite');
      emptyState.hidden = true;
      yearGroups[yearGroups.length - 1].after(emptyState);
    }

    const filterPosts = () => {
      const query = searchInput.value.trim().toLowerCase();
      let visibleTotal = 0;

      for (const item of items) {
        const haystack = (item.getAttribute('data-search') || '').toLowerCase();
        const match = !query || haystack.includes(query);
        item.hidden = !match;
        if (match) visibleTotal += 1;
      }

      for (const group of yearGroups) {
        const hasVisible = Boolean(group.querySelector('.post-item[data-search]:not([hidden])'));
        group.hidden = !hasVisible;
      }

      if (emptyState) {
        emptyState.hidden = visibleTotal > 0;
        if (visibleTotal === 0) {
          emptyState.textContent = `No articles match "${searchInput.value.trim()}".`;
        }
      }
    };

    searchInput.addEventListener('input', filterPosts);
    searchInput.addEventListener('search', filterPosts);
    if (searchInput.value) filterPosts();
  }

  /* ------------------------------------------------------------------------
     4. Responsive Table Wrappers in Prose
     ------------------------------------------------------------------------ */
  for (const table of document.querySelectorAll('.prose table')) {
    if (table.closest('.table-wrap') || table.closest('.lntable')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);
  }

  /* ------------------------------------------------------------------------
     5. Code Block Copy-to-Clipboard Buttons
     ------------------------------------------------------------------------ */
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
  }

  const codeBlocks = document.querySelectorAll('.prose pre');
  for (const pre of codeBlocks) {
    if (pre.closest('.lntd') && pre.querySelector('.lnt')) continue;

    let host = pre.closest('.highlight');
    if (!host) {
      host = document.createElement('div');
      host.className = 'code-block';
      pre.parentNode.insertBefore(host, pre);
      host.appendChild(pre);
    }

    if (host.querySelector('.code-copy-btn')) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy-btn';
    btn.textContent = 'Copy';
    btn.setAttribute('aria-label', 'Copy code to clipboard');

    let resetTimer;
    btn.addEventListener('click', async () => {
      const code = pre.querySelector('code');
      const text = (code ? code.textContent : pre.textContent) || '';
      try {
        await copyText(text);
        btn.textContent = 'Copied';
        btn.classList.add('is-copied');
        clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          btn.textContent = 'Copy';
          btn.classList.remove('is-copied');
        }, 1600);
      } catch {
        btn.textContent = 'Failed';
        clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          btn.textContent = 'Copy';
        }, 1600);
      }
    });

    host.appendChild(btn);
  }
})();
