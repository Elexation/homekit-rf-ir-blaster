// Device detail page; every write carries the loaded rev so a second tab can't clobber it.

(function () {
	'use strict';

	var UI = window.BlasterUI;
	var Data = window.BlasterData;
	var Form = window.BlasterForm;
	var NAME_MAX = UI.NAME_MAX;
	var REPEAT_MAX = 10;
	var DELAY_MAX = 5000;

	var state = { config: null, rev: 0, id: null, editing: null };

	function qid() {
		var m = /[?&]id=(\d+)/.exec(location.search);
		return m ? m[1] : null;
	}

	function device() { return Data.findDevice(state.config, state.id); }

	function afterWrite(res, okMsg, onOk) {
		if (UI.writeFailed(res)) return;
		state.rev = res.rev;
		state.config = res.config;
		if (okMsg) UI.toast(okMsg);
		if (onOk) onOk();
	}

	function header(d) {
		var count = UI.commandCount(d);
		var learned = UI.learnedCount(d);
		var pill;
		if (count === 0) pill = '<span class="pill pill--quiet">No commands</span>';
		else if (learned === count) pill = '<span class="pill pill--good"><span class="pill__dot"></span>Ready</span>';
		else pill = '<span class="pill pill--quiet">' + (count - learned) + ' not learned</span>';
		return '<header class="page__header">' +
			'<a class="pill pill--plain page__back" href="dashboard.html" aria-label="Back">' + UI.icon('i-back', 17) + '</a>' +
			'<div class="badge badge--lg' + (learned > 0 ? ' is-active' : '') + '">' + UI.icon(UI.serviceIcon(d.service), 20) + '</div>' +
			'<div class="page__grow">' +
				'<h1 class="page__title">' + UI.escapeHtml(d.name) + '</h1>' +
				'<div class="page__meta">' + UI.escapeHtml(UI.serviceLabel(d.service)) + ' · ' + count + (count === 1 ? ' command' : ' commands') + '</div>' +
			'</div>' + pill +
		'</header>';
	}

	function deviceCard(d) {
		return '<div class="card dev-card">' +
			'<div class="dev-form">' +
				'<div class="form-field">' +
					'<label class="ctl__label" for="dev-name">Name</label>' +
					'<input class="input" id="dev-name" type="text" maxlength="' + NAME_MAX + '" value="' + UI.escapeHtml(d.name) + '">' +
					'<div class="field-error" data-name-err hidden></div>' +
				'</div>' +
				'<button class="btn btn--primary" data-save-device>' + UI.icon('i-check', 16) + 'Save changes</button>' +
			'</div>' +
			'<div class="ctl">' +
				'<div class="ctl__grow">' +
					'<div class="ctl__label">Delete device</div>' +
					'<div class="ctl__hint">Also removed from the Home app.</div>' +
				'</div>' +
				'<button class="btn btn--danger" data-delete-device>' + UI.icon('i-trash', 16) + 'Delete</button>' +
			'</div>' +
		'</div>';
	}

	function commandRow(c) {
		var rc = parseInt(c.repeatCount, 10) || 1;
		var rd = parseInt(c.repeatDelayMs, 10) || 0;
		if (state.editing === c.name) {
			return '<div class="list__row">' +
				'<div class="cmd__editor">' +
					'<div data-dd-cmd></div>' +
					'<div class="cmd__opts">' +
						'<label class="ctl__label" for="cmd-repeat">Times to send</label>' +
						'<input class="input cmd__num" id="cmd-repeat" type="number" min="1" max="' + REPEAT_MAX + '" value="' + rc + '" data-repeat-input>' +
						'<label class="ctl__label" for="cmd-delay">Pause between sends (ms)</label>' +
						'<input class="input cmd__num" id="cmd-delay" type="number" min="0" max="' + DELAY_MAX + '" step="50" value="' + rd + '" data-delay-input>' +
					'</div>' +
					'<div class="field-error" data-cmd-err hidden></div>' +
					'<div class="cmd__opts-actions">' +
						'<button class="btn btn--soft" data-cmd-save="' + UI.escapeHtml(c.name) + '">Save</button>' +
						'<button class="btn btn--ghost" data-rename-cancel>Cancel</button>' +
					'</div>' +
				'</div>' +
			'</div>';
		}
		var badge = rc > 1
			? '<span class="cmd__repeat">×' + rc + (rd ? ' · ' + rd + ' ms' : '') + '</span>'
			: '';
		var name = UI.escapeHtml(c.name);
		var label = UI.escapeHtml(UI.commandLabel(c.name));
		if (!UI.isLearned(c)) {
			return '<div class="list__row list__row--unlearned">' +
				'<div class="list__grow">' +
					'<div class="cmd__name">' + label +
						'<span class="pill pill--warn pill--xs">Not learned</span></div>' +
				'</div>' +
				'<div class="cmd__actions">' +
					'<button class="btn btn--soft btn--sm" data-learn-cmd="' + name + '" aria-label="Learn ' + label + '">' + UI.icon('i-plus', 15) + 'Learn</button>' +
					'<button class="icon-btn" data-delete-cmd="' + name + '" aria-label="Delete ' + label + '">' + UI.icon('i-trash', 16) + '</button>' +
				'</div>' +
			'</div>';
		}
		return '<div class="list__row">' +
			'<div class="list__grow">' +
				'<div>' + label + badge + '</div>' +
				'<div class="cmd__detail">' + UI.escapeHtml(UI.codeDetail(c)) + '</div>' +
			'</div>' +
			'<div class="cmd__actions">' +
				'<button class="btn btn--ghost btn--sm" data-edit="' + name + '" aria-label="Edit ' + label + '">Edit</button>' +
				'<button class="icon-btn" data-delete-cmd="' + name + '" aria-label="Delete ' + label + '">' + UI.icon('i-trash', 16) + '</button>' +
			'</div>' +
		'</div>';
	}

	function commandsCard(d) {
		var rows = UI.commandList(d);
		var body = rows.length
			? '<div class="list">' + rows.map(commandRow).join('') + '</div>'
			: '<div class="cmds-empty">No commands yet. Choose “Learn a command”, then press a button on the original remote.</div>';
		return '<div class="card cmds-card">' +
			'<div class="cmds-card__head">' +
				'<h2 class="section-title" data-cmds-title tabindex="-1">Learned commands</h2>' +
				'<button class="btn btn--soft btn--sm" data-action="learn">' + UI.icon('i-plus', 15) + 'Learn a command</button>' +
			'</div>' + body +
		'</div>';
	}

	// Unsaved input, so a re-render does not lose it.
	function readDrafts() {
		var d = device();
		var nameEl = document.getElementById('dev-name');
		var ddHost = document.querySelector('[data-dd-cmd]');
		return {
			name: d && nameEl && nameEl.value.trim() !== nameEl.defaultValue ? nameEl.value : null,
			editor: ddHost && {
				command: ddHost.getAttribute('data-editing'),
				value: ddHost.getAttribute('data-value'),
				repeat: document.querySelector('[data-repeat-input]').value,
				delay: document.querySelector('[data-delay-input]').value
			}
		};
	}

	// focusSel: element to focus afterwards, since the old one is gone.
	function render(focusSel) {
		var page = document.querySelector('[data-page]');
		var d = device();
		var drafts = readDrafts();
		if (!d) {
			page.innerHTML = '<div class="card"><div class="empty">' +
				'<div class="empty__badge">' + UI.icon('i-signal', 34) + '</div>' +
				'<div><h1 class="empty__title">Device not found</h1>' +
				'<div class="empty__text">It may have been deleted or replaced by a restored backup. Choose a device from the dashboard.</div></div>' +
				'<a class="btn btn--primary" href="dashboard.html">Back to dashboard</a>' +
			'</div></div>';
			return;
		}
		page.innerHTML = header(d) +
			'<div class="dev-grid">' + deviceCard(d) + commandsCard(d) + '</div>';
		document.title = d.name;
		if (drafts.name !== null && drafts.name.trim() !== d.name) document.getElementById('dev-name').value = drafts.name;
		var sameEditor = drafts.editor && drafts.editor.command === state.editing ? drafts.editor : null;
		if (sameEditor) {
			document.querySelector('[data-repeat-input]').value = sameEditor.repeat;
			document.querySelector('[data-delay-input]').value = sameEditor.delay;
		}
		wire(sameEditor && sameEditor.value);
		var target = focusSel && page.querySelector(focusSel);
		if (target) target.focus();
	}

	function saveDevice() {
		var nameEl = document.getElementById('dev-name');
		var name = nameEl.value.trim();
		var nameErr = document.querySelector('[data-name-err]');
		var msg = null;
		if (!name) msg = 'Enter a device name.';
		else if (UI.nameTooLong(name)) msg = 'Name is too long. Accents and emoji take extra room.';
		Form.showError(nameEl, nameErr, msg);
		if (msg) {
			nameEl.focus();
			return;
		}
		UI.busy(document.querySelector('[data-save-device]'), Data.saveDevice(state.id, { name: name }, state.rev))
			.then(function (res) { afterWrite(res, 'Saved.', function () { render('[data-save-device]'); }); });
	}

	function deleteDevice() {
		var d = device();
		UI.confirmDialog({
			title: 'Delete “' + d.name + '”?',
			message: 'It also disappears from the Home app. Any Home app scenes or automations that use it will stop working until you remove or update them.',
			confirmLabel: 'Delete',
			danger: true
		}).then(function (ok) {
			if (!ok) return;
			Data.deleteDevice(state.id, state.rev).then(function (res) {
				if (res.conflict || res.rejected) { afterWrite(res); return; }
				location.href = 'dashboard.html';
			});
		});
	}

	function editButton(name) { return '[data-edit="' + CSS.escape(name) + '"]'; }

	// Persist the command's name, send count, and gap in one write, preserving the learned code.
	function saveCommand(oldName) {
		var ddHost = document.querySelector('[data-dd-cmd]');
		var repeatEl = document.querySelector('[data-repeat-input]');
		var delayEl = document.querySelector('[data-delay-input]');
		var err = document.querySelector('[data-cmd-err]');
		var newName = ddHost ? ddHost.getAttribute('data-value') : oldName;
		var repeat = parseInt(repeatEl.value, 10);
		var delay = parseInt(delayEl.value, 10);
		var cmds = device().commands;
		Form.showError(repeatEl, err, null);
		Form.showError(delayEl, err, null);
		function fail(el, msg) { Form.showError(el, err, msg); el.focus(); }
		if (newName !== oldName && Object.prototype.hasOwnProperty.call(cmds, newName)) {
			fail(ddHost.querySelector('.dropdown__btn'), 'A command named “' + UI.commandLabel(newName) + '” already exists.'); return;
		}
		if (!(repeat >= 1 && repeat <= REPEAT_MAX)) { fail(repeatEl, 'Times to send must be between 1 and ' + REPEAT_MAX + '.'); return; }
		if (!(delay >= 0 && delay <= DELAY_MAX)) { fail(delayEl, 'The pause must be between 0 and ' + DELAY_MAX + ' ms.'); return; }
		var out = {};
		Object.keys(cmds).forEach(function (k) {
			var key = k === oldName ? newName : k;
			out[key] = k === oldName
				? Object.assign({}, cmds[k], { repeatCount: repeat, repeatDelayMs: delay })
				: cmds[k];
		});
		UI.busy(document.querySelector('[data-cmd-save]'), Data.saveDevice(state.id, { commands: out }, state.rev))
			.then(function (res) { afterWrite(res, 'Saved.', function () { state.editing = null; render(editButton(newName)); }); });
	}

	function deleteCommand(name) {
		UI.confirmDialog({
			title: 'Delete the command “' + UI.commandLabel(name) + '”?',
			message: UI.isLearned(device().commands[name])
				? 'The learned code is erased. To get it back you will need to learn it again from the original remote.'
				: null,
			confirmLabel: 'Delete',
			danger: true
		}).then(function (ok) {
			if (!ok) return;
			var cmds = device().commands;
			var out = {};
			Object.keys(cmds).forEach(function (k) { if (k !== name) out[k] = cmds[k]; });
			Data.saveDevice(state.id, { commands: out }, state.rev)
				.then(function (res) { afterWrite(res, 'Deleted.', function () { render('[data-cmds-title]'); }); });
		});
	}

	// draftCommand: unsaved pick in the open editor, if any.
	function wire(draftCommand) {
		var page = document.querySelector('[data-page]');
		var saveBtn = page.querySelector('[data-save-device]');
		if (saveBtn) saveBtn.addEventListener('click', saveDevice);
		var delBtn = page.querySelector('[data-delete-device]');
		if (delBtn) delBtn.addEventListener('click', deleteDevice);

		page.querySelectorAll('[data-edit]').forEach(function (b) {
			b.addEventListener('click', function () { state.editing = b.getAttribute('data-edit'); render('.dropdown__btn'); });
		});
		page.querySelectorAll('[data-cmd-save]').forEach(function (b) {
			b.addEventListener('click', function () { saveCommand(b.getAttribute('data-cmd-save')); });
		});
		var cancel = page.querySelector('[data-rename-cancel]');
		if (cancel) cancel.addEventListener('click', function () {
			var name = state.editing;
			state.editing = null;
			render(editButton(name));
		});
		var ddHost = page.querySelector('[data-dd-cmd]');
		if (ddHost) {
			var d = device();
			var editing = state.editing;
			var used = {};
			Object.keys(d.commands).forEach(function (k) { if (k !== editing) used[k] = true; });
			var cmdOpts = UI.commandsForService(d.service).filter(function (o) { return !used[o.value]; });
			if (!cmdOpts.some(function (o) { return o.value === editing; })) {
				cmdOpts.unshift({ value: editing, label: UI.commandLabel(editing) });
			}
			ddHost.setAttribute('data-editing', editing);
			// Draft pick learned meanwhile? Fall back to the original.
			var picked = draftCommand && !used[draftCommand] ? draftCommand : editing;
			UI.buildDropdown(ddHost, cmdOpts, picked, 'cmd-name-edit', 'Command');
		}

		page.querySelectorAll('[data-delete-cmd]').forEach(function (b) {
			b.addEventListener('click', function () { deleteCommand(b.getAttribute('data-delete-cmd')); });
		});
		page.querySelectorAll('[data-learn-cmd]').forEach(function (b) {
			b.addEventListener('click', function () {
				window.BlasterLearn.open({
					config: state.config,
					rev: state.rev,
					deviceId: state.id,
					command: b.getAttribute('data-learn-cmd'),
					onSaved: function (res) {
						state.config = res.config;
						state.rev = res.rev;
						render('[data-cmds-title]');
					}
				});
			});
		});
		var learn = page.querySelector('[data-action="learn"]');
		if (learn) learn.addEventListener('click', function () {
			window.BlasterLearn.open({
				config: state.config,
				rev: state.rev,
				deviceId: state.id,
				onSaved: function (res) {
					state.config = res.config;
					state.rev = res.rev;
					render('[data-cmds-title]');
				}
			});
		});
	}

	state.id = qid();
	Data.getConfig().then(function (r) {
		state.config = r.config;
		state.rev = r.rev;
		render();
	}).catch(function () { UI.loadFailed(document.querySelector('[data-page]'), true); });
})();
