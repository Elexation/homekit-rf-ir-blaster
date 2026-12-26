// Learn modal (shared by dashboard and device pages); the opener passes config/rev and refreshes via onSaved.

window.BlasterLearn = (function () {
	'use strict';

	var UI = window.BlasterUI;
	var Data = window.BlasterData;
	var Form = window.BlasterForm;
	var NAME_MAX = UI.NAME_MAX;
	var MAX_DEVICES = 32;
	var SERVICES = ['Switch', 'Outlet', 'LightBulb', 'Fan', 'Television', 'WindowCovering'];

	// One learn at a time, matching the device's single-learn lock.
	var active = false;
	var seq = 0;

	var FAIL = {
		offline: {
			title: 'Could not reach the device',
			note: 'Check that it has power and Wi-Fi, then try again.',
			retry: true
		},
		noisy: {
			title: 'Couldn’t read that signal',
			note: 'Move the remote closer to the blaster, then press the same button several times with a short pause between presses.',
			retry: true
		},
		timeout: {
			title: 'Nothing captured',
			note: 'No signal arrived. Check the remote’s battery and try again.',
			retry: true
		},
		rolling: {
			title: 'This remote can’t be learned',
			note: 'Every press sends a new rolling code, so a captured one is already spent when it is replayed.',
			retry: false
		}
	};

	function head(title, step) {
		var dots = [1, 2, 3].map(function (n) {
			return '<span class="modal__dot' + (n === step ? ' is-active' : '') + '"></span>';
		}).join('');
		return '<div class="modal__head"><div class="modal__title">' + title + '</div>' +
			'<div class="modal__dots">' + dots + '</div></div>';
	}

	// Bar heights quantized to the shortest pulse; even index = mark.
	function bars(pulses) {
		var vals = pulses.slice(0, 32);
		var min = Math.min.apply(null, vals);
		return '<div class="learn-bars">' + vals.map(function (v, i) {
			var b = v <= min * 1.5 ? 1 : v <= min * 3 ? 2 : v <= min * 8 ? 3 : 4;
			return '<span class="learn-bar--' + b + (i % 2 === 0 ? ' is-mark' : '') + '"></span>';
		}).join('') + '</div>';
	}

	function readMeta(code) {
		var detail = code.kind === 'ir'
			? 'Carrier <strong>' + (code.carrierHz / 1000) + ' kHz</strong>'
			: 'Frequency <strong>' + (parseInt(code.freqMHz, 10) || 0) + ' MHz</strong>';
		return '<div class="learn-read__meta">' +
			'<span>Band <strong>' + (code.kind === 'ir' ? 'IR' : 'RF') + '</strong></span>' +
			'<span>' + detail + '</span>' +
			'<span>Pulses <strong>' + code.pulses.length + '</strong></span>' +
		'</div>';
	}

	function open(opts) {
		if (active) return;
		active = true;
		var state = {
			step: 'listen',
			code: null,
			reason: 'noisy',
			target: opts.deviceId != null ? String(opts.deviceId) : 'new',
			service: 'Switch',
			command: null
		};
		var closed = false;
		var m = UI.openModal({ role: 'dialog', label: 'Listening for a signal', onDismiss: close });
		var modal = m.modal;

		function close() {
			if (closed) return;
			closed = true;
			if (state.step === 'listen') Data.cancelLearn();
			seq += 1; // orphans any in-flight capture resolution
			active = false;
			m.close();
		}

		function arm() {
			var token = ++seq;
			Data.startLearn().then(function (res) {
				if (token !== seq || state.step !== 'listen') return;
				if (res.ok) {
					state.code = res.code;
					setStep('captured');
				} else {
					state.reason = res.reason;
					setStep('fail');
				}
			});
		}

		function focusStep() {
			var el = modal.querySelector('[data-autofocus]');
			if (el) el.focus();
		}

		function setStep(step) {
			state.step = step;
			modal.className = 'modal' + (step === 'fail' ? ' learn--fail' : '');
			if (step === 'listen') renderListen();
			else if (step === 'captured') renderCaptured();
			else if (step === 'fail') renderFail();
			else renderAssign();
			focusStep();
			if (step === 'listen') arm();
		}

		function renderListen() {
			modal.innerHTML = head('Listening for a signal', 1) +
				'<div class="learn-pulse"><div class="learn-pulse__ring"><div class="learn-pulse__core">' +
					UI.icon('i-signal', 30) + '</div></div></div>' +
				'<p class="learn-instr">Point the original remote at the blaster and press the button you want to capture a few times, with a short pause between presses.</p>' +
				'<div class="modal__actions"><button class="btn btn--ghost" data-cancel data-autofocus>Cancel</button></div>';
			modal.setAttribute('aria-label', 'Listening for a signal');
			modal.querySelector('[data-cancel]').addEventListener('click', close);
		}

		function renderCaptured() {
			modal.innerHTML = head('Signal captured', 2) +
				'<div class="learn-read">' + bars(state.code.pulses) + readMeta(state.code) + '</div>' +
				'<div class="learn-note learn-note--good">' + UI.icon('i-check', 16) +
					'<span>Clean read, matched 3 of 3 repeats.</span></div>' +
				'<div class="modal__actions">' +
					'<button class="btn btn--ghost" data-retry>' + UI.icon('i-refresh', 15) + 'Re-capture</button>' +
					'<button class="btn btn--primary" data-accept data-autofocus>Use this code</button>' +
				'</div>';
			modal.setAttribute('aria-label', 'Signal captured');
			modal.querySelector('[data-retry]').addEventListener('click', function () { setStep('listen'); });
			modal.querySelector('[data-accept]').addEventListener('click', function () { setStep('assign'); });
		}

		function renderFail() {
			var f = FAIL[state.reason] || FAIL.noisy;
			var actions = f.retry
				? '<button class="btn btn--ghost" data-cancel>Cancel</button>' +
					'<button class="btn btn--primary" data-retry data-autofocus>' + UI.icon('i-refresh', 15) + 'Try again</button>'
				: '<button class="btn btn--ghost" data-cancel data-autofocus>Close</button>';
			modal.innerHTML = head(f.title, 1) +
				'<div class="learn-note learn-note--warn">' + UI.icon('i-signal', 16) +
					'<span>' + f.note + '</span></div>' +
				'<div class="modal__actions">' + actions + '</div>';
			modal.setAttribute('aria-label', f.title);
			modal.querySelector('[data-cancel]').addEventListener('click', close);
			var retry = modal.querySelector('[data-retry]');
			if (retry) retry.addEventListener('click', function () { setStep('listen'); });
		}

		function renderAssign() {
			// Device page: target is locked, no picker.
			var locked = opts.deviceId != null ? Data.findDevice(opts.config, opts.deviceId) : null;
			// Per-slot learn: the command is fixed too, so lock it and skip the picker.
			var lockedCmd = opts.command || null;
			var cmdField = lockedCmd
				? '<div class="form-field">' +
						'<div class="ctl__label">Command</div>' +
						'<div class="field">' + UI.escapeHtml(UI.commandLabel(lockedCmd)) + '</div>' +
					'</div>'
				: '<div class="form-field" data-cmd-field>' +
						'<label class="ctl__label" for="learn-cmd">Command</label>' +
						'<div data-dd-command></div>' +
					'</div>' +
					'<div class="form-field" data-cmd-full hidden>' +
						'<div class="learn-note learn-note--warn">' + UI.icon('i-signal', 16) +
							'<span>This device already has every command its type supports. To replace a code, delete that command first. If one is marked “Not learned”, use its Learn button on the device page.</span></div>' +
					'</div>';
			var deviceField = '';
			if (locked) {
				deviceField = '<div class="form-field">' +
					'<div class="ctl__label">Device</div>' +
					'<div class="field">' + UI.icon(UI.serviceIcon(locked.service), 16) + UI.escapeHtml(locked.name) + '</div>' +
				'</div>';
			} else if (opts.config.devices.length > 0) {
				deviceField = '<div class="form-field">' +
					'<label class="ctl__label" for="learn-device">Device</label>' +
					'<div data-dd-device></div>' +
				'</div>';
			}
			modal.innerHTML = head('Name &amp; assign', 3) +
				cmdField +
				deviceField +
				'<div class="form-field" data-new-name hidden>' +
					'<label class="ctl__label" for="learn-dev-name">Device name</label>' +
					'<input class="input" id="learn-dev-name" type="text" maxlength="' + NAME_MAX + '" placeholder="Living room TV">' +
					'<div class="field-error" data-dev-err hidden></div>' +
				'</div>' +
				'<div class="form-field" data-new-service hidden>' +
					'<label class="ctl__label" for="learn-service">Type</label>' +
					'<div data-dd-service></div>' +
				'</div>' +
				'<div class="modal__actions">' +
					'<button class="btn btn--ghost" data-back>Back</button>' +
					'<button class="btn btn--primary" data-save' + (lockedCmd ? ' data-autofocus' : '') + '>Save command</button>' +
				'</div>';
			modal.setAttribute('aria-label', 'Name & assign');

			function refreshNew() {
				var isNew = !locked && state.target === 'new';
				modal.querySelector('[data-new-name]').hidden = !isNew;
				modal.querySelector('[data-new-service]').hidden = !isNew;
			}
			function resolveTargetDevice() {
				if (locked) return locked;
				if (state.target !== 'new') return Data.findDevice(opts.config, state.target);
				return null;
			}
			// Offer only valid command names not already used on the target; if none, hide the picker and block Save.
			function refreshCommandOptions() {
				var dev = resolveTargetDevice();
				var service = dev ? dev.service : state.service;
				var used = dev ? dev.commands : {};
				var avail = UI.commandsForService(service).filter(function (c) {
					return !Object.prototype.hasOwnProperty.call(used, c.value);
				});
				var field = modal.querySelector('[data-cmd-field]');
				var full = modal.querySelector('[data-cmd-full]');
				var saveBtn = modal.querySelector('[data-save]');
				if (!avail.length) {
					field.hidden = true;
					full.hidden = false;
					saveBtn.disabled = true;
					state.command = null;
					return;
				}
				field.hidden = false;
				full.hidden = true;
				saveBtn.disabled = false;
				if (!state.command || avail.every(function (c) { return c.value !== state.command; })) {
					state.command = avail[0].value;
				}
				var host = modal.querySelector('[data-dd-command]');
				UI.buildDropdown(host, avail, state.command, 'learn-cmd', 'Command', function (v) { state.command = v; });
				var btn = host.querySelector('.dropdown__btn');
				if (btn) btn.setAttribute('data-autofocus', '');
			}
			var devHost = modal.querySelector('[data-dd-device]');
			if (devHost) {
				var items = opts.config.devices.map(function (d) {
					return { value: String(parseInt(d.id, 10) || 0), label: d.name, icon: UI.serviceIcon(d.service) };
				});
				items.push({ value: 'new', label: 'New device…', icon: 'i-plus' });
				UI.buildDropdown(devHost, items, state.target, 'learn-device', 'Device', function (v) {
					state.target = v;
					refreshNew();
					refreshCommandOptions();
				});
			}
			UI.buildDropdown(modal.querySelector('[data-dd-service]'), SERVICES.map(function (s) {
				return { value: s, label: UI.serviceLabel(s), icon: UI.serviceIcon(s) };
			}), state.service, 'learn-service', 'Type', function (v) {
				state.service = v;
				refreshCommandOptions();
			});
			if (lockedCmd) {
				state.command = lockedCmd;
			} else {
				refreshNew();
				refreshCommandOptions();
			}
			modal.querySelector('[data-back]').addEventListener('click', function () { setStep('captured'); });
			modal.querySelector('[data-save]').addEventListener('click', save);
		}

		function save() {
			var name = state.command;
			if (!name) return; // every valid command already learned; Save is disabled
			var isNew = state.target === 'new';
			var target = isNew ? null : Data.findDevice(opts.config, state.target);

			var devName = '';
			if (isNew) {
				var devEl = modal.querySelector('#learn-dev-name');
				var devErr = modal.querySelector('[data-dev-err]');
				devName = devEl.value.trim();
				var msg = null;
				if (!devName) msg = 'Enter a device name.';
				else if (UI.nameTooLong(devName)) msg = 'Name is too long. Accents and emoji take extra room.';
				else if (opts.config.devices.length >= MAX_DEVICES) msg = 'The device limit (' + MAX_DEVICES + ') is reached.';
				Form.showError(devEl, devErr, msg);
				if (msg) {
					devEl.focus();
					return;
				}
			}

			var write;
			if (isNew) {
				var commands = {};
				commands[name] = state.code;
				write = Data.addDevice({
					name: devName,
					service: state.service,
					commands: commands
				}, opts.rev);
			} else {
				var cmds = {};
				Object.keys(target.commands).forEach(function (k) { cmds[k] = target.commands[k]; });
				// keep the slot's repeat settings
				cmds[name] = Object.assign({}, target.commands[name], state.code);
				write = Data.saveDevice(target.id, { commands: cmds }, opts.rev);
			}
			UI.busy(modal.querySelector('[data-save]'), write).then(function (res) {
				if (UI.writeFailed(res)) return;
				close();
				UI.toast('Saved.');
				if (opts.onSaved) opts.onSaved(res);
			});
		}

		setStep('listen');
		m.show(modal.querySelector('[data-autofocus]'));
	}

	return { open: open };
})();
