(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  const RENDER_INTERVAL_MS = 200;
  const SEARCH_DELAY_MS = 200;
  const MIN_PANE_WIDTH = 200;
  const KEYBOARD_RESIZE_STEP = 24;

  const root = document.getElementById('post-plus');

  const search = el('input', {
    type: 'search',
    class: 'pr-search',
    placeholder: '搜尋標題',
    'aria-label': '搜尋標題',
  });
  const refreshButton = el(
    'button',
    { type: 'button', class: 'button', title: '重新整理', 'aria-label': '重新整理' },
    el('span', { class: 'dashicons dashicons-update', 'aria-hidden': 'true' })
  );
  const typeFilter = el('select', { 'aria-label': '文章類型' });
  const statusFilter = el('select', { 'aria-label': '狀態' });
  const termFilters = PR.config.taxonomies.map(({ name, label }) => ({
    name,
    label,
    select: el('select', { 'aria-label': label }),
  }));
  const orderSelect = el(
    'select',
    { 'aria-label': '日期排序' },
    el('option', { value: 'desc' }, '新到舊'),
    el('option', { value: 'asc' }, '舊到新')
  );
  const progressText = el('span', {});
  const progressBar = el('progress', { 'aria-label': '清單載入進度' });
  const treeContainer = el('div', { class: 'pr-tree-scroll' });
  const sidebar = el(
    'aside',
    { class: 'pr-sidebar', 'aria-label': '文章清單' },
    el('div', { class: 'pr-toolbar' }, search, refreshButton),
    el('div', { class: 'pr-filters' }, typeFilter, statusFilter, ...termFilters.map(({ select }) => select)),
    el(
      'div',
      { class: 'pr-progress' },
      el('div', { class: 'pr-summary' }, progressText, orderSelect),
      progressBar
    ),
    treeContainer
  );

  if (PR.config.unsupportedTypes.length) {
    const names = PR.config.unsupportedTypes.map(
      (type) => `${type.label}（${type.slug}，${type.reason}）`
    );
    sidebar.append(
      el(
        'details',
        { class: 'pr-unsupported' },
        el('summary', {}, `有 ${names.length} 個文章類型無法列出`),
        el('ul', {}, ...names.map((name) => el('li', {}, name)))
      )
    );
  }

  const divider = PR.createDivider({
    direction: 'row',
    label: '調整欄寬',
    resizeRoot: root,
    onMove: (event) => resizeSidebar(event.clientX - root.getBoundingClientRect().left),
    onStep: (step) => resizeSidebar(sidebar.offsetWidth + step * KEYBOARD_RESIZE_STEP),
    onEnd: () => {},
  });
  const main = el('main', { class: 'pr-main' });
  root.replaceChildren(sidebar, divider, main);

  let renderTimer = null;
  const store = PR.createStore(() => {
    // Many pages can finish close together, so renders are batched.
    if (renderTimer === null) {
      renderTimer = window.setTimeout(() => {
        renderTimer = null;
        renderList();
      }, RENDER_INTERVAL_MS);
    }
  });
  const getStore = () => store;

  const tree = PR.createTree({
    container: treeContainer,
    getStore,
    onOpen: (item, shouldKeep) => workspace.open(item, shouldKeep),
  });
  const workspace = PR.createWorkspace({
    container: main,
    resizeRoot: root,
    getStore,
    onCurrentChange: (id) => tree.setCurrent(id),
  });

  // Leaves the select alone when nothing changed, so an open menu stays open.
  function setOptions(select, options) {
    const signature = JSON.stringify(options);
    if (select.dataset.signature === signature) {
      return;
    }
    const { value } = select;
    select.replaceChildren(...options.map(([key, label]) => el('option', { value: key }, label)));
    select.value = value;
    select.dataset.signature = signature;
  }

  // Parents come before their children, which are indented.
  function termOptions(state, counts) {
    const nameOf = (id) => (state.terms.has(id) ? state.terms.get(id).name : `#${id}`);
    const children = new Map();
    for (const id of counts.keys()) {
      const parent = state.terms.has(id) ? state.terms.get(id).parent : 0;
      const key = counts.has(parent) ? parent : 0;
      children.set(key, [...(children.get(key) || []), id]);
    }
    const visit = (parent, depth) =>
      (children.get(parent) || [])
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh-Hant'))
        .flatMap((id) => [
          [String(id), `${'— '.repeat(depth)}${nameOf(id)} (${counts.get(id)})`],
          ...visit(id, depth + 1),
        ]);
    return visit(0, 0);
  }

  // Each filter counts the posts left by the ones before it. A selected value
  // stays listed at zero, so a filter never resets by itself.
  function renderFilters() {
    let items = [...store.byId.values()];
    setOptions(typeFilter, [
      ['', `全部類型 (${items.length})`],
      ...store.types.map(({ type, items: own }) => [type.slug, `${type.label} (${own.size})`]),
    ]);
    if (typeFilter.value) {
      items = items.filter((item) => item.type === typeFilter.value);
    }

    const counts = new Map(statusFilter.value ? [[statusFilter.value, 0]] : []);
    for (const item of items) {
      const status = PR.groupOf(item);
      counts.set(status, (counts.get(status) || 0) + 1);
    }
    const known = PR.STATUS_ORDER.filter((status) => counts.has(status));
    const custom = [...counts.keys()].filter((status) => !PR.STATUS_ORDER.includes(status)).sort();
    setOptions(statusFilter, [
      ['', `全部狀態 (${items.length})`],
      ...[...known, ...custom].map((status) => [
        status,
        `${PR.statusLabel(status)} (${counts.get(status)})`,
      ]),
    ]);
    if (statusFilter.value) {
      items = items.filter((item) => PR.groupOf(item) === statusFilter.value);
    }

    termFilters.forEach(({ label, select }, index) => {
      const state = store.taxonomies[index];
      const { value } = select;
      const termCounts = new Map(value && value !== PR.NO_TERM ? [[Number(value), 0]] : []);
      let withoutTerms = 0;
      for (const item of items) {
        const ids = store.termIds(item, state);
        ids.forEach((id) => termCounts.set(id, (termCounts.get(id) || 0) + 1));
        withoutTerms += ids.size ? 0 : 1;
      }
      setOptions(select, [
        ['', `全部${label} (${items.length})`],
        ...termOptions(state, termCounts),
        ...(withoutTerms || value === PR.NO_TERM
          ? [[PR.NO_TERM, `沒有${label} (${withoutTerms})`]]
          : []),
      ]);
      if (value) {
        items = items.filter((item) => store.hasTerm(item, state, value));
      }
    });
  }

  function renderList() {
    const isLoading = store.isLoading();
    const done = store.types.reduce((sum, state) => sum + state.donePages, 0);
    const total = store.types.reduce((sum, state) => sum + state.totalPages, 0);
    const count = store.byId.size.toLocaleString();

    progressBar.hidden = !isLoading;
    progressBar.max = total || 1;
    progressBar.value = done;
    if (isLoading) {
      progressText.textContent = `載入中，已取得 ${count} 篇（${done} / ${total} 批）`;
    } else {
      progressText.textContent = `共 ${count} 篇${store.hasErrors() ? '（部分載入失敗）' : ''}`;
    }

    renderFilters();
    tree.render();
    workspace.sync();
  }

  let searchTimer = null;
  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => tree.setQuery(search.value), SEARCH_DELAY_MS);
  });

  function applyFilters() {
    renderFilters();
    tree.setFilter({
      type: typeFilter.value,
      status: statusFilter.value,
      terms: Object.fromEntries(termFilters.map(({ name, select }) => [name, select.value])),
    });
  }
  [typeFilter, statusFilter, ...termFilters.map(({ select }) => select)].forEach((select) =>
    select.addEventListener('change', applyFilters)
  );
  orderSelect.addEventListener('change', () => tree.setDescending(orderSelect.value === 'desc'));

  refreshButton.addEventListener('click', () => {
    PR.clearPostCache();
    store.refresh();
    workspace.markStale();
  });

  function resizeSidebar(width) {
    const max = root.clientWidth - divider.offsetWidth - MIN_PANE_WIDTH;
    const next = Math.max(MIN_PANE_WIDTH, Math.min(width, max));
    sidebar.style.flexBasis = `${next}px`;
  }

  store.refresh();
  workspace.start();
})();
