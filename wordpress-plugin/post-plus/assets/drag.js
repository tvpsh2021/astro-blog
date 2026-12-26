(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  const DRAG_THRESHOLD_PX = 5;
  const SCROLL_EDGE_PX = 30;
  const SCROLL_STEP_PX = 12;

  /**
   * Drags tabs with pointer events. Native drag and drop is not used because
   * iframes swallow its events and some browsers cannot start it on a button.
   */
  PR.createTabDrag = ({ root, getGroups, onDrop }) => {
    const ghost = el('div', { class: 'pr-drag-ghost', hidden: true });
    const line = el('div', { class: 'pr-drop-line', hidden: true });
    root.append(ghost, line);

    function start(event, from, id, element) {
      if (event.button !== 0 || event.pointerType !== 'mouse') {
        return;
      }
      const { clientX: startX, clientY: startY, pointerId } = event;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      let isDragging = false;
      let target = null;

      function finish() {
        listeners.abort();
        if (!isDragging) {
          return;
        }
        root.classList.remove('is-dragging');
        getGroups().forEach((group) => group.element.classList.remove('is-drop-target'));
        ghost.hidden = true;
        line.hidden = true;

        // The browser still sends a click after the drag, which would switch tabs.
        const swallow = (click) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      }

      function locate(x, y) {
        const hit = document.elementFromPoint(x, y);
        const group = hit && getGroups().find((candidate) => candidate.element.contains(hit));
        if (!group) {
          return null;
        }
        const position = group.locateDrop(x, y);
        // The body of its own group is not a destination.
        return group === from && !position.isOverBar ? null : { group, ...position };
      }

      function move(moveEvent) {
        const { clientX: x, clientY: y } = moveEvent;
        if (!moveEvent.buttons) {
          // The button was released where this page could not see it.
          finish();
          return;
        }
        if (!isDragging) {
          if (Math.hypot(x - startX, y - startY) < DRAG_THRESHOLD_PX) {
            return;
          }
          isDragging = true;
          // Keeps events coming while the pointer is over an iframe.
          element.setPointerCapture(pointerId);
          root.classList.add('is-dragging');
          ghost.textContent = element.querySelector('.pr-tab-label').textContent;
          ghost.hidden = false;
        }

        ghost.style.left = `${x + 12}px`;
        ghost.style.top = `${y + 12}px`;
        target = locate(x, y);
        if (target && target.isOverBar) {
          target.group.scrollTabsAt(x, SCROLL_EDGE_PX, SCROLL_STEP_PX);
          target = locate(x, y);
        }
        getGroups().forEach((group) =>
          group.element.classList.toggle(
            'is-drop-target',
            Boolean(target) && group === target.group && group !== from
          )
        );
        line.hidden = !target;
        if (target) {
          line.style.left = `${target.lineX - 1}px`;
          line.style.top = `${target.top}px`;
          line.style.height = `${target.height}px`;
        }
      }

      window.addEventListener('pointermove', move, options);
      window.addEventListener(
        'pointerup',
        () => {
          const drop = isDragging ? target : null;
          finish();
          if (drop) {
            onDrop({ id, from, to: drop.group, beforeId: drop.beforeId });
          }
        },
        options
      );
      window.addEventListener('pointercancel', finish, options);
      window.addEventListener(
        'keydown',
        (keyEvent) => {
          if (keyEvent.key === 'Escape') {
            finish();
          }
        },
        options
      );
    }

    return { start };
  };
})();
