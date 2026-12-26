(function () {
  'use strict';

  const PR = window.PostPlus;

  const FRAME_FOCUS_INTERVAL_MS = 250;

  function readSaved() {
    try {
      return JSON.parse(window.localStorage.getItem(PR.config.storageKey));
    } catch (error) {
      // Storage may be disabled or corrupted; start without tabs.
      return null;
    }
  }

  /**
   * Owns the tab groups, their layout, and which group opens the next post.
   */
  PR.createWorkspace = ({ container, resizeRoot, getStore, onCurrentChange }) => {
    let focused = null;
    let isReady = false;
    const layout = PR.createLayout({ container, resizeRoot, onResized: save });
    const tabDrag = PR.createTabDrag({
      root: resizeRoot,
      getGroups: () => layout.getGroups(),
      onDrop: moveTab,
    });

    // Post IDs and split sizes only: no titles, content or passwords.
    function save() {
      if (!isReady) {
        return;
      }
      const state = layout.serialize((group) => ({
        ...group.serialize(),
        focused: group === focused,
      }));
      try {
        window.localStorage.setItem(PR.config.storageKey, JSON.stringify(state));
      } catch (error) {
        // Restoring tabs is a convenience; reading still works without it.
      }
    }

    function setFocused(group) {
      if (group === focused) {
        return;
      }
      if (focused) {
        focused.element.classList.remove('is-focused');
      }
      focused = group;
      group.element.classList.add('is-focused');
      if (isReady) {
        onCurrentChange(group.getActiveId());
        save();
      }
    }

    function createGroup(saved) {
      const group = PR.createTabGroup({
        saved,
        getStore,
        onFocus: setFocused,
        onSplit: split,
        onEmpty: removeGroup,
        onDragStart: tabDrag.start,
        onSaved: (id, pane) => {
          layout.getGroups().forEach((candidate) => candidate.refreshPost(id, pane));
        },
        onChange: (changed) => {
          if (isReady && changed === focused) {
            onCurrentChange(changed.getActiveId());
          }
          save();
        },
      });
      container.append(group.element);
      return group;
    }

    // The new group shows the same post as a preview tab, so the next post
    // chosen in the list replaces it.
    function split(group, direction) {
      const item = group.getActiveItem();
      const created = createGroup(null);
      layout.split(group, direction, created);
      setFocused(created);
      if (item) {
        created.open(item, false);
      } else {
        created.start();
      }
    }

    function moveTab({ id, from, to, beforeId }) {
      // The tab can disappear during the drag if the list finishes loading.
      if (!from.hasTab(id)) {
        return;
      }
      if (from === to) {
        from.place(id, beforeId);
        return;
      }

      // A group holds a post once, so one of two copies has to go: never the
      // one with unsaved text.
      const isDuplicate = to.hasTab(id);
      const isUnsaved = from.isTabUnsaved(id);
      if (isDuplicate && isUnsaved && to.isTabUnsaved(id)) {
        window.alert('兩個窗格的這篇文章都有未儲存的變更，請先儲存或放棄其中一個。');
        return;
      }
      if (isDuplicate && isUnsaved) {
        destroyDetached(to.detach(id));
      }
      const moved = from.detach(id);
      if (isDuplicate && !isUnsaved) {
        destroyDetached(moved);
        to.place(id, beforeId);
      } else {
        to.adopt(id, moved, beforeId);
      }

      setFocused(to);
      if (from.isEmpty()) {
        removeGroup(from);
      }
      save();
    }

    function destroyDetached({ pane }) {
      if (pane) {
        pane.destroy();
      }
    }

    // The last group stays, showing the empty message.
    function removeGroup(group) {
      const groups = layout.getGroups();
      if (groups.length < 2) {
        return;
      }
      const index = groups.indexOf(group);
      const neighbour = groups[index - 1] || groups[index + 1];
      layout.remove(group);
      group.destroy();
      if (group === focused) {
        setFocused(neighbour);
      }
      save();
    }

    // Also accepts the single { ids, active } object saved before splits existed.
    function restore(node) {
      if (!node || typeof node !== 'object') {
        return null;
      }
      if (Array.isArray(node.children)) {
        const children = node.children.slice(0, 2).map(restore).filter(Boolean);
        if (children.length < 2) {
          return children[0] || null;
        }
        return {
          direction: node.direction === 'column' ? 'column' : 'row',
          ratio: PR.clampSplitRatio(Number(node.ratio) || 0.5),
          children,
        };
      }
      const ids = Array.isArray(node.ids) ? [...new Set(node.ids.filter(Number.isInteger))] : [];
      if (!ids.length) {
        return null;
      }
      const group = createGroup({ ids, active: node.active, preview: node.preview });
      if (node.focused) {
        setFocused(group);
      }
      return { group };
    }

    // Clicks inside an iframe never reach this page, and moving between two
    // iframes fires no event here, so the focused element is checked instead.
    let frameTimer = null;
    function checkFrameFocus() {
      const element = document.activeElement;
      if (!element || element.localName !== 'iframe') {
        return;
      }
      const group = layout.getGroups().find((candidate) => candidate.element.contains(element));
      if (group) {
        setFocused(group);
      }
    }
    window.addEventListener('blur', () => {
      window.clearInterval(frameTimer);
      frameTimer = window.setInterval(checkFrameFocus, FRAME_FOCUS_INTERVAL_MS);
      checkFrameFocus();
    });
    window.addEventListener('focus', () => window.clearInterval(frameTimer));

    window.addEventListener('beforeunload', (event) => {
      if (layout.getGroups().some((group) => group.hasUnsavedChanges())) {
        event.preventDefault();
        event.returnValue = '';
      }
    });

    layout.setTree(restore(readSaved()) || { group: createGroup(null) });
    if (!focused) {
      setFocused(layout.getGroups()[0]);
    }

    return {
      open: (item, shouldKeep) => focused.open(item, shouldKeep),
      sync: () => layout.getGroups().forEach((group) => group.sync()),
      markStale: () => layout.getGroups().forEach((group) => group.markStale()),
      start() {
        isReady = true;
        layout.getGroups().forEach((group) => group.start());
      },
    };
  };
})();
