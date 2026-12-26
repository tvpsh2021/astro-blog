(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  // Above this, search results stay collapsed to avoid building a huge DOM.
  const AUTO_EXPAND_LIMIT = 200;

  const yearOf = (item) => item.date.slice(0, 4);

  function groupByYear(items) {
    const groups = new Map();
    for (const item of items) {
      const year = yearOf(item);
      if (!groups.has(year)) {
        groups.set(year, []);
      }
      groups.get(year).push(item);
    }
    return groups;
  }

  /**
   * Lists posts under one level of years. Everything else is a filter.
   */
  PR.createTree = ({ container, getStore, onOpen }) => {
    // Only years the user toggled; the others follow the default below.
    const expansion = new Map();
    // Kept apart from the above, so clearing a search restores the tree.
    const searchExpansion = new Map();
    // terms maps a taxonomy name to the selected term ID.
    const filter = { type: '', status: '', terms: {} };
    let query = '';
    let descending = true;
    let expandMatches = false;
    let firstYear = null;
    let currentId = null;

    const matches = (item) =>
      (!filter.type || item.type === filter.type) &&
      (!filter.status || PR.groupOf(item) === filter.status) &&
      getStore().taxonomies.every((state) => {
        const value = filter.terms[state.taxonomy.name];
        return !value || getStore().hasTerm(item, state, value);
      }) &&
      (!query || item.title.toLowerCase().includes(query));

    function compareItems(a, b) {
      const result = a.date.localeCompare(b.date) || a.id - b.id;
      return descending ? -result : result;
    }

    const activeExpansion = () => (query ? searchExpansion : expansion);

    function isExpanded(year) {
      const chosen = activeExpansion().get(year);
      if (chosen !== undefined) {
        return chosen;
      }
      return query ? expandMatches : year === firstYear;
    }

    // Rows are built only while the year is expanded.
    function yearNode(year, items) {
      const node = el('li');
      const button = el(
        'button',
        { type: 'button', class: 'pr-node pr-year', 'data-key': `year:${year}` },
        el('span', { class: 'pr-arrow', 'aria-hidden': 'true' }),
        el('span', { class: 'pr-node-label' }, year ? `${year} 年` : '無日期'),
        el('span', { class: 'pr-count' }, String(items.length))
      );
      let list = null;

      const update = () => {
        const open = isExpanded(year);
        button.setAttribute('aria-expanded', String(open));
        if (open && !list) {
          list = el('ul', {}, ...items.sort(compareItems).map(leaf));
          button.after(list);
        } else if (!open && list) {
          list.remove();
          list = null;
        }
      };
      button.addEventListener('click', () => {
        activeExpansion().set(year, !isExpanded(year));
        update();
      });

      node.append(button);
      update();
      return node;
    }

    // Published posts are the norm, so only exceptions are labelled.
    function badges(item) {
      const labels = [];
      if (!filter.type && item.type !== 'post') {
        labels.push(PR.typeOf(item).label);
      }
      if (item.isProtected && filter.status !== 'password') {
        labels.push(PR.statusLabel('password'));
      }
      if (item.status !== 'publish' && filter.status !== item.status) {
        labels.push(PR.statusLabel(item.status));
      }
      return labels.map((label) => el('span', { class: 'pr-badge' }, label));
    }

    function leaf(item) {
      const date = item.date.slice(0, 10);
      return el(
        'li',
        {},
        el(
          'button',
          {
            type: 'button',
            class: 'pr-node pr-leaf',
            'data-key': `post:${item.id}`,
            'aria-current': item.id === currentId ? 'true' : null,
            title: `${item.title}\n${date || '無日期'}`,
            // detail counts consecutive clicks, so a double click keeps the tab.
            onclick: (event) => onOpen(item, event.detail >= 2),
          },
          date ? el('time', { class: 'pr-date', datetime: date }, date.slice(5)) : null,
          el('span', { class: 'pr-node-label' }, item.title),
          ...badges(item)
        )
      );
    }

    function errorNode(subject, error, onRetry) {
      return el(
        'div',
        { class: 'pr-type-error', role: 'alert' },
        `${subject}載入失敗：${PR.errorMessage(error)} `,
        el('button', { type: 'button', class: 'button button-small', onclick: onRetry }, '重試')
      );
    }

    function errorNodes(store) {
      const types = store.types
        .filter((state) => state.error)
        .map((state) =>
          errorNode(
            `「${state.type.label}」${state.items.size ? '有部分文章' : ''}`,
            state.error,
            () => store.retry(state)
          )
        );
      const taxonomies = store.taxonomies
        .filter((state) => state.error)
        .map((state) =>
          errorNode(`${state.taxonomy.label}名稱`, state.error, () => store.retryTerms(state))
        );
      return [...types, ...taxonomies];
    }

    function findByKey(key) {
      return container.querySelector(`[data-key="${CSS.escape(key)}"]`);
    }

    function render() {
      const store = getStore();
      const focused = container.contains(document.activeElement)
        ? document.activeElement.dataset.key
        : null;
      const { scrollTop } = container;

      const items = [...store.byId.values()].filter(matches);
      expandMatches = items.length <= AUTO_EXPAND_LIMIT;
      const years = [...groupByYear(items)].sort(([a], [b]) =>
        descending ? b.localeCompare(a) : a.localeCompare(b)
      );
      firstYear = years.length ? years[0][0] : null;

      container.replaceChildren(
        ...errorNodes(store),
        el('ul', { class: 'pr-tree' }, ...years.map(([year, group]) => yearNode(year, group)))
      );
      if (!items.length) {
        container.append(
          el(
            'p',
            { class: 'pr-tree-empty' },
            store.isLoading() ? '目前還沒有符合的文章，清單仍在載入…' : '沒有符合的文章'
          )
        );
      }

      container.scrollTop = scrollTop;
      const target = focused && findByKey(focused);
      if (target) {
        target.focus({ preventScroll: true });
      }
    }

    function setCurrent(id) {
      currentId = id;
      const item = id && getStore().byId.get(id);
      if (item && matches(item) && !isExpanded(yearOf(item))) {
        activeExpansion().set(yearOf(item), true);
        render();
      }

      container.querySelectorAll('[aria-current]').forEach((node) => {
        node.removeAttribute('aria-current');
      });
      const node = id && findByKey(`post:${id}`);
      if (node) {
        node.setAttribute('aria-current', 'true');
        node.scrollIntoView({ block: 'nearest' });
      }
    }

    function renderFromTop() {
      render();
      container.scrollTop = 0;
    }

    return {
      render,
      setCurrent,
      setQuery(value) {
        query = value.trim().toLowerCase();
        searchExpansion.clear();
        renderFromTop();
      },
      setFilter(value) {
        Object.assign(filter, value);
        renderFromTop();
      },
      setDescending(value) {
        descending = value;
        renderFromTop();
      },
    };
  };
})();
