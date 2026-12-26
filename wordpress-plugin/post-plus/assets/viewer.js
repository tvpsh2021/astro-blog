(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  const LAZY_SRC_ATTRIBUTES = ['data-src', 'data-lazy-src', 'data-original'];
  const LAZY_SRCSET_ATTRIBUTES = ['data-srcset', 'data-lazy-srcset'];
  const BLOCKED_LINK_PROTOCOLS = new Set(['javascript:', 'data:', 'vbscript:', 'blob:']);

  const escapeAttribute = (value) =>
    value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  // Lazy loading plugins swap in the real URL with JavaScript, which never
  // runs in the sandbox, so it is done here instead.
  function restoreLazyMedia(doc) {
    doc.querySelectorAll('img, source, iframe, video').forEach((node) => {
      const src = node.getAttribute('src') || '';
      const isPlaceholder =
        !src || src.startsWith('data:') || src === 'about:blank' || /lazy/i.test(node.className);
      if (!isPlaceholder) {
        return;
      }
      const srcName = LAZY_SRC_ATTRIBUTES.find((name) => node.getAttribute(name));
      const srcsetName = LAZY_SRCSET_ATTRIBUTES.find((name) => node.getAttribute(name));
      if (srcName) {
        node.setAttribute('src', node.getAttribute(srcName));
      }
      if (srcsetName) {
        node.setAttribute('srcset', node.getAttribute(srcsetName));
      }
      // The noscript fallback would now show the same image twice.
      const fallback = node.nextElementSibling;
      if ((srcName || srcsetName) && fallback && fallback.localName === 'noscript') {
        fallback.remove();
      }
    });
  }

  function embedTarget(value) {
    const url = PR.httpUrl(value);
    if (!url) {
      return null;
    }
    const video = url.pathname.match(/^\/embed\/([\w-]+)/);
    if (video && video[1] !== 'videoseries' && /(^|\.)youtube(-nocookie)?\.com$/.test(url.hostname)) {
      return `https://www.youtube.com/watch?v=${video[1]}`;
    }
    return url.href;
  }

  // Embeds inherit the sandbox and mostly need scripts, so link to them.
  function replaceEmbeds(doc) {
    doc.querySelectorAll('iframe, object, embed').forEach((node) => {
      const previous = node.previousElementSibling;
      if (
        node.classList.contains('wp-embedded-content') &&
        previous &&
        previous.classList.contains('wp-embedded-content')
      ) {
        node.remove();
        return;
      }
      const source = node.getAttribute('src') || node.getAttribute('data');
      const target = source && embedTarget(source);
      if (!target) {
        return;
      }
      const link = doc.createElement('a');
      link.href = target;
      link.className = 'pr-embed';
      link.textContent = `嵌入內容：${target}`;
      node.replaceWith(link);
    });
  }

  function rewriteLinks(doc, baseUrl) {
    doc.querySelectorAll('a, area').forEach((link) => {
      const name = link.hasAttribute('href') ? 'href' : 'xlink:href';
      const href = (link.getAttribute(name) || '').trim();
      if (!href) {
        return;
      }
      if (href.startsWith('#')) {
        // <base> would otherwise resolve this to the public page.
        link.setAttribute(name, `about:srcdoc${href}`);
        link.setAttribute('target', '_self');
        return;
      }
      let protocol = null;
      try {
        protocol = new URL(href, baseUrl).protocol;
      } catch (error) {
        // An invalid URL is not navigable; treated like a blocked one below.
      }
      if (!protocol || BLOCKED_LINK_PROTOCOLS.has(protocol)) {
        link.removeAttribute(name);
        return;
      }
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener');
    });
  }

  // Accordions and tabs hide panels until a script opens them.
  function revealHiddenContent(doc) {
    doc.querySelectorAll('[hidden]').forEach((node) => node.removeAttribute('hidden'));
    doc.querySelectorAll('[inert]').forEach((node) => node.removeAttribute('inert'));
    doc.querySelectorAll('details').forEach((node) => node.setAttribute('open', ''));
  }

  function buildDocument(html, item) {
    const base = PR.httpUrl(item.link);
    const baseUrl = base ? base.href : PR.config.homeUrl;

    // DOMParser documents are inert: nothing loads or runs while editing.
    // The explicit <body> keeps leading <style> elements out of <head>.
    const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, 'text/html');
    doc.querySelectorAll('script, base, meta').forEach((node) => node.remove());
    restoreLazyMedia(doc);
    replaceEmbeds(doc);
    rewriteLinks(doc, baseUrl);
    revealHiddenContent(doc);

    const styles = PR.config.contentStyles
      .map((url) => `<link rel="stylesheet" href="${escapeAttribute(url)}">`)
      .join('');
    const css = PR.config.contentCss.replace(/<\/style/gi, '');
    return (
      '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width">' +
      `<base href="${escapeAttribute(baseUrl)}" target="_blank">` +
      `<style>${css}</style>${styles}</head>` +
      `<body class="pr-content">${doc.body.innerHTML}</body></html>`
    );
  }

  const externalLink = (href, label) =>
    el('a', { class: 'button', href, target: '_blank', rel: 'noopener' }, label);

  /**
   * One pane per tab. Panes stay in the DOM while hidden, because removing an
   * iframe reloads it and loses its scroll position.
   */
  PR.createPane = (initialItem, initialCallbacks) => {
    let item = initialItem;
    // Replaced when the pane moves to another group.
    let callbacks = initialCallbacks;
    let mode = 'content';
    let isActive = false;
    let destroyed = false;
    let contentFrame = null;
    let previewFrame = null;
    let needsContent = true;
    let needsPreview = true;
    let needsSource = true;
    let loadId = 0;
    let headerId = 0;

    const header = el('header', { class: 'pr-header' });
    const contentView = el('div', { class: 'pr-view' });
    const previewView = el('div', { class: 'pr-view' });
    const editor = PR.createEditor({
      getItem: () => item,
      onDirtyChange: reportState,
      onSaved: (post) => {
        needsContent = true;
        needsPreview = true;
        if (!destroyed) {
          updateItem(post.item);
          loadIfNeeded();
        }
        callbacks.onSaved(pane);
      },
    });
    const editView = el('div', { class: 'pr-view' }, editor.element);
    const modeButtons = {
      content: el('button', { type: 'button', class: 'button', onclick: () => setMode('content') }, '內文'),
      preview: el('button', { type: 'button', class: 'button', onclick: () => setMode('preview') }, '前台預覽'),
      edit: el(
        'button',
        { type: 'button', class: 'button pr-edit-button', onclick: () => setMode('edit') },
        el('span', { class: 'dashicons dashicons-edit', 'aria-hidden': 'true' }),
        '編輯'
      ),
    };
    const modeSwitch = el(
      'div',
      { class: 'button-group', role: 'group', 'aria-label': '顯示模式' },
      modeButtons.content,
      modeButtons.preview,
      PR.typeOf(item).hasEditor ? modeButtons.edit : null
    );
    const element = el(
      'section',
      { class: 'pr-pane' },
      header,
      el('div', { class: 'pr-views' }, contentView, previewView, editView)
    );

    function renderHeader() {
      const id = (headerId += 1);
      const author = el('span', {}, item.author ? '作者載入中…' : '無作者');
      const frontUrl = PR.frontUrl(item);
      header.replaceChildren(
        el('h2', { class: 'pr-title' }, item.title),
        el(
          'div',
          { class: 'pr-meta' },
          el('span', { class: 'pr-badge' }, PR.statusLabel(item.status)),
          item.isProtected ? el('span', { class: 'pr-badge' }, '有密碼') : null,
          el('span', {}, item.date ? item.date.replace('T', ' ').slice(0, 16) : '無日期'),
          author,
          el(
            'span',
            { class: 'pr-actions' },
            modeSwitch,
            externalLink(PR.editUrl(item), 'WordPress 編輯器'),
            frontUrl ? externalLink(frontUrl, '前台開啟') : null
          )
        )
      );
      if (item.author) {
        PR.fetchAuthorName(item.author).then(
          (name) => {
            if (id === headerId) {
              author.textContent = name;
            }
          },
          () => {
            // The name is decorative; the ID is enough when it is unavailable.
            if (id === headerId) {
              author.textContent = `作者 #${item.author}`;
            }
          }
        );
      }
    }

    const message = (...children) => el('div', { class: 'pr-message' }, ...children);

    async function loadContent() {
      const id = (loadId += 1);
      let scrollY = 0;
      if (contentFrame && contentFrame.contentWindow) {
        scrollY = contentFrame.contentWindow.scrollY;
      }
      needsContent = false;
      contentFrame = null;
      contentView.replaceChildren(message('內文載入中…'));

      try {
        const post = await PR.fetchPost(item);
        if (id !== loadId || destroyed) {
          return;
        }
        updateItem(post.item);
        if (post.html === null) {
          contentView.replaceChildren(message('這個文章類型沒有內文欄位。'));
          return;
        }
        if (!post.html.trim()) {
          contentView.replaceChildren(message('這篇文章沒有內文。'));
          return;
        }

        // allow-same-origin lets this page read the scroll position. It must
        // never be combined with allow-scripts, which would undo the sandbox.
        const frame = el('iframe', {
          class: 'pr-frame',
          title: `內文：${item.title}`,
          sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox',
        });
        if (scrollY) {
          frame.addEventListener('load', () => frame.contentWindow.scrollTo(0, scrollY), { once: true });
        }
        frame.srcdoc = buildDocument(post.html, item);
        contentFrame = frame;
        contentView.replaceChildren(frame);
      } catch (error) {
        if (id !== loadId || destroyed) {
          return;
        }
        contentView.replaceChildren(
          message(
            el('p', { role: 'alert' }, `內文載入失敗：${PR.errorMessage(error)}`),
            el('button', { type: 'button', class: 'button', onclick: loadContent }, '重試')
          )
        );
      }
    }

    function loadPreview() {
      needsPreview = false;
      previewFrame = null;
      const url = PR.frontUrl(item);
      if (!url) {
        previewView.replaceChildren(message('這個文章類型沒有前台頁面。'));
        return;
      }

      const hint = el(
        'p',
        { class: 'pr-preview-hint' },
        '畫面空白或無法顯示時，可能是網站禁止嵌入，請改用「前台開啟」。'
      );
      const frame = el('iframe', { class: 'pr-frame', title: `前台預覽：${item.title}`, src: url });
      frame.addEventListener('load', () => {
        // A same-origin page that cannot be read was replaced by an error page.
        const isSameOrigin = new URL(url).origin === window.location.origin;
        if (isSameOrigin && !frame.contentDocument) {
          hint.classList.add('is-blocked');
          hint.textContent = '網站禁止在框架中顯示這個頁面，請改用「前台開啟」。';
        }
      });
      previewFrame = frame;
      previewView.replaceChildren(hint, frame);
    }

    function loadIfNeeded() {
      if (!isActive) {
        return;
      }
      if (mode === 'content' && needsContent) {
        loadContent();
      } else if (mode === 'preview' && needsPreview) {
        loadPreview();
      } else if (mode === 'edit' && needsSource) {
        needsSource = false;
        editor.load(true);
      }
    }

    function reportState() {
      callbacks.onStateChange({ isEditing: mode === 'edit', isDirty: editor.isDirty() });
    }

    function setMode(value) {
      mode = value;
      contentView.classList.toggle('is-active', mode === 'content');
      previewView.classList.toggle('is-active', mode === 'preview');
      editView.classList.toggle('is-active', mode === 'edit');
      element.classList.toggle('is-editing', mode === 'edit');
      for (const [name, button] of Object.entries(modeButtons)) {
        button.classList.toggle('active', name === mode);
        button.setAttribute('aria-pressed', String(name === mode));
      }
      reportState();
      if (mode === 'edit') {
        callbacks.onEditStart();
        editor.focus();
      }
      loadIfNeeded();
    }

    function updateItem(value) {
      const linkChanged = PR.frontUrl(value) !== PR.frontUrl(item);
      item = value;
      renderHeader();
      if (linkChanged && previewFrame) {
        needsPreview = true;
        loadIfNeeded();
      }
    }

    const pane = {
      element,
      updateItem,
      hasUnsavedChanges: editor.isDirty,
      setActive(value) {
        isActive = value;
        element.classList.toggle('is-active', value);
        loadIfNeeded();
      },
      // Inactive panes reload the next time they are shown.
      markStale() {
        needsContent = true;
        needsPreview = true;
        // Unsaved text is kept; saving it checks for conflicts.
        if (!editor.isBusy()) {
          needsSource = true;
        }
        loadIfNeeded();
      },
      // Moves the live pane, so unsaved text is carried over.
      moveTo(container, newCallbacks) {
        callbacks = newCallbacks;
        if (typeof container.moveBefore === 'function') {
          container.moveBefore(element, null);
        } else {
          // Without moveBefore() the browser reloads the iframes.
          const frame = contentFrame;
          const scrollY = frame && frame.contentWindow ? frame.contentWindow.scrollY : 0;
          container.append(element);
          if (scrollY) {
            frame.addEventListener('load', () => frame.contentWindow.scrollTo(0, scrollY), {
              once: true,
            });
          }
        }
        reportState();
      },
      destroy() {
        destroyed = true;
        element.remove();
      },
    };

    renderHeader();
    setMode('content');
    return pane;
  };
})();
