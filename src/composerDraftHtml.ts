// Inline script uses the sidebar's existing nonce. Text never enters HTML or webview state.
export function composerDraftHtml(): string {
  return `
    composerDraft = (() => {
      const panel = document.createElement('details'); panel.id = 'text-draft-recovery';
      const summary = document.createElement('summary'); summary.textContent = '文本草稿恢复';
      const status = document.createElement('p'); status.id = 'text-draft-status'; status.setAttribute('role', 'status');
      const actions = document.createElement('div'); actions.className = 'proposal-actions';
      const button = (id, label) => { const item = document.createElement('button'); item.id = id; item.type = 'button'; item.className = 'secondary'; item.textContent = label; actions.append(item); return item; };
      const enable = button('enable-text-drafts', '启用恢复');
      const restore = button('restore-text-draft', '恢复文本');
      const discard = button('discard-text-draft', '丢弃保留的文本');
      const disable = button('disable-text-drafts', '关闭并丢弃全部草稿');
      const body = document.createElement('div'); body.id = 'text-draft-body'; body.append(status, actions);
      panel.append(summary, body); $('conversation-details').insertBefore(panel, $('session-details'));
      const notice = document.createElement('button'); notice.id = 'text-draft-notice'; notice.type = 'button';
      notice.className = 'secondary'; notice.textContent = '有可恢复的文字 · 查看'; notice.hidden = true;
      notice.setAttribute('aria-haspopup', 'dialog'); $('composer').append(notice);
      notice.addEventListener('click', () => { panel.open = true; showConversationDetails(); });
      let binding, enabled = false, available = false, writable = false, timer, composing = false;
      let observed = -1, sent = -1, lastScope = 'sessions', pendingSend;
      let moving = false, ownershipBlocked = false;
      const renderDraft = () => {
        notice.hidden = !available || moving;
        enable.hidden = enabled; enable.disabled = !binding || !writable;
        disable.hidden = !enabled; restore.hidden = discard.hidden = !available;
        restore.disabled = Boolean(input.value || composing || moving || ownershipBlocked || submissionPending || recoveredDraftPending || input.readOnly);
        discard.disabled = composing;
        const text = moving ? '正在等待草稿上下文。文本不会被保存或发送。'
          : ownershipBlocked ? '会话切换后保留了这段文本。请确认当前会话，并在使用草稿恢复或发送前先清空输入框。'
          : available
          ? '有已保留的文本。恢复需要先清空输入框。附件不会恢复。在恢复或丢弃保留的文本之前，新输入的文本不会被保存。'
          : !enabled ? '已关闭。仅建议用于非敏感文本，启用前请先阅读存储说明。'
          : !writable ? '当前会话缺少已验证的草稿标识，文本不会被保存。'
          : input.value.length > 50000 ? '文本超过 50,000 个字符，不会被保存。上次保存的内容可能更旧。'
          : '仅保存文本，不保存附件。草稿恢复永远不会发送模型请求。存储完成前的最新修改可能会丢失。';
        if (status.textContent !== text) status.textContent = text;
      };
      const flush = () => {
        if (timer) clearTimeout(timer); timer = undefined;
        if (!binding || !enabled || !writable || composing || moving || ownershipBlocked || sent === composerRevision) return;
        sent = composerRevision;
        vscode.postMessage(input.value.length <= 50000
          ? { type: 'draftChanged', binding, revision: composerRevision, text: input.value }
          : { type: 'draftOversized', binding, revision: composerRevision });
      };
      const changed = () => {
        if (ownershipBlocked && !input.value && !composing) ownershipBlocked = false;
        renderDraft();
        if (observed === composerRevision) return;
        observed = composerRevision;
        if (timer) clearTimeout(timer);
        if (!composing) timer = setTimeout(flush, 250);
      };
      const handoff = () => {
        pendingSend = undefined;
        flush(); if (!binding) return;
        moving = true; renderDraft();
      };
      const sendHandoff = (bindingChanges = 1) => {
        handoff();
        if (binding) pendingSend = { binding, revision: composerRevision, text: input.value, awaitingSessionScope: true, bindingChanges };
      };
      const select = scope => {
        if (scope === lastScope) return;
        // Session creation changes the navigation scope before its accepted clear arrives.
        const origin = pendingSend?.awaitingSessionScope && lastScope === 'sessions' && scope === 'session' ? pendingSend : undefined;
        handoff();
        if (origin) { origin.awaitingSessionScope = false; pendingSend = origin; }
        lastScope = scope;
        vscode.postMessage({ type: 'draftSelect', scope });
      };
      const matches = (value, revision, text) => {
        if (pendingSend && value === pendingSend.binding && revision === pendingSend.revision && text === pendingSend.text) {
          pendingSend = undefined;
          // Local commands can accept without a new session or another draftState reply.
          // Rearm retention if newer input's debounce expired while the handoff blocked writes.
          if (value === binding) { moving = false; observed = -1; }
          return true;
        }
        return !value || value === binding;
      };
      const acceptReplacement = (value, revision, text) => {
        if (composerRevision !== revision || input.value !== text) return false;
        const acceptedOrigin = pendingSend && value === pendingSend.binding && revision === pendingSend.revision && text === pendingSend.text;
        if (!matches(value, revision, text)) return false;
        if (acceptedOrigin) { ownershipBlocked = false; moving = false; observed = -1; }
        return true;
      };
      const setContextBlocked = value => {
        const next = Boolean(value);
        if (ownershipBlocked === next && !moving) return;
        ownershipBlocked = next;
        moving = false;
        renderDraft(); updateSendState();
      };
      const receive = message => {
        if (message.type === 'draftState') {
          if (typeof message.binding !== 'string') return;
          const changedBinding = binding && binding !== message.binding;
          if (changedBinding && pendingSend) {
            if (!pendingSend.bindingChanges) pendingSend = undefined;
            else pendingSend.bindingChanges -= 1;
          }
          if (timer) clearTimeout(timer); timer = undefined;
          if (changedBinding && message.reset !== false) {
            fileCompletion?.cancel();
            // No persistence acknowledgement exists. Even an unchanged flushed draft can be unsaved.
            if (input.value) {
              ownershipBlocked = true;
              showNotice('会话变更后文本已被保留。请确认当前会话，并在发送前清空输入框。', 'warning');
            }
            moving = false;
          } else if (moving && !changedBinding) {
            moving = false;
          }
          const wasEnabled = enabled;
          binding = message.binding; enabled = message.enabled === true;
          available = message.available === true; writable = message.writable === true;
          observed = -1;
          if (changedBinding || !wasEnabled && enabled || !available) sent = -1;
          renderDraft(); changed(); updateSendState();
        } else if (['sessionSwitchRejected', 'newSessionRejected', 'sendRejected'].includes(message.type)) {
          moving = false; pendingSend = undefined; observed = -1; changed();
        } else if (message.type === 'draftRestored' && message.binding === binding) {
          if (message.expectedRevision !== composerRevision || input.value || composing || moving || ownershipBlocked || submissionPending || recoveredDraftPending || input.readOnly || typeof message.text !== 'string' || message.text.length > 50000) {
            showNotice('输入框内容已变化，保留的文本未被插入。', 'warning'); return;
          }
          fileCompletion?.cancel(); input.value = message.text; composerRevision += 1;
          resizeInput(); updateSendState(); changed(); flush(); closeConversationDetails(true); input.focus();
        }
      };
      enable.addEventListener('click', () => { if (binding) vscode.postMessage({ type: 'draftEnable', binding }); });
      disable.addEventListener('click', () => { if (binding) vscode.postMessage({ type: 'draftDisable', binding }); });
      restore.addEventListener('click', () => { if (binding && !restore.disabled) vscode.postMessage({ type: 'draftRestore', binding, revision: composerRevision }); });
      discard.addEventListener('click', () => { if (binding) { vscode.postMessage({ type: 'draftDiscard', binding, revision: composerRevision }); composerRevision += 1; observed = -1; sent = -1; changed(); } });
      input.addEventListener('compositionstart', () => { composing = true; if (timer) clearTimeout(timer); renderDraft(); });
      input.addEventListener('compositionend', () => { composing = false; observed = -1; changed(); });
      document.addEventListener('click', flush, true);
      input.addEventListener('keydown', flush, true);
      window.addEventListener('pagehide', flush);
      renderDraft();
      return { changed, flush, receive, select, handoff, sendHandoff, matches, acceptReplacement, setContextBlocked, blocked: () => moving || ownershipBlocked };
    })();
  `;
}
