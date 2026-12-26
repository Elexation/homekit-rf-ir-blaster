// Shared render helpers for the config pages.

window.BlasterUI = (function () {
	'use strict';

	var NAME_MAX = 32;

	// HomeKit service -> sprite symbol id.
	var SERVICE_ICON = {
		Television: 'i-tv',
		Fan: 'i-fan',
		LightBulb: 'i-bulb',
		Switch: 'i-switch',
		Outlet: 'i-outlet',
		WindowCovering: 'i-blinds'
	};

	var SERVICE_LABEL = {
		Television: 'Television',
		Fan: 'Fan',
		LightBulb: 'Light',
		Switch: 'Switch',
		Outlet: 'Outlet',
		WindowCovering: 'Window covering'
	};

	function serviceIcon(service) { return SERVICE_ICON[service] || 'i-zap'; }
	function serviceLabel(service) { return SERVICE_LABEL[service] || 'Device'; }

	// Command-name dispatch contract; MUST mirror firePower/keyCommand + the WindowCovering
	// up/down/stop map and the TV speaker's volume_up/volume_down in
	// src/accessory_builder.cpp (any other name never transmits).
	var POWER_CMDS = [
		{ value: 'on', label: 'On' },
		{ value: 'off', label: 'Off' },
		{ value: 'toggle', label: 'Toggle' }
	];
	var COMMANDS = {
		Switch: POWER_CMDS,
		Outlet: POWER_CMDS,
		LightBulb: POWER_CMDS,
		Fan: POWER_CMDS,
		WindowCovering: [
			{ value: 'up', label: 'Open' },
			{ value: 'down', label: 'Close' },
			{ value: 'stop', label: 'Stop' }
		],
		Television: POWER_CMDS.concat([
			{ value: 'key_up', label: 'Up' },
			{ value: 'key_down', label: 'Down' },
			{ value: 'key_left', label: 'Left' },
			{ value: 'key_right', label: 'Right' },
			{ value: 'key_select', label: 'Select' },
			{ value: 'key_back', label: 'Back' },
			{ value: 'key_play_pause', label: 'Play / pause' },
			{ value: 'key_info', label: 'Info' },
			{ value: 'volume_up', label: 'Volume up' },
			{ value: 'volume_down', label: 'Volume down' }
		])
	};
	var COMMAND_LABEL = {};
	Object.keys(COMMANDS).forEach(function (svc) {
		COMMANDS[svc].forEach(function (c) { COMMAND_LABEL[c.value] = c.label; });
	});

	function commandsForService(service) { return COMMANDS[service] || []; }
	function commandLabel(name) { return COMMAND_LABEL[name] || name; }

	function escapeHtml(s) {
		return String(s == null ? '' : s)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&#39;');
	}

	function icon(id, size) {
		var s = size || 18;
		return '<svg class="icon" width="' + s + '" height="' + s + '">' +
			'<use href="#' + id + '"></use></svg>';
	}

	function isLearned(cmd) { return cmd && cmd.kind && cmd.kind !== 'none'; }

	function protoLabel(cmd) {
		if (!cmd) return null;
		if (cmd.kind === 'ir') return 'IR';
		if (cmd.kind === 'rf') return cmd.freqMHz === 315 ? 'RF 315' : 'RF 433';
		return null;
	}

	function codeDetail(cmd) {
		if (!cmd || cmd.kind === 'none' || !cmd.kind) return 'Not learned';
		if (cmd.kind === 'ir') {
			var khz = cmd.carrierHz ? (cmd.carrierHz / 1000) : 0;
			return 'IR · ' + khz + ' kHz';
		}
		return 'RF · ' + (cmd.freqMHz || 0) + ' MHz';
	}

	function commandList(device) {
		return Object.keys(device.commands).map(function (name) {
			var c = device.commands[name];
			return {
				name: name, kind: c.kind, freqMHz: c.freqMHz,
				carrierHz: c.carrierHz, rolling: c.rolling, pulses: c.pulses,
				repeatCount: c.repeatCount, repeatDelayMs: c.repeatDelayMs
			};
		});
	}

	// Count UTF-8 bytes, like the device's limit.
	function nameTooLong(name) {
		return new TextEncoder().encode(name).length > NAME_MAX;
	}

	function commandCount(device) { return Object.keys(device.commands).length; }

	function learnedCount(device) {
		return commandList(device).filter(isLearned).length;
	}

	function deviceProtos(device) {
		var order = ['IR', 'RF 433', 'RF 315'];
		var seen = {};
		commandList(device).forEach(function (c) {
			var p = protoLabel(c);
			if (p) seen[p] = true;
		});
		return order.filter(function (p) { return seen[p]; });
	}

	function setActiveNav(name) {
		var els = document.querySelectorAll('[data-nav]');
		for (var i = 0; i < els.length; i++) {
			if (els[i].getAttribute('data-nav') === name) els[i].classList.add('is-active');
		}
	}

	var toastTimer = null;
	// Errors stay longer: they need reading.
	function toast(msg, isError) {
		var el = document.querySelector('[data-toast]');
		if (!el) return;
		el.textContent = msg;
		el.classList.add('is-visible');
		clearTimeout(toastTimer);
		toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, isError ? 8000 : 2400);
	}

	var NOT_SAVED = {
		size: 'Not saved. There are too many stored codes. Delete some and try again.',
		store: 'Not saved. The device storage may be full. Delete unused commands or devices and try again.',
		forbidden: 'Not saved. Reload the page and try again.',
		busy: 'Still saving the last change. Try again in a moment.',
		network: 'Could not reach the device, so the change may not be saved. Reload the page to check.',
		unreadable: 'Not saved. The stored settings could not be read. Choose “Start fresh” at the top of the dashboard first.'
	};

	function toastNotSaved(res) {
		toast(NOT_SAVED[res.error] || 'Not saved. A value is not valid. Check your changes and try again.', true);
	}

	// Report a failed config write. True if it failed.
	function writeFailed(res) {
		if (res.conflict) {
			toast('Configuration changed in another tab. Reloading…', true);
			setTimeout(function () { location.reload(); }, 1200);
			return true;
		}
		if (res.rejected) {
			toastNotSaved(res);
			return true;
		}
		return false;
	}

	// Disable a button until the promise settles.
	function busy(btn, promise) {
		btn.disabled = true;
		return promise.then(function (res) {
			btn.disabled = false;
			// Disabling dropped focus? Give it back.
			if (document.activeElement === document.body) btn.focus();
			return res;
		});
	}

	// Modal shell. opts: role, label, describedBy, className, onDismiss (omit to
	// block Escape and backdrop clicks). Page behind is inert while open.
	function openModal(opts) {
		var prev = document.activeElement;
		var scrim = document.createElement('div');
		scrim.className = 'modal-scrim';
		var modal = document.createElement('div');
		modal.className = 'modal' + (opts.className ? ' ' + opts.className : '');
		modal.setAttribute('role', opts.role);
		modal.setAttribute('aria-modal', 'true');
		modal.setAttribute('aria-label', opts.label);
		if (opts.describedBy) modal.setAttribute('aria-describedby', opts.describedBy);
		modal.tabIndex = -1;
		scrim.appendChild(modal);

		var behind = Array.prototype.filter.call(document.body.children, function (el) {
			return !el.inert && !el.hasAttribute('data-toast');
		});
		behind.forEach(function (el) { el.inert = true; });
		document.body.appendChild(scrim);

		function onKey(e) {
			if (e.key === 'Escape') opts.onDismiss();
		}
		if (opts.onDismiss) {
			document.addEventListener('keydown', onKey);
			scrim.addEventListener('click', function (e) {
				if (e.target === scrim) opts.onDismiss();
			});
		}
		return {
			modal: modal,
			// Call after filling the modal; focuses el, or the modal itself.
			show: function (el) {
				// force a style pass so the .is-open entrance transition runs
				void scrim.offsetWidth;
				scrim.classList.add('is-open');
				(el || modal).focus();
			},
			close: function (done) {
				document.removeEventListener('keydown', onKey);
				scrim.classList.remove('is-open');
				behind.forEach(function (el) { el.inert = false; });
				if (prev && prev.isConnected) prev.focus();
				// matches the 0.2s scrim fade-out before removal
				setTimeout(function () {
					scrim.remove();
					if (done) done();
				}, 250);
			}
		};
	}

	// Styled confirm; resolves true/false. Escapes all option strings itself.
	function confirmDialog(opts) {
		return new Promise(function (resolve) {
			var closed = false;
			function close(result) {
				if (closed) return;
				closed = true;
				m.close(function () { resolve(result); });
			}
			var m = openModal({
				role: 'alertdialog',
				label: opts.title,
				describedBy: opts.message ? 'modal-text' : null,
				onDismiss: function () { close(false); }
			});
			m.modal.innerHTML = '<div class="modal__head"><div class="modal__title">' + escapeHtml(opts.title) + '</div></div>' +
				(opts.message ? '<p class="modal__text" id="modal-text">' + escapeHtml(opts.message) + '</p>' : '') +
				'<div class="modal__actions">' +
					'<button class="btn btn--ghost" data-cancel>Cancel</button>' +
					'<button class="btn ' + (opts.danger ? 'btn--danger' : 'btn--primary') + '" data-ok>' +
						escapeHtml(opts.confirmLabel || 'Confirm') + '</button>' +
				'</div>';
			var cancel = m.modal.querySelector('[data-cancel]');
			cancel.addEventListener('click', function () { close(false); });
			m.modal.querySelector('[data-ok]').addEventListener('click', function () { close(true); });
			m.show(cancel);
		});
	}

	// "Restarting…" overlay. mode 'reconnect' polls until the device reboots, then goes to login;
	// newUrl shows that link instead (this page cannot poll another address).
	function restarting(opts) {
		var m = openModal({
			role: 'alertdialog',
			label: 'Restarting',
			describedBy: 'modal-text',
			className: 'modal--restart'
		});
		m.modal.innerHTML = '<div class="restart-spin" aria-hidden="true"></div>' +
			'<div class="modal__title">Restarting…</div>' +
			'<p class="modal__text" id="modal-text">' + escapeHtml(opts.message) + '</p>' +
			'<div class="restart-extra" role="status"></div>';
		var extra = m.modal.querySelector('.restart-extra');
		m.show();
		if (opts.newUrl) {
			extra.innerHTML = 'Wait about 15 seconds, then open <a href="' + escapeHtml(opts.newUrl) + '">' +
				escapeHtml(opts.newUrl) + '</a>';
			return;
		}
		if (opts.mode !== 'reconnect') return;

		var deadline = Date.now() + 60000;
		function again() {
			if (Date.now() > deadline) {
				extra.innerHTML = 'The device hasn’t come back at this address. Check that it has power and Wi-Fi, then ' +
					'<a href="login.html">go to the sign-in page</a>.';
				return;
			}
			setTimeout(loop, 1200);
		}
		// Session secret is per-boot, so after a reboot our cookie fails: 401 = back, 200 = not yet, error = down.
		function loop() {
			fetch('/api/status', {
				credentials: 'same-origin', cache: 'no-store',
				headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000)
			})
				.then(function (r) {
					if (r.status === 401) { location.href = 'login.html'; return; }
					again();
				})
				.catch(again);
		}
		setTimeout(loop, 800);  // let the response flush and the reboot begin first
	}

	// Card shown when a page's data cannot load.
	function loadFailed(container, backLink) {
		container.innerHTML = '<div class="card"><div class="empty" role="alert">' +
			'<div class="empty__badge">' + icon('i-signal', 34) + '</div>' +
			'<div><div class="empty__title">Could not reach the device</div>' +
			'<div class="empty__text">Check that it has power and Wi-Fi, then try again.</div></div>' +
			'<button class="btn btn--primary" data-retry-load>' + icon('i-refresh', 16) + 'Try again</button>' +
			(backLink ? '<a class="btn btn--ghost" href="dashboard.html">Back to dashboard</a>' : '') +
		'</div></div>';
		container.querySelector('[data-retry-load]').addEventListener('click', function () { location.reload(); });
	}

	// Themed dropdown; items = [{value,label,icon}], onChange(value) on select.
	// label names it for screen readers.
	function buildDropdown(root, items, value, id, label, onChange) {
		function find(v) {
			for (var i = 0; i < items.length; i++) {
				if (items[i].value === v) return items[i];
			}
			return items[0];
		}
		function triggerHtml(it) {
			return (it.icon ? icon(it.icon, 16) : '') +
				'<span class="dropdown__val">' + escapeHtml(it.label) + '</span>' +
				'<span class="dropdown__chev">' + icon('i-chev-d', 16) + '</span>';
		}
		var current = find(value);
		root.className = 'dropdown';
		root.setAttribute('data-value', current.value);
		root.innerHTML = '<button type="button" class="input dropdown__btn" id="' + id + '" aria-haspopup="listbox" aria-expanded="false">' +
				triggerHtml(current) + '</button>' +
			'<div class="dropdown__list" role="listbox" aria-label="' + escapeHtml(label) + '" hidden>' +
				items.map(function (it) {
					var active = it === current;
					return '<button type="button" class="dropdown__item' + (active ? ' is-active' : '') + '" role="option" tabindex="-1"' +
						' aria-selected="' + active + '" data-value="' + escapeHtml(it.value) + '">' +
						(it.icon ? icon(it.icon, 16) : '') + escapeHtml(it.label) + '</button>';
				}).join('') +
			'</div>';
		var btn = root.querySelector('.dropdown__btn');
		var list = root.querySelector('.dropdown__list');
		// Name must include the value: a label alone would hide it.
		function nameButton(it) { btn.setAttribute('aria-label', label + ': ' + it.label); }
		nameButton(current);
		function onDocClick(e) {
			if (!root.contains(e.target)) setOpen(false);
		}
		function setOpen(open) {
			list.hidden = !open;
			root.classList.toggle('is-open', open);
			btn.setAttribute('aria-expanded', open ? 'true' : 'false');
			if (open) {
				document.addEventListener('click', onDocClick);
				var act = list.querySelector('.is-active') || list.querySelector('.dropdown__item');
				list.scrollIntoView({ block: 'nearest' });
				if (act) act.focus();
			} else {
				document.removeEventListener('click', onDocClick);
			}
		}
		function select(item) {
			var v = item.getAttribute('data-value');
			root.setAttribute('data-value', v);
			list.querySelectorAll('.dropdown__item').forEach(function (o) {
				o.classList.toggle('is-active', o === item);
				o.setAttribute('aria-selected', o === item ? 'true' : 'false');
			});
			btn.innerHTML = triggerHtml(find(v));
			nameButton(find(v));
			setOpen(false);
			btn.focus();
			if (onChange) onChange(v);
		}
		btn.addEventListener('click', function () { setOpen(list.hidden); });
		btn.addEventListener('keydown', function (e) {
			if (e.key === 'ArrowDown' && list.hidden) {
				e.preventDefault();
				setOpen(true);
			} else if (e.key === 'Escape' && !list.hidden) {
				e.stopPropagation(); // close the list, not the modal
				setOpen(false);
			}
		});
		list.addEventListener('keydown', function (e) {
			var els = Array.prototype.slice.call(list.querySelectorAll('.dropdown__item'));
			var i = els.indexOf(document.activeElement);
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				if (i < els.length - 1) els[i + 1].focus();
			} else if (e.key === 'ArrowUp') {
				e.preventDefault();
				if (i > 0) els[i - 1].focus();
			} else if (e.key === 'Tab') {
				setOpen(false);
				btn.focus();  // Tab then moves on from the button
			} else if (e.key === 'Escape') {
				e.stopPropagation(); // close the list, not the modal
				setOpen(false);
				btn.focus();
			}
		});
		list.querySelectorAll('.dropdown__item').forEach(function (it) {
			it.addEventListener('click', function () { select(it); });
		});
	}

	// Safe mode and unreadable-settings banners.
	function banners(container, status, rev) {
		var html = '';
		if (status.safeMode) {
			html += '<div class="banner banner--warn" role="status">' + icon('i-signal', 18) +
				'<div class="banner__text"><strong>Safe mode:</strong> the device is running on recovery ' +
				'network defaults (plain HTTP), so the config page stays reachable. Your saved settings are ' +
				'unchanged. Adjust your web-access settings if needed, then Save &amp; restart to return to normal.' +
				'</div></div>';
		}
		if (status.configUnreadable) {
			html += '<div class="banner banner--warn" role="status">' + icon('i-signal', 18) +
				'<div class="banner__text"><strong>Your devices could not be loaded.</strong> The stored settings ' +
				'are damaged or come from a newer firmware. They are still on the device, so installing the newer ' +
				'firmware may bring them back. Nothing can be saved until you start fresh. ' +
				'<button class="banner__btn" type="button" data-start-fresh>Start fresh</button></div></div>';
		}
		container.innerHTML = html;
		var btn = container.querySelector('[data-start-fresh]');
		if (btn) btn.addEventListener('click', function () {
			confirmDialog({
				title: 'Start fresh?',
				message: 'The stored devices, codes, and settings are erased for good. HomeKit pairing, Wi-Fi, and your password are kept.',
				confirmLabel: 'Start fresh',
				danger: true
			}).then(function (ok) {
				if (!ok) return;
				window.BlasterData.startFresh(rev).then(function (res) {
					if (!writeFailed(res)) location.reload();
				});
			});
		});
	}

	return {
		NAME_MAX: NAME_MAX,
		nameTooLong: nameTooLong,
		serviceIcon: serviceIcon,
		serviceLabel: serviceLabel,
		commandsForService: commandsForService,
		commandLabel: commandLabel,
		buildDropdown: buildDropdown,
		escapeHtml: escapeHtml,
		icon: icon,
		banners: banners,
		isLearned: isLearned,
		protoLabel: protoLabel,
		codeDetail: codeDetail,
		commandList: commandList,
		commandCount: commandCount,
		learnedCount: learnedCount,
		deviceProtos: deviceProtos,
		setActiveNav: setActiveNav,
		toast: toast,
		writeFailed: writeFailed,
		busy: busy,
		openModal: openModal,
		loadFailed: loadFailed,
		confirmDialog: confirmDialog,
		restarting: restarting
	};
})();
