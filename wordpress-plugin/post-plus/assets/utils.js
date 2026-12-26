(function () {
  'use strict';

  const PR = (window.PostPlus = {});
  PR.config = window.PostPlusConfig;

  const STATUS_LABELS = {
    publish: '已發佈',
    draft: '草稿',
    private: '私密',
    pending: '待審',
    future: '排程',
    password: '有密碼',
  };

  // Filter value for posts without any category or tag.
  PR.NO_TERM = 'none';

  PR.STATUS_ORDER = Object.keys(STATUS_LABELS);

  PR.statusLabel = (status) =>
    STATUS_LABELS[status] || PR.config.statusLabels[status] || status;

  // Password protection is not a post status, but it gets a group of its own.
  PR.groupOf = (item) => (item.isProtected ? 'password' : item.status);

  PR.typeOf = (item) => PR.config.types.find((type) => type.slug === item.type);

  // Strings are only ever added as text nodes, so titles cannot inject markup.
  PR.el = (tag, attributes = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (name.startsWith('on')) {
        node.addEventListener(name.slice(2), value);
      } else if (value === true) {
        node.setAttribute(name, '');
      } else if (value !== false && value !== null && value !== undefined) {
        node.setAttribute(name, value);
      }
    }
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  };

  /**
   * A draggable separator. onStep receives -1 or 1 from the arrow keys.
   */
  PR.createDivider = ({ direction, label, resizeRoot, onMove, onStep, onEnd }) => {
    const isRow = direction === 'row';
    const divider = PR.el('div', {
      class: `pr-divider ${isRow ? 'is-row' : 'is-column'}`,
      role: 'separator',
      tabindex: '0',
      'aria-orientation': isRow ? 'vertical' : 'horizontal',
      'aria-label': label,
    });
    divider.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      divider.setPointerCapture(event.pointerId);
      resizeRoot.classList.add('is-resizing');
    });
    divider.addEventListener('pointermove', (event) => {
      if (divider.hasPointerCapture(event.pointerId)) {
        onMove(event);
      }
    });
    divider.addEventListener('lostpointercapture', () => {
      resizeRoot.classList.remove('is-resizing');
      onEnd();
    });
    divider.addEventListener('keydown', (event) => {
      const steps = isRow ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
      if (steps[event.key]) {
        event.preventDefault();
        onStep(steps[event.key]);
        onEnd();
      }
    });
    return divider;
  };

  PR.errorMessage = (error) => (error && error.message) || '發生未知錯誤';

  // Returns null for anything that is not an http(s) URL.
  PR.httpUrl = (value) => {
    try {
      const url = new URL(value, PR.config.homeUrl);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch (error) {
      return null;
    }
  };

  PR.editUrl = (item) => {
    const url = new URL(PR.config.editUrl, window.location.href);
    url.searchParams.set('post', item.id);
    url.searchParams.set('action', 'edit');
    return url.href;
  };

  PR.frontUrl = (item) => {
    const type = PR.typeOf(item);
    const url = type && type.viewable && item.link ? PR.httpUrl(item.link) : null;
    if (!url) {
      return null;
    }
    if (item.status !== 'publish' && item.status !== 'private') {
      url.searchParams.set('preview', 'true');
    }
    return url.href;
  };
})();
