(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  /**
   * One tab bar with its panes. A group holds at most one preview tab, shown
   * in italics, which the next opened post replaces.
   */
  PR.createTabGroup = ({ saved, getStore, onChange, onFocus, onSplit, onEmpty, onSaved, onDragStart }) => {
    const tabs = new Map();
    let activeId = null;

    const list = el('div', { class: 'pr-tabs' });
    const iconButton = (label, icon, onclick) =>
      el(
        'button',
        { type: 'button', class: 'pr-icon-button', title: label, 'aria-label': label, onclick },
        el('span', { class: `dashicons ${icon}`, 'aria-hidden': 'true' })
      );
    const actions = el(
      'div',
      { class: 'pr-tab-actions' },
      iconButton('向右分割', 'dashicons-columns', () => onSplit(group, 'row')),
      iconButton('向下分割', 'dashicons-columns pr-icon-down', () => onSplit(group, 'column')),
      iconButton('全部關閉', 'dashicons-dismiss', closeAll)
    );
    const placeholder = el('div', { class: 'pr-message' });
    const panes = el('div', { class: 'pr-panes' }, placeholder);
    const element = el(
      'section',
      { class: 'pr-group', 'aria-label': '閱讀窗格' },
      el('div', { class: 'pr-tabbar' }, list, actions),
      panes
    );
    element.addEventListener('pointerdown', () => onFocus(group), true);
    element.addEventListener('focusin', () => onFocus(group));

    function updatePlaceholder() {
      const tab = tabs.get(activeId);
      placeholder.hidden = Boolean(tab && tab.pane);
      if (!tab) {
        placeholder.textContent = '從左側選擇一篇文章開始閱讀。';
      } else if (getStore().isLoading()) {
        placeholder.textContent = `正在從文章清單尋找 #${tab.id}…`;
      } else {
        placeholder.textContent = `清單未完整載入，找不到 #${tab.id}。請在左側重試載入失敗的類型。`;
      }
      actions.hidden = !tabs.size;
    }

    function updateLabel(tab) {
      const title = tab.item ? tab.item.title : `#${tab.id}`;
      tab.button.textContent = title;
      tab.button.title = tab.isPreview ? `${title}\n暫時開啟，按兩下可保留` : title;
      tab.closeButton.setAttribute('aria-label', `關閉「${title}」`);
      tab.element.classList.toggle('is-preview', tab.isPreview);
    }

    function keep(tab) {
      if (tab.isPreview) {
        tab.isPreview = false;
        updateLabel(tab);
        onChange(group);
      }
    }

    function add(id, item, isPreview) {
      const tab = { id, item, isPreview, pane: null };
      tab.button = el('button', {
        type: 'button',
        class: 'pr-tab-label',
        onclick: () => activate(id),
        ondblclick: () => keep(tab),
      });
      tab.closeButton = el(
        'button',
        { type: 'button', class: 'pr-tab-close', onclick: () => close(id) },
        '×'
      );
      tab.element = el(
        'div',
        {
          class: 'pr-tab',
          onpointerdown: (event) => {
            if (!tab.closeButton.contains(event.target)) {
              onDragStart(event, group, id, tab.element);
            }
          },
          onauxclick: (event) => {
            if (event.button === 1) {
              event.preventDefault();
              close(id);
            }
          },
        },
        el('span', { class: 'dashicons dashicons-edit pr-tab-pencil', 'aria-hidden': 'true' }),
        el('span', { class: 'pr-tab-dot', title: '有未儲存的變更' }),
        tab.button,
        tab.closeButton
      );
      tabs.set(id, tab);
      updateLabel(tab);
      list.append(tab.element);
      return tab;
    }

    const paneCallbacks = (tab) => ({
      // A tab being edited must not be replaced by the next post.
      onEditStart: () => keep(tab),
      onStateChange: ({ isEditing, isDirty }) => {
        tab.element.classList.toggle('is-editing', isEditing);
        tab.element.classList.toggle('is-dirty', isDirty);
      },
      onSaved: (pane) => onSaved(tab.id, pane),
    });

    function activate(id) {
      activeId = id;
      for (const tab of tabs.values()) {
        const isActive = tab.id === id;
        // Restored tabs get a pane only when first shown.
        if (isActive && tab.item && !tab.pane) {
          tab.pane = PR.createPane(tab.item, paneCallbacks(tab));
          panes.append(tab.pane.element);
        }
        if (tab.pane) {
          tab.pane.setActive(isActive);
        }
        tab.element.classList.toggle('is-active', isActive);
        if (isActive) {
          tab.button.setAttribute('aria-current', 'true');
          tab.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } else {
          tab.button.removeAttribute('aria-current');
        }
      }
      updatePlaceholder();
      onChange(group);
    }

    function remove(tab) {
      if (tab.pane) {
        tab.pane.destroy();
      }
      tab.element.remove();
      tabs.delete(tab.id);
    }

    // Takes a tab out but leaves its pane alive for the caller.
    function detach(id) {
      const ids = [...tabs.keys()];
      const index = ids.indexOf(id);
      const { item, pane, element: tabElement } = tabs.get(id);
      tabElement.remove();
      tabs.delete(id);
      if (id === activeId) {
        activate(ids[index + 1] || ids[index - 1] || null);
      } else {
        onChange(group);
      }
      return { item, pane };
    }

    // Moves a tab before another one, or to the end when there is none.
    function place(id, beforeId) {
      const tab = tabs.get(id);
      if (id !== beforeId) {
        const before = tabs.get(beforeId);
        list.insertBefore(tab.element, before ? before.element : null);
        // Tab order is the order of the map, so it follows the DOM.
        const byElement = new Map([...tabs.values()].map((entry) => [entry.element, entry]));
        tabs.clear();
        for (const node of list.children) {
          const entry = byElement.get(node);
          tabs.set(entry.id, entry);
        }
      }
      keep(tab);
      activate(id);
    }

    const isUnsaved = (tab) => Boolean(tab.pane && tab.pane.hasUnsavedChanges());

    function confirmClose(candidates) {
      const unsaved = candidates.filter(isUnsaved);
      if (!unsaved.length) {
        return true;
      }
      const subject =
        unsaved.length === 1 ? `「${unsaved[0].item.title}」` : `${unsaved.length} 篇文章`;
      return window.confirm(`${subject}有未儲存的變更，要放棄並關閉嗎？`);
    }

    function close(id) {
      if (!confirmClose([tabs.get(id)])) {
        return;
      }
      const { pane } = detach(id);
      if (pane) {
        pane.destroy();
      }
      if (!tabs.size) {
        onEmpty(group);
      }
    }

    function closeAll() {
      if (!confirmClose([...tabs.values()])) {
        return;
      }
      [...tabs.values()].forEach(remove);
      activate(null);
      onEmpty(group);
    }

    const group = {
      element,
      getActiveId: () => activeId,
      getActiveItem: () => (tabs.has(activeId) ? tabs.get(activeId).item : null),

      open(item, shouldKeep) {
        const existing = tabs.get(item.id);
        if (existing) {
          if (shouldKeep) {
            keep(existing);
          }
        } else {
          if (!shouldKeep) {
            [...tabs.values()].filter((tab) => tab.isPreview).forEach(remove);
          }
          add(item.id, item, !shouldKeep);
        }
        activate(item.id);
      },

      // Applies list changes to open tabs, including tabs waiting to be restored.
      sync() {
        const store = getStore();
        for (const tab of tabs.values()) {
          const item = store.byId.get(tab.id);
          if (item && item !== tab.item) {
            tab.item = item;
            updateLabel(tab);
            if (tab.pane) {
              tab.pane.updateItem(item);
            }
          }
        }

        if (!store.isLoading() && !store.hasErrors()) {
          // Saved posts that were deleted, or that are no longer editable.
          [...tabs.values()].filter((tab) => !tab.item).forEach((tab) => close(tab.id));
        }

        const active = tabs.get(activeId);
        if (active && active.item && !active.pane) {
          activate(activeId);
        } else {
          updatePlaceholder();
        }
      },

      markStale() {
        for (const tab of tabs.values()) {
          if (tab.pane) {
            tab.pane.markStale();
          }
        }
      },

      // Reloads a post that was just saved from another pane.
      refreshPost(id, savedPane) {
        const tab = tabs.get(id);
        if (tab && tab.pane && tab.pane !== savedPane) {
          tab.pane.markStale();
        }
      },

      isEmpty: () => !tabs.size,
      hasTab: (id) => tabs.has(id),
      isTabUnsaved: (id) => isUnsaved(tabs.get(id)),
      detach,
      place,

      // Takes over a tab detached from another group.
      adopt(id, { item, pane }, beforeId) {
        const tab = add(id, item, false);
        if (pane) {
          tab.pane = pane;
          pane.moveTo(panes, paneCallbacks(tab));
        }
        place(id, beforeId);
      },

      // Finds where a tab dropped at this point would go.
      locateDrop(x, y) {
        const bar = list.parentElement.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        const isOverBar = y <= bar.bottom;
        const entries = [...tabs.values()];
        const next = isOverBar
          ? entries.find((tab) => {
              const rect = tab.element.getBoundingClientRect();
              return x < rect.left + rect.width / 2;
            })
          : null;
        const last = entries[entries.length - 1];
        let lineX = bounds.left;
        if (next) {
          lineX = next.element.getBoundingClientRect().left;
        } else if (last) {
          lineX = last.element.getBoundingClientRect().right;
        }
        return {
          isOverBar,
          beforeId: next ? next.id : null,
          lineX: Math.min(bounds.right, Math.max(bounds.left + 1, lineX)),
          top: bar.top,
          height: bar.height,
        };
      },

      scrollTabsAt(x, edge, step) {
        const { left, right } = list.getBoundingClientRect();
        if (x < left + edge) {
          list.scrollLeft -= step;
        } else if (x > right - edge) {
          list.scrollLeft += step;
        }
      },

      hasUnsavedChanges: () => [...tabs.values()].some(isUnsaved),

      serialize() {
        const preview = [...tabs.values()].find((tab) => tab.isPreview);
        return {
          ids: [...tabs.keys()],
          active: activeId,
          preview: preview ? preview.id : null,
        };
      },

      // Separate from creation, so callbacks never see a half-built workspace.
      start: () => activate(activeId),
      destroy: () => element.remove(),
    };

    if (saved) {
      saved.ids.forEach((id) => add(id, null, id === saved.preview));
      activeId = tabs.has(saved.active) ? saved.active : saved.ids[0];
    }

    return group;
  };
})();
