(function () {
  'use strict';

  const PR = window.PostPlus;

  const DIVIDER_SIZE = 6;
  const MIN_RATIO = 0.1;
  const KEYBOARD_STEP = 0.03;

  const clampRatio = (ratio) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio));

  /**
   * Arranges groups as a binary tree of splits. A node is either
   * { group } or { direction: 'row' | 'column', ratio, children: [a, b] }.
   *
   * Groups are positioned absolutely and never moved in the DOM: moving an
   * iframe reloads it and loses its scroll position.
   */
  PR.createLayout = ({ container, resizeRoot, onResized }) => {
    const dividers = new Map();
    let tree = null;

    const leaves = (node) => (node.group ? [node.group] : node.children.flatMap(leaves));

    // Replaces the leaf of a group; returning null removes it and its split.
    function mapLeaf(node, group, replace) {
      if (node.group) {
        return node.group === group ? replace(node) : node;
      }
      const children = node.children
        .map((child) => mapLeaf(child, group, replace))
        .filter(Boolean);
      if (children.length < 2) {
        return children[0] || null;
      }
      node.children = children;
      return node;
    }

    function setPosition(element, rect) {
      element.style.left = `calc(${rect.x})`;
      element.style.top = `calc(${rect.y})`;
      element.style.width = `calc(${rect.width})`;
      element.style.height = `calc(${rect.height})`;
    }

    function resizeTo(split, event) {
      const isRow = split.direction === 'row';
      const rects = leaves(split).map((group) => group.element.getBoundingClientRect());
      const start = Math.min(...rects.map((rect) => (isRow ? rect.left : rect.top)));
      const end = Math.max(...rects.map((rect) => (isRow ? rect.right : rect.bottom)));
      const pointer = isRow ? event.clientX : event.clientY;
      split.ratio = clampRatio(
        (pointer - start - DIVIDER_SIZE / 2) / Math.max(1, end - start - DIVIDER_SIZE)
      );
      apply();
    }

    function dividerFor(split) {
      if (!dividers.has(split)) {
        const divider = PR.createDivider({
          direction: split.direction,
          label: '調整窗格大小',
          resizeRoot,
          onMove: (event) => resizeTo(split, event),
          onStep: (step) => {
            split.ratio = clampRatio(split.ratio + step * KEYBOARD_STEP);
            apply();
          },
          onEnd: onResized,
        });
        dividers.set(split, divider);
        container.append(divider);
      }
      return dividers.get(split);
    }

    // Lengths are CSS expressions, so the layout follows window resizes.
    function place(node, rect, used) {
      if (node.group) {
        setPosition(node.group.element, rect);
        return;
      }
      const [offset, size] = node.direction === 'row' ? ['x', 'width'] : ['y', 'height'];
      const space = `(${rect[size]} - ${DIVIDER_SIZE}px)`;
      const first = `(${space} * ${node.ratio})`;
      const dividerOffset = `(${rect[offset]} + ${first})`;

      used.add(node);
      setPosition(dividerFor(node), {
        ...rect,
        [offset]: dividerOffset,
        [size]: `${DIVIDER_SIZE}px`,
      });
      place(node.children[0], { ...rect, [size]: first }, used);
      place(
        node.children[1],
        {
          ...rect,
          [offset]: `(${dividerOffset} + ${DIVIDER_SIZE}px)`,
          [size]: `(${space} * ${1 - node.ratio})`,
        },
        used
      );
    }

    function apply() {
      const used = new Set();
      place(tree, { x: '0px', y: '0px', width: '100%', height: '100%' }, used);
      for (const [split, divider] of dividers) {
        if (!used.has(split)) {
          divider.remove();
          dividers.delete(split);
        }
      }
      container.classList.toggle('is-split', !tree.group);
    }

    function serializeNode(node, serializeGroup) {
      if (node.group) {
        return serializeGroup(node.group);
      }
      return {
        direction: node.direction,
        ratio: node.ratio,
        children: node.children.map((child) => serializeNode(child, serializeGroup)),
      };
    }

    return {
      getGroups: () => leaves(tree),
      setTree(value) {
        tree = value;
        apply();
      },
      split(group, direction, newGroup) {
        tree = mapLeaf(tree, group, (leaf) => ({
          direction,
          ratio: 0.5,
          children: [leaf, { group: newGroup }],
        }));
        apply();
      },
      remove(group) {
        tree = mapLeaf(tree, group, () => null);
        apply();
      },
      serialize: (serializeGroup) => serializeNode(tree, serializeGroup),
    };
  };

  PR.clampSplitRatio = clampRatio;
})();
