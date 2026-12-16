/**
 * Turn notifications for DeepSeek Harness (Client half).
 *
 * System desktop notifications only, in the ChatGPT / Codex style: when a turn completes the
 * title is the last assistant reply and the body says the turn finished; approvals and
 * questions raise their own alerts. Clicking a notification returns to its session.
 *
 * Two rules keep the toast from being dropped silently by Windows:
 *  - the notification is created synchronously inside the turn-end signal, with no timer and
 *    no awaited work before `new Notification(...)`;
 *  - the tag stays under 16 characters. Windows rejects a toast whose Tag exceeds 64
 *    characters (the platform prefixes the page origin), and that rejection never reaches
 *    the page as an error event.
 */
window.__ModuleLoader__.load({
  id: 'dsh-turn-notify',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useSyncExternalStore } = React;

    const NS = 'turnNotify';
    const ENTRY_ID = 'turn-notify';
    const APP_TITLE = 'DSH';
    const TITLE_PREVIEW_CHARS = 100;
    const REASON_PREVIEW_CHARS = 200;
    const QUESTION_PREVIEW_CHARS = 30;
    const DEDUPE_WINDOW_MS = 2000;
    const MAX_TAG_CHARS = 16;

    const DEFAULTS = Object.freeze({
      enabled: true,
      turnComplete: true,
      approval: true,
      question: true,
      condition: 'always',
    });

    const EN = {
      title: 'Turn notifications',
      description: 'System desktop notifications: the last assistant reply as the title and "DSH finished a turn." as the body when a turn completes, plus alerts when an approval or a question awaits you. Click a notification to return to its session.',
      enable: 'Enable notifications',
      events: 'Notify me when',
      'event.turnComplete': 'Turn complete',
      'event.approval': 'Approval requested',
      'event.question': 'Question',
      condition: 'When to notify',
      'condition.always': 'Always',
      'condition.unfocused': 'Only when the window is unfocused',
      test: 'Send test notification',
      'test.body': 'Test notification: rename complete and verified `cargo build` succeeds.',
      'test.sent': 'Test notification created. Windows hides banners while Do not disturb is on or a full-screen app is in front; the notification then waits in the notification center.',
      'test.denied': 'Desktop notifications are blocked by the system.',
      'test.failed': 'The notification could not be created.',
      hint: 'Windows hides banners while Do not disturb is on or a full-screen app is in front; the notification then waits in the notification center (Win+N). An inline reply box is not available to plugins.',
      loading: 'Loading settings…',
      unavailable: 'Preferences are unavailable in this profile.',
      readonly: 'This profile does not accept preference changes.',
      saving: 'Saving…',
      saveFailed: 'Could not save this preference. Try again.',
      'status.default': 'Desktop notifications need permission; sending a test asks for it.',
      'status.denied': 'Desktop notifications are blocked in this system.',
      'status.unsupported': 'Desktop notifications are not supported here.',
      'diag.title': 'Diagnostics',
      'diag.none': 'No completion signal observed yet.',
      'diag.delivered': 'notification created',
      'diag.focused': 'suppressed: window focused',
      'diag.settings': 'suppressed: event disabled in settings',
      'diag.disabled': 'suppressed: notifications turned off',
      'diag.notCreated': 'not created: permission missing',
      'diag.shown': 'browser confirmed display',
      'diag.notShown': 'no display confirmation yet',
      'diag.errored': 'error event received',
      'diag.tag': 'tag length',
      'turn.finished': 'DSH finished a turn.',
      'turn.failed': 'DSH turn failed.',
    };

    const ZH = {
      title: '任务完成系统通知',
      description: '系统桌面通知：一轮任务完成时以最后一条助手回复为标题、正文为「DSH 本轮任务已完成。」，需要批准或回答问题时同样提醒。点击通知可跳回对应会话。',
      enable: '启用提醒通知',
      events: '提醒时机',
      'event.turnComplete': '任务完成',
      'event.approval': '需要批准',
      'event.question': '提问 / 计划确认',
      condition: '触发条件',
      'condition.always': '总是',
      'condition.unfocused': '仅在窗口失焦时',
      test: '发送测试通知',
      'test.body': '测试通知：重命名完成，`cargo build` 验证通过。',
      'test.sent': '测试通知已创建。开了勿扰或前台是全屏应用时，Windows 不弹横幅，通知会留在通知中心。',
      'test.denied': '系统已禁止桌面通知。',
      'test.failed': '通知创建失败。',
      hint: '开了勿扰或前台是全屏应用时，Windows 不弹横幅，通知会留在通知中心（Win+N）。插件无法提供通知内嵌回复框。',
      loading: '正在读取设置…',
      unavailable: '当前 profile 不提供此设置。',
      readonly: '当前配置不接受修改。',
      saving: '正在保存…',
      saveFailed: '保存失败，请重试。',
      'status.default': '桌面通知尚未授权，发送测试通知时会请求权限。',
      'status.denied': '系统已禁止桌面通知。',
      'status.unsupported': '当前环境不支持系统桌面通知。',
      'diag.title': '诊断',
      'diag.none': '尚未观察到完成信号。',
      'diag.delivered': '通知已创建',
      'diag.focused': '已抑制：窗口处于聚焦状态',
      'diag.settings': '已抑制：该事件未启用',
      'diag.disabled': '已抑制：总开关已关闭',
      'diag.notCreated': '未创建：缺少通知权限',
      'diag.shown': '浏览器已确认显示',
      'diag.notShown': '尚未收到显示确认',
      'diag.errored': '收到错误事件',
      'diag.tag': '标签长度',
      'turn.finished': 'DSH 本轮任务已完成。',
      'turn.failed': 'DSH 本轮任务失败。',
    };

    // ---------- pure helpers ----------

    function flatten(text) {
      return String(text ?? '').replace(/\s+/g, ' ').trim();
    }

    function truncate(text, max) {
      const chars = Array.from(text);
      if (chars.length <= max) return text;
      return chars.slice(0, Math.max(0, max - 1)).join('') + '…';
    }

    /** A short, unique tag: Windows caps a toast Tag at 64 characters including the origin prefix. */
    function makeTag() {
      const tag = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      return tag.slice(0, MAX_TAG_CHARS);
    }

    function sameSignal(left, right) {
      if (left === right) return true;
      if (left === null || right === null) return false;
      return left.id === right.id && left.time === right.time && left.delivered === right.delivered
        && left.reason === right.reason && left.kind === right.kind && left.label === right.label
        && left.permission === right.permission && left.created === right.created
        && left.shown === right.shown && left.errored === right.errored && left.tagLength === right.tagLength;
    }

    function sameSettingsState(left, right) {
      if (left.status !== right.status || left.writable !== right.writable) return false;
      if (left.savingField !== right.savingField || left.errorKey !== right.errorKey) return false;
      if (left.testKey !== right.testKey || left.permission !== right.permission) return false;
      if (!sameSignal(left.lastSignal, right.lastSignal)) return false;
      for (const key of Object.keys(DEFAULTS)) {
        if (left.settings[key] !== right.settings[key]) return false;
      }
      return true;
    }

    function readNotificationPermission() {
      try {
        return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      } catch {
        return 'unsupported';
      }
    }

    // ---------- shared style tokens ----------

    const S = {
      row: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 0' },
      header: { display: 'flex', alignItems: 'center', gap: '8px' },
      rowText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px', paddingRight: '48px' },
      title: { fontSize: '14px', fontWeight: 400, lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
      desc: { fontSize: '12px', fontWeight: 400, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      group: { display: 'flex', flexDirection: 'column', gap: '6px' },
      groupLabel: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      options: { display: 'flex', flexWrap: 'wrap', gap: '6px 16px', alignItems: 'center' },
      checkLabel: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' },
      checkInput: { margin: 0, accentColor: 'var(--dsw-alias-brand-primary)', cursor: 'pointer' },
      note: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      alert: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
      testButton: { alignSelf: 'flex-start', height: '32px', padding: '0 12px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: '13px', cursor: 'pointer' },
    };

    function switchStyle(checked, disabled) {
      return {
        position: 'relative', flex: 'none', width: '36px', height: '20px', padding: '2px',
        boxSizing: 'border-box', border: 'none', borderRadius: '999px',
        background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'background 120ms ease',
      };
    }

    function switchKnobStyle(checked) {
      return {
        display: 'block', width: '16px', height: '16px', borderRadius: '50%',
        background: checked ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-switch-thumb)',
        transform: checked ? 'translateX(16px)' : 'none',
        transition: 'transform 120ms ease',
      };
    }

    function pillStyle(active, disabled) {
      return {
        height: '30px', padding: '0 12px', borderRadius: '8px', font: 'inherit', fontSize: '13px',
        cursor: disabled ? 'default' : 'pointer',
        border: active ? '1px solid var(--dsw-alias-brand-primary)' : '1px solid var(--dsw-alias-border-l1)',
        background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
        color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
        fontWeight: active ? 600 : 400,
        opacity: disabled ? 0.5 : 1,
      };
    }

    // ---------- settings row ----------

    function SettingsRow(props) {
      const { t, store, set, test } = props;
      const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
      const s = snapshot.settings;
      const isReady = snapshot.status === 'ready';
      const busy = snapshot.savingField !== null;
      const disabled = !isReady || !snapshot.writable || busy;

      const check = (field, label) => h('label', { style: { ...S.checkLabel, opacity: disabled ? 0.5 : 1 } },
        h('input', {
          type: 'checkbox',
          checked: s[field] === true,
          disabled,
          onChange: (event) => { void set(field, event.target.checked); },
          style: S.checkInput,
        }),
        label,
      );

      let statusNote = null;
      if (snapshot.status === 'loading') statusNote = t('loading');
      else if (snapshot.status === 'unavailable') statusNote = t('unavailable');
      else if (!snapshot.writable) statusNote = t('readonly');
      else if (busy) statusNote = t('saving');

      const showOptions = isReady && s.enabled === true;
      const permissionNote = isReady && s.enabled === true && snapshot.permission !== 'granted'
        ? t(`status.${snapshot.permission}`)
        : null;
      const signal = snapshot.lastSignal;
      const testFailed = snapshot.testKey === 'test.failed' || snapshot.testKey === 'test.denied';

      return h('div', { style: S.row },
        h('div', { style: S.header },
          h('div', { style: S.rowText },
            h('div', { style: S.title }, t('title')),
            h('div', { style: S.desc }, t('description')),
          ),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': s.enabled === true,
            'aria-label': t('enable'),
            disabled,
            onClick: () => { void set('enabled', !s.enabled); },
            style: switchStyle(s.enabled === true, disabled),
          }, h('span', { style: switchKnobStyle(s.enabled === true) })),
        ),
        statusNote !== null ? h('div', { style: S.note, role: 'status' }, statusNote) : null,
        showOptions
          ? h(React.Fragment, null,
            h('div', { style: S.group },
              h('div', { style: S.groupLabel }, t('events')),
              h('div', { style: S.options },
                check('turnComplete', t('event.turnComplete')),
                check('approval', t('event.approval')),
                check('question', t('event.question')),
              ),
            ),
            h('div', { style: S.group },
              h('div', { style: S.groupLabel }, t('condition')),
              h('div', { style: S.options },
                h('button', {
                  type: 'button',
                  'aria-pressed': s.condition !== 'unfocused',
                  disabled,
                  onClick: () => { void set('condition', 'always'); },
                  style: pillStyle(s.condition !== 'unfocused', disabled),
                }, t('condition.always')),
                h('button', {
                  type: 'button',
                  'aria-pressed': s.condition === 'unfocused',
                  disabled,
                  onClick: () => { void set('condition', 'unfocused'); },
                  style: pillStyle(s.condition === 'unfocused', disabled),
                }, t('condition.unfocused')),
              ),
            ),
            permissionNote !== null ? h('div', { style: S.note }, permissionNote) : null,
            h('div', { style: S.note }, t('hint')),
            h('button', { type: 'button', disabled, onClick: () => { void test(); }, style: { ...S.testButton, opacity: disabled ? 0.5 : 1 } }, t('test')),
            snapshot.errorKey !== null ? h('div', { style: S.alert, role: 'alert' }, t(snapshot.errorKey)) : null,
            snapshot.testKey !== null ? h('div', { style: testFailed ? S.alert : S.note, role: 'status' }, t(snapshot.testKey)) : null,
            h('div', { style: S.group },
              h('div', { style: S.groupLabel }, t('diag.title')),
              signal === null
                ? h('div', { style: S.note }, t('diag.none'))
                : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                    h('div', { style: signal.delivered ? S.note : S.alert },
                      `${new Date(signal.time).toLocaleTimeString()} · ${signal.label} · ${signal.delivered ? (signal.created ? t('diag.delivered') : t('diag.notCreated')) : t(`diag.${signal.reason ?? 'settings'}`)}`),
                    signal.delivered
                      ? h('div', { style: signal.errored ? S.alert : S.note },
                          `${signal.shown ? t('diag.shown') : t('diag.notShown')} · ${signal.errored ? t('diag.errored') : '—'} · ${t('diag.tag')}: ${signal.tagLength}`)
                      : null,
                  ),
            ),
          )
          : null,
      );
    }

    return {
      name: 'dsh-turn-notify',
      inject: ['slots', 'locale', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace'],

      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'turn-notify: dictionaries');
        const t = ctx.locale.bind(NS);

        // ---------- settings mirror (Host-backed settings document form) ----------

        let form = null;
        let settingsState = {
          settings: { ...DEFAULTS },
          status: 'loading',
          writable: false,
          savingField: null,
          errorKey: null,
          testKey: null,
          lastSignal: null,
          permission: readNotificationPermission(),
        };
        const settingsListeners = new Set();
        const settingsStore = {
          getSnapshot: () => settingsState,
          subscribe: (listener) => {
            settingsListeners.add(listener);
            return () => { settingsListeners.delete(listener); };
          },
        };

        const updateSettingsState = (patch) => {
          const next = { ...settingsState, ...patch, permission: readNotificationPermission() };
          if (sameSettingsState(settingsState, next)) return;
          settingsState = next;
          for (const listener of [...settingsListeners]) listener();
        };

        const refreshSettingsFromForm = () => {
          let snap;
          try {
            snap = form?.getSnapshot?.();
          } catch {
            snap = undefined;
          }
          const value = snap?.value;
          const bool = (key) => (typeof value?.[key] === 'boolean' ? value[key] : DEFAULTS[key]);
          const settings = value && typeof value === 'object'
            ? {
              enabled: bool('enabled'),
              turnComplete: bool('turnComplete'),
              approval: bool('approval'),
              question: bool('question'),
              condition: value.condition === 'unfocused' ? 'unfocused' : 'always',
            }
            : { ...DEFAULTS };
          updateSettingsState({
            settings,
            status: typeof snap?.status === 'string' ? snap.status : 'loading',
            writable: snap?.writable === true,
          });
        };

        const ensurePermission = async () => {
          try {
            if (typeof Notification === 'undefined') return 'unsupported';
            if (Notification.permission === 'granted') return 'granted';
            if (Notification.permission === 'denied') return 'denied';
            const result = await Notification.requestPermission();
            updateSettingsState({});
            return typeof result === 'string' ? result : readNotificationPermission();
          } catch {
            return readNotificationPermission();
          }
        };

        const setSetting = async (field, value) => {
          if (form === null) return false;
          updateSettingsState({ savingField: field, errorKey: null, testKey: null });
          try {
            const accepted = await Promise.resolve(form.set(field, value));
            if (accepted === true) {
              updateSettingsState({ savingField: null, errorKey: null });
              return true;
            }
            updateSettingsState({ savingField: null, errorKey: 'saveFailed' });
            return false;
          } catch (error) {
            console.warn('[turn-notify] could not save preference', error);
            updateSettingsState({ savingField: null, errorKey: 'saveFailed' });
            return false;
          }
        };

        // ---------- delivery ----------

        const isWindowFocused = () => typeof document !== 'undefined'
          && document.visibilityState === 'visible'
          && document.hasFocus();

        const openSession = (sessionId) => {
          try { window.focus(); } catch { /* ignore */ }
          try {
            ctx.uiWorkspace.openSession(sessionId);
          } catch (error) {
            console.warn('[turn-notify] could not open session', error);
          }
        };

        const patchSignal = (id, patch) => {
          const current = settingsState.lastSignal;
          if (current === null || current.id !== id) return;
          updateSettingsState({ lastSignal: { ...current, ...patch } });
        };

        const showSystemNotification = (n) => {
          const permission = readNotificationPermission();
          let created = false;
          try {
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              const notification = new Notification(n.title, { body: n.body, tag: n.tag, silent: false });
              created = true;
              notification.onshow = () => { patchSignal(n.id, { shown: true }); };
              notification.onerror = () => { patchSignal(n.id, { errored: true }); };
              notification.onclick = () => {
                try { notification.close(); } catch { /* ignore */ }
                if (n.sessionId) openSession(n.sessionId);
              };
            }
          } catch (error) {
            console.warn('[turn-notify] desktop notification failed', error);
            created = false;
          }
          return { created, permission };
        };

        const shouldDeliver = (kind) => {
          const s = settingsState.settings;
          if (!s.enabled) return 'disabled';
          if (kind === 'turn-complete' && !s.turnComplete) return 'settings';
          if (kind === 'approval' && !s.approval) return 'settings';
          if ((kind === 'question' || kind === 'plan-review' || kind === 'other') && !s.question) return 'settings';
          if (s.condition === 'unfocused' && isWindowFocused()) return 'focused';
          return null;
        };

        let signalSeq = 0;

        const recordSignal = (event, delivered, reason, sys) => {
          const known = event.kind === 'turn-complete' || event.kind === 'approval'
            || event.kind === 'question' || event.kind === 'plan-review' || event.kind === 'other';
          if (!known) return;
          updateSettingsState({
            lastSignal: {
              id: sys?.id ?? 0,
              time: Date.now(),
              label: sessionRow(event.sessionId)?.displayTitle ?? APP_TITLE,
              kind: event.kind,
              delivered,
              reason: reason ?? null,
              permission: sys?.permission ?? null,
              created: sys?.created === true,
              shown: false,
              errored: false,
              tagLength: sys?.tagLength ?? 0,
            },
          });
        };

        const deliver = (event, force) => {
          if (!force) {
            const blocked = shouldDeliver(event.kind);
            if (blocked !== null) {
              recordSignal(event, false, blocked, null);
              return;
            }
          }
          const id = ++signalSeq;
          const tag = makeTag();
          const attempt = showSystemNotification({
            ...event,
            id,
            tag,
            title: event.title !== undefined ? event.title : APP_TITLE,
          });
          recordSignal(event, true, null, { ...attempt, id, tagLength: tag.length });
        };

        const testNotification = async () => {
          const permission = await ensurePermission();
          if (permission !== 'granted') {
            updateSettingsState({
              testKey: permission === 'denied' ? 'test.denied' : permission === 'unsupported' ? 'status.unsupported' : 'status.default',
              errorKey: null,
            });
            return;
          }
          const attempt = showSystemNotification({
            id: ++signalSeq,
            tag: makeTag(),
            sessionId: null,
            kind: 'test',
            title: APP_TITLE,
            body: t('test.body'),
          });
          updateSettingsState({ testKey: attempt.created ? 'test.sent' : 'test.failed', errorKey: null });
        };

        // ---------- session content helpers ----------

        const sessionRow = (sessionId) => ctx.sessions.list.getSnapshot().byId[sessionId];
        const isSubagentSession = (sessionId) => sessionRow(sessionId)?.origin === 'subagent';

        /** Text of the last assistant reply in the session's loaded event window; synchronous. */
        const lastAssistantPreview = (binding) => {
          if (!binding) return '';
          try {
            const entries = binding.eventSource.getSnapshot().entries;
            for (let i = entries.length - 1; i >= 0; i -= 1) {
              const entry = entries[i];
              if (entry?.type !== 'event') continue;
              const event = entry.event;
              if (event?.type === 'user/message') break;
              if (event?.type !== 'assistant/message') continue;
              const content = event.data?.message?.content;
              if (!Array.isArray(content)) continue;
              const text = content
                .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
                .map((block) => block.text)
                .join(' ');
              if (text.trim() !== '') return text;
            }
          } catch (error) {
            console.warn('[turn-notify] could not read assistant preview', error);
          }
          return '';
        };

        const resolveApprovalReason = (pending) => {
          if (pending.displayReason && typeof pending.displayReason === 'object') {
            try {
              const resolved = ctx.locale.resolveText(pending.displayReason);
              if (typeof resolved === 'string' && resolved !== '') return resolved;
            } catch { /* ignore */ }
          }
          return typeof pending.reason === 'string' ? pending.reason : '';
        };

        const lastNotifyAt = new Map();

        const trimMap = (map) => {
          if (map.size <= 512) return;
          for (const key of map.keys()) {
            map.delete(key);
            if (map.size <= 256) break;
          }
        };

        const fireTurnComplete = (sessionId, failed) => {
          const now = Date.now();
          // One alert per turn: the status transition and the event watcher can both fire.
          if (now - (lastNotifyAt.get(sessionId) ?? 0) < DEDUPE_WINDOW_MS) return;
          lastNotifyAt.set(sessionId, now);
          trimMap(lastNotifyAt);
          const binding = ctx.sessions.binding(sessionId);
          const errorText = typeof binding?.session?.getSnapshot?.()?.lastAgentError === 'string'
            ? binding.session.getSnapshot().lastAgentError
            : '';
          const rowTitle = sessionRow(sessionId)?.displayTitle;
          let title;
          let body;
          if (failed || errorText !== '') {
            title = truncate(flatten(rowTitle ?? APP_TITLE), TITLE_PREVIEW_CHARS);
            body = errorText !== ''
              ? truncate(flatten(`Turn failed: ${errorText}`), REASON_PREVIEW_CHARS)
              : t('turn.failed');
          } else {
            const preview = lastAssistantPreview(binding);
            title = truncate(flatten(preview !== '' ? preview : (rowTitle ?? APP_TITLE)), TITLE_PREVIEW_CHARS);
            body = t('turn.finished');
          }
          deliver({ sessionId, kind: 'turn-complete', title, body });
        };

        const onPendingInteraction = (pending) => {
          const sessionId = pending.sessionId;
          if (pending.kind === 'approval') {
            const reason = resolveApprovalReason(pending);
            const tool = typeof pending.toolName === 'string' && pending.toolName !== '' ? pending.toolName : 'tool';
            const subject = reason !== '' ? `${tool}: ${reason}` : tool;
            deliver({
              sessionId,
              kind: 'approval',
              body: `Approval requested: ${truncate(flatten(subject), REASON_PREVIEW_CHARS)}`,
            });
            return;
          }
          if (pending.kind === 'question' || pending.kind === 'plan-review') {
            const first = Array.isArray(pending.questions) ? pending.questions[0] : undefined;
            const question = typeof first?.question === 'string' ? first.question : '';
            const prefix = pending.kind === 'plan-review' ? 'Plan ready for review: ' : 'Question: ';
            deliver({
              sessionId,
              kind: pending.kind,
              body: `${prefix}${truncate(flatten(question), QUESTION_PREVIEW_CHARS)}`,
            });
            return;
          }
          deliver({
            sessionId,
            kind: 'other',
            body: `Needs your attention: ${String(pending.kind ?? 'request')}`,
          });
        };

        // ---------- signals ----------

        const handleStatusChange = (before, after) => {
          for (const [sessionId, current] of after) {
            const previous = before.get(sessionId);
            if (isSubagentSession(sessionId)) continue;
            if (previous !== undefined && previous.running === true && current.running === false) {
              fireTurnComplete(sessionId, current.completionFailed === true);
            }
            const pending = current.pendingInteraction;
            if (pending !== undefined && pending !== null && pending.key !== previous?.pendingInteraction?.key) {
              onPendingInteraction(pending);
            }
          }
        };

        ctx.effect(() => {
          let previous = ctx.uiSession.sessionStatus.getSnapshot();
          const dispose = ctx.uiSession.sessionStatus.subscribe(() => {
            const next = ctx.uiSession.sessionStatus.getSnapshot();
            if (next === previous) return;
            const before = previous;
            previous = next;
            try {
              handleStatusChange(before, next);
            } catch (error) {
              console.warn('[turn-notify] status handling failed', error);
            }
          });
          return dispose;
        }, 'turn-notify: session status watcher');

        // The status table can miss completions (queued turns keep `running` true); the session
        // event window carries the authoritative `turn/end` for every session this page retains.

        const notifiedTurns = new Set();

        const noteTurnEnd = (sessionId, turn, failed) => {
          const key = `${sessionId}:${String(turn)}`;
          if (notifiedTurns.has(key)) return;
          notifiedTurns.add(key);
          trimMap(notifiedTurns);
          fireTurnComplete(sessionId, failed);
        };

        const watchedBindings = new Map();
        const attachBindingWatcher = (sessionId, binding) => {
          const existing = watchedBindings.get(sessionId);
          if (existing !== undefined && existing.binding === binding) return;
          if (existing !== undefined) {
            try { existing.offEvent(); } catch { /* ignore */ }
          }
          const offEvent = binding.eventSource.subscribe(() => {
            try {
              const change = binding.eventSource.getSnapshot().change;
              if (change.kind !== 'append') return;
              for (const entry of change.entries) {
                if (entry?.type === 'event' && entry.event?.type === 'turn/end') {
                  noteTurnEnd(sessionId, entry.event.data?.turn, entry.event.data?.reason?.kind === 'error');
                }
              }
            } catch { /* ignore */ }
          });
          watchedBindings.set(sessionId, { binding, offEvent });
        };
        const syncBindingWatchers = () => {
          const list = ctx.sessions.list.getSnapshot();
          const present = new Set();
          for (const id of Object.keys(list.byId)) {
            if (isSubagentSession(id)) continue;
            const bound = ctx.sessions.binding(id);
            if (bound !== undefined) {
              present.add(id);
              attachBindingWatcher(id, bound);
            }
          }
          for (const [id, watcher] of watchedBindings) {
            if (present.has(id) && watcher.binding === ctx.sessions.binding(id)) continue;
            try { watcher.offEvent(); } catch { /* ignore */ }
            watchedBindings.delete(id);
          }
        };
        ctx.effect(() => {
          const offList = ctx.sessions.list.subscribe(syncBindingWatchers);
          syncBindingWatchers();
          return () => {
            offList();
            for (const watcher of watchedBindings.values()) {
              try { watcher.offEvent(); } catch { /* ignore */ }
            }
            watchedBindings.clear();
          };
        }, 'turn-notify: binding turn watcher');

        // ---------- slots ----------

        ctx.inject(['configForms'], (scope) => {
          const configForm = scope.configForms.get(ENTRY_ID);
          form = configForm;
          scope.effect(() => {
            refreshSettingsFromForm();
            return configForm.subscribe(refreshSettingsFromForm);
          }, 'turn-notify: settings form');
          scope.effect(() => () => {
            if (form === configForm) {
              form = null;
              refreshSettingsFromForm();
            }
          }, 'turn-notify: settings form release');
          scope.slots.inject('settings.general.group.notifications.item', () => scope.slots.register({
            name: 'settings.general.group.notifications.item',
            id: 'turn-notify',
            order: 10,
            locale: NS,
            inject: () => ({ store: settingsStore, set: setSetting, test: testNotification }),
          }, SettingsRow));
        });
      },
    };
  },
});
