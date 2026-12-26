(function () {
  'use strict';

  const PR = window.PostPlus;
  const { el } = PR;

  // Removes comments and every tag, keeping the text on separate lines.
  function stripTags(source) {
    const text = source
      // Block comments sit on their own lines, so their spacing goes as well.
      .replace(/^[ \t]*<!--[\s\S]*?-->\s*/gm, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      // Line breaks and block ends become one newline, reusing an existing one.
      .replace(/<br\b[^>]*>(?:\s*<\/br\s*>)?[ \t]*\n?|<\/br\s*>[ \t]*\n?/gi, '\n')
      .replace(
        /(?:<\/(?:p|div|h[1-6]|li|ul|ol|blockquote|pre|figure|figcaption|tr|table)\s*>[ \t]*)+\n?/gi,
        '\n'
      )
      // Requiring a letter leaves text such as "1 < 2" alone.
      .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi, '');
    return source.endsWith('\n') ? text : text.replace(/\n$/, '');
  }

  // A newline ending the selection is left alone, as no text follows it.
  const newlinesToBreaks = (source) =>
    source.replace(/(<br\b[^>]*>)?[ \t]*\n(?=[\s\S])/gi, (match, br) => `${br || '<br>'}\n`);

  /**
   * Edits the stored source of a post as plain text. Rendered content is never
   * written back, because that would destroy blocks and shortcodes.
   */
  PR.createEditor = ({ getItem, onDirtyChange, onSaved }) => {
    // The source as last seen on the server; null until it has loaded.
    let source = null;
    // The same text after the textarea has normalized its line endings.
    let baseline = '';
    let isSaving = false;
    let hasSaved = false;
    let reportedDirty = false;
    let loadId = 0;

    const button = (label, onclick, className = 'button') =>
      el('button', { type: 'button', class: className, onclick }, label);

    const textarea = el('textarea', {
      class: 'pr-editor-text',
      'aria-label': '內文原始碼',
      spellcheck: 'false',
      oninput: update,
    });
    const status = el('span', { class: 'pr-editor-status', role: 'status' });
    const discardButton = button('放棄變更', discard);
    const saveButton = button('儲存', () => save(), 'button button-primary');
    const toolbar = el(
      'div',
      { class: 'pr-editor-toolbar' },
      button('<p>', () => insert('<p>', '</p>')),
      button('<br>', () => insert('<br>', '')),
      button('wp:paragraph', () =>
        insert('<!-- wp:paragraph -->\n', '\n<!-- /wp:paragraph -->')
      ),
      button('清除標籤', () => transformSelection(stripTags)),
      button('換行轉 <br>', () => transformSelection(newlinesToBreaks)),
      status,
      discardButton,
      saveButton
    );
    const alert = el('div', { class: 'pr-editor-alert', role: 'alert', hidden: true });
    const element = el('div', { class: 'pr-editor' });
    element.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
      }
    });

    const isDirty = () => source !== null && textarea.value !== baseline;

    function update() {
      const dirty = isDirty();
      saveButton.disabled = isSaving || !dirty;
      discardButton.disabled = isSaving || !dirty;
      if (isSaving) {
        status.textContent = '儲存中…';
      } else if (dirty) {
        status.textContent = '有未儲存的變更';
      } else {
        status.textContent = hasSaved ? '已儲存' : '尚未變更';
      }
      if (dirty !== reportedDirty) {
        reportedDirty = dirty;
        onDirtyChange(dirty);
      }
    }

    function showAlert(...children) {
      alert.replaceChildren(...children);
      alert.hidden = !children.length;
    }

    function getSelection() {
      const { selectionStart: start, selectionEnd: end } = textarea;
      return { start, end, selected: textarea.value.slice(start, end) };
    }

    function replaceSelection(text) {
      const { start, end } = getSelection();
      textarea.focus();
      // Deprecated, but the only way to keep the browser's undo history.
      const isReplaced = text
        ? document.execCommand('insertText', false, text)
        : document.execCommand('delete');
      if (!isReplaced) {
        textarea.setRangeText(text, start, end, 'end');
      }
    }

    function transformSelection(transform) {
      const { start, selected } = getSelection();
      if (!selected) {
        showAlert('請先選取要處理的文字。');
        return;
      }
      showAlert();
      const text = transform(selected);
      if (text !== selected) {
        replaceSelection(text);
        update();
      }
      // Stays selected, so it can be wrapped with another button right away.
      textarea.focus();
      textarea.setSelectionRange(start, start + text.length);
    }

    function insert(before, after) {
      const { start, selected } = getSelection();
      replaceSelection(before + selected + after);
      const caret = start + before.length + selected.length;
      textarea.setSelectionRange(caret, caret);
      update();
    }

    function setSource(value) {
      const { scrollTop, selectionStart, selectionEnd } = textarea;
      source = value;
      textarea.value = value;
      baseline = textarea.value;
      textarea.setSelectionRange(selectionStart, selectionEnd);
      textarea.scrollTop = scrollTop;
    }

    function discard() {
      if (window.confirm('要放棄未儲存的變更嗎？')) {
        textarea.value = baseline;
        showAlert();
        update();
        textarea.focus();
      }
    }

    async function load(shouldFocus) {
      const id = (loadId += 1);
      source = null;
      hasSaved = false;
      update();
      element.replaceChildren(el('div', { class: 'pr-message' }, '原始碼載入中…'));
      try {
        const value = await PR.fetchSource(getItem());
        if (id !== loadId) {
          return;
        }
        showAlert();
        element.replaceChildren(toolbar, alert, textarea);
        setSource(value);
        update();
        if (shouldFocus) {
          textarea.focus({ preventScroll: true });
        }
      } catch (error) {
        if (id !== loadId) {
          return;
        }
        element.replaceChildren(
          el(
            'div',
            { class: 'pr-message' },
            el('p', { role: 'alert' }, `原始碼載入失敗：${PR.errorMessage(error)}`),
            button('重試', () => load(true))
          )
        );
      }
    }

    function showConflict(currentSource) {
      showAlert(
        el('span', {}, '這篇文章的內文已在別處修改過，所以還沒儲存。'),
        button('用我的版本覆蓋', () => save(currentSource)),
        button('放棄我的變更並載入最新版本', () => load(true))
      );
    }

    async function save(expectedSource = source) {
      if (isSaving || !isDirty()) {
        return;
      }
      const text = textarea.value;
      isSaving = true;
      showAlert();
      update();
      try {
        const post = await PR.savePost(getItem(), text, expectedSource);
        hasSaved = true;
        if (textarea.value === text) {
          setSource(post.source);
          if (baseline !== text) {
            showAlert('已儲存，但 WordPress 調整了部分內容，編輯框已換成實際儲存的版本。');
          }
        } else {
          // Typing continued during the save, so keep that text as unsaved.
          source = post.source;
          baseline = text;
        }
        onSaved(post);
      } catch (error) {
        if (typeof error.currentSource === 'string') {
          showConflict(error.currentSource);
        } else {
          showAlert(`儲存失敗，變更仍保留在編輯框：${PR.errorMessage(error)}`);
        }
      } finally {
        isSaving = false;
        update();
      }
    }

    return {
      element,
      load,
      isDirty,
      isBusy: () => isSaving || isDirty(),
      focus: () => textarea.focus({ preventScroll: true }),
    };
  };
})();
