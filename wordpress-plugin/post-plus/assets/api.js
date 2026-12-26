(function () {
  'use strict';

  const PR = window.PostPlus;
  const apiFetch = window.wp.apiFetch;

  const PER_PAGE = 100;
  const MAX_CONCURRENT_REQUESTS = 4;
  const HIDDEN_STATUSES = new Set(['trash', 'auto-draft', 'inherit']);

  const buildPath = (path, params) => `${path}?${new URLSearchParams(params)}`;

  // With parse: false, apiFetch rejects with the raw Response.
  async function normalizeError(error) {
    if (!(error instanceof window.Response)) {
      return error;
    }
    let body = null;
    try {
      body = await error.json();
    } catch (parseError) {
      // A proxy or a PHP fatal error may return HTML; the status still helps.
    }
    const normalized = new Error((body && body.message) || `伺服器回應 HTTP ${error.status}`);
    normalized.code = body && body.code;
    return normalized;
  }

  async function fetchResponse(path, signal, canRetry = true) {
    try {
      return await apiFetch({ path, signal, parse: false });
    } catch (rawError) {
      const error = await normalizeError(rawError);
      if (canRetry && error.code === 'rest_cookie_invalid_nonce') {
        // apiFetch only renews an expired nonce for parsed requests.
        await apiFetch({ path: '/wp/v2/types/post?_fields=slug' });
        return fetchResponse(path, signal, false);
      }
      throw error;
    }
  }

  /**
   * Fetches one page of a collection. Fails when the response cannot prove how
   * many pages there are, rather than returning a silently shortened list.
   */
  async function fetchCollection(path, params, signal) {
    const response = await fetchResponse(
      buildPath(path, { per_page: PER_PAGE, ...params }),
      signal
    );
    let records;
    try {
      records = await response.json();
    } catch (error) {
      throw new Error('伺服器回應不是有效的 JSON');
    }
    const totalPages = response.headers.get('X-WP-TotalPages');
    if (!Array.isArray(records) || totalPages === null) {
      throw new Error('API 回應格式不符，無法確認清單是否完整');
    }
    return { records, totalPages: Math.max(1, Number(totalPages)) };
  }

  // Term names are stored with HTML entities such as &amp;.
  const decodeEntities = (value) =>
    new DOMParser().parseFromString(value, 'text/html').body.textContent;

  function toItem(post, type) {
    const title = post.title && typeof post.title.raw === 'string' ? post.title.raw.trim() : '';
    return {
      id: post.id,
      type: type.slug,
      title: title || `(無標題) #${post.id}`,
      status: post.status,
      isProtected: Boolean(post.content ? post.content.protected : post.password),
      date: post.date || '',
      link: post.link || '',
      author: post.author || 0,
      terms: Object.fromEntries(
        PR.config.taxonomies.map(({ name, field }) => [
          name,
          Array.isArray(post[field]) ? post[field] : [],
        ])
      ),
    };
  }

  function listFields(type) {
    const fields = ['id', 'title.raw', 'status', 'date', 'link', 'author'];
    // content.protected is a boolean, which keeps the password on the server.
    // Types without an editor have no content field, so password is the only
    // way to tell; toItem() reduces it to a boolean straight away.
    fields.push(type.hasEditor ? 'content.protected' : 'password');
    PR.config.taxonomies
      .filter((taxonomy) => taxonomy.types.includes(type.slug))
      .forEach((taxonomy) => fields.push(taxonomy.field));
    return fields.join(',');
  }

  /**
   * Holds the post list. Each type loads, fails and retries on its own.
   */
  PR.createStore = (onChange) => {
    const store = {
      types: [],
      byId: new Map(),
      taxonomies: PR.config.taxonomies.map((taxonomy) => ({
        taxonomy,
        terms: new Map(),
        error: null,
      })),
    };
    const queue = [];
    let activeRequests = 0;
    let controller = null;

    function pump() {
      while (activeRequests < MAX_CONCURRENT_REQUESTS && queue.length) {
        const task = queue.shift();
        activeRequests += 1;
        task().finally(() => {
          activeRequests -= 1;
          pump();
        });
      }
    }

    function enqueue(state, pages, signal) {
      pages.forEach((page) => queue.push(() => loadPage(state, page, signal)));
      pump();
    }

    // Names are only labels, so a failure here never blocks the post list.
    async function loadTerms(state, signal) {
      if (signal.aborted) {
        return;
      }
      try {
        const terms = new Map();
        let totalPages = 1;
        for (let page = 1; page <= totalPages; page += 1) {
          const result = await fetchCollection(
            state.taxonomy.path,
            { page, orderby: 'id', _fields: 'id,name,parent' },
            signal
          );
          totalPages = result.totalPages;
          for (const { id, name, parent } of result.records) {
            terms.set(id, { name: decodeEntities(name), parent: parent || 0 });
          }
        }
        if (signal.aborted) {
          return;
        }
        state.terms = terms;
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        state.error = error;
      }
      onChange();
    }

    function enqueueTerms(state) {
      const { signal } = controller;
      state.error = null;
      queue.push(() => loadTerms(state, signal));
      pump();
    }

    async function loadPage(state, page, signal) {
      if (signal.aborted) {
        return;
      }
      try {
        const { records, totalPages } = await fetchCollection(
          state.type.path,
          {
            context: 'edit',
            status: 'any',
            page,
            orderby: 'id',
            order: 'desc',
            _fields: listFields(state.type),
          },
          signal
        );
        if (signal.aborted) {
          return;
        }

        for (const post of records) {
          if (!HIDDEN_STATUSES.has(post.status)) {
            const item = toItem(post, state.type);
            // Keyed by ID: pages can overlap if a post is added while loading.
            state.items.set(item.id, item);
            store.byId.set(item.id, item);
          }
        }
        if (page === 1) {
          state.totalPages = totalPages;
          const remaining = Array.from({ length: state.totalPages - 1 }, (_, i) => i + 2);
          enqueue(state, remaining, signal);
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        // The last page can disappear if posts are deleted while loading.
        if (page === 1 || error.code !== 'rest_post_invalid_page_number') {
          state.failedPages.push(page);
          state.error = error;
        }
      }
      state.donePages += 1;
      onChange();
    }

    store.refresh = () => {
      if (controller) {
        controller.abort();
      }
      controller = new AbortController();
      queue.length = 0;
      store.byId = new Map();
      store.types = PR.config.types.map((type) => ({
        type,
        items: new Map(),
        totalPages: 1,
        donePages: 0,
        failedPages: [],
        error: null,
      }));
      store.taxonomies.forEach(enqueueTerms);
      store.types.forEach((state) => enqueue(state, [1], controller.signal));
      onChange();
    };

    // Only the failed pages are requested again.
    store.retry = (state) => {
      const pages = state.failedPages;
      state.failedPages = [];
      state.error = null;
      state.donePages -= pages.length;
      enqueue(state, pages, controller.signal);
      onChange();
    };

    store.retryTerms = (state) => {
      enqueueTerms(state);
      onChange();
    };

    // Includes parent categories, so a parent also matches its children's posts.
    store.termIds = (item, state) => {
      const ids = new Set();
      for (let id of item.terms[state.taxonomy.name]) {
        while (id && !ids.has(id)) {
          ids.add(id);
          const term = state.terms.get(id);
          id = term ? term.parent : 0;
        }
      }
      return ids;
    };

    store.hasTerm = (item, state, value) => {
      const ids = store.termIds(item, state);
      return value === PR.NO_TERM ? !ids.size : ids.has(Number(value));
    };

    store.isTypeLoading = (state) => state.donePages < state.totalPages;
    store.isLoading = () => store.types.some(store.isTypeLoading);
    store.hasErrors = () => store.types.some((state) => state.error);

    return store;
  };

  const contentCache = new Map();
  const authorCache = new Map();

  // Caches the promise so concurrent callers share one request.
  function cached(cache, key, load) {
    if (!cache.has(key)) {
      const promise = load();
      cache.set(key, promise);
      promise.catch(() => {
        if (cache.get(key) === promise) {
          cache.delete(key);
        }
      });
    }
    return cache.get(key);
  }

  const toPost = (post, type) => ({
    item: toItem(post, type),
    // null means the type has no content field at all.
    html: post.content ? post.content.rendered || '' : null,
  });

  PR.fetchPost = (item) =>
    cached(contentCache, item.id, async () => {
      const type = PR.typeOf(item);
      const post = await apiFetch({
        path: buildPath(`${type.path}/${item.id}`, {
          context: 'edit',
          _fields: `${listFields(type)},content.rendered`,
        }),
      });
      return toPost(post, type);
    });

  // Never cached: editing must start from what is stored right now.
  PR.fetchSource = async (item) => {
    const post = await apiFetch({
      path: buildPath(`${PR.typeOf(item).path}/${item.id}`, {
        context: 'edit',
        _fields: 'content.raw',
      }),
    });
    if (!post.content || typeof post.content.raw !== 'string') {
      throw new Error('伺服器沒有回傳內文原始碼');
    }
    return post.content.raw;
  };

  /**
   * Writes the content field only. Rejects with error.currentSource when the
   * stored content is no longer what the edit was based on.
   */
  PR.savePost = async (item, text, expectedSource) => {
    const type = PR.typeOf(item);
    const currentSource = await PR.fetchSource(item);
    // Equal to the new text means an earlier save went through unnoticed.
    if (currentSource !== expectedSource && currentSource !== text) {
      const error = new Error('內文已在別處修改過');
      error.currentSource = currentSource;
      throw error;
    }
    const post = await apiFetch({
      method: 'POST',
      path: buildPath(`${type.path}/${item.id}`, {
        _fields: `${listFields(type)},content.rendered,content.raw`,
      }),
      data: { content: text },
    });
    const saved = toPost(post, type);
    contentCache.set(item.id, Promise.resolve(saved));
    return { ...saved, source: post.content.raw };
  };

  PR.clearPostCache = () => contentCache.clear();

  PR.fetchAuthorName = (id) =>
    cached(authorCache, id, async () => {
      const user = await apiFetch({ path: `/wp/v2/users/${id}?_fields=name` });
      return user.name;
    });
})();
