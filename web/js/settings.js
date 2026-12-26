// Settings page; validation mirrors the config layer, and saving the web-access form restarts.

(function () {
	'use strict';

	var UI = window.BlasterUI;
	var Data = window.BlasterData;
	var Form = window.BlasterForm;

	var RESERVED_PORTS = { 1201: 'HomeKit', 3232: 'updates', 5353: 'mDNS' };
	var MAX_DOMAIN_LEN = 253;
	var BOOLS = ['https', 'trustedProxy'];

	// Hostname: dot-separated labels, each 1-63 of [a-z0-9-], no leading/trailing hyphen.
	var HOST_RE = /^(?=.{1,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

	// Import bounds, mirroring the config layer so a bad file is refused before sending.
	var MAX_BYTES = Data.MAX_CONFIG_BYTES;
	var MAX_DEVICES = 32;
	var MAX_ID = 60000;
	var MAX_PULSES = 512;
	var MAX_REPEAT = 10;
	var MAX_DELAY = 5000;
	var SERVICES = { Switch: 1, WindowCovering: 1, Outlet: 1, LightBulb: 1, Fan: 1, Television: 1 };

	var state = { rev: 0, config: null, pending: null, safeMode: false };

	function setToggle(btn, on) {
		btn.classList.toggle('is-on', on);
		btn.setAttribute('aria-checked', on ? 'true' : 'false');
	}

	function toggleState(name) {
		var btn = document.querySelector('[data-toggle="' + name + '"]');
		return btn.getAttribute('aria-checked') === 'true';
	}

	function populate(cfg, status) {
		var domain = cfg.settings.canonicalDomain || '';
		document.querySelector('[data-meta]').textContent = domain || status.ip;
		BOOLS.forEach(function (k) {
			setToggle(document.querySelector('[data-toggle="' + k + '"]'), !!cfg.settings[k]);
		});
		document.getElementById('set-port').value = cfg.settings.listenPort;

		setToggle(document.querySelector('[data-toggle="useDomain"]'), !!domain);
		document.querySelector('[data-domain-field]').hidden = !domain;
		document.getElementById('set-domain').value = domain;

		// absent defaults to on; only explicit false turns it off
		setToggle(document.querySelector('[data-toggle="ledEnabled"]'), cfg.settings.ledEnabled !== false);

		['ip', 'setupCode', 'pairing', 'otaPassword'].forEach(function (f) {
			document.querySelector('[data-field="' + f + '"]').textContent = status[f];
		});
	}

	function validate() {
		var portEl = document.getElementById('set-port');
		var domainEl = document.getElementById('set-domain');
		var portErr = document.querySelector('[data-port-err]');
		var domainErr = document.querySelector('[data-domain-err]');
		var portMsg = null, domainMsg = null;

		var port = parseInt(portEl.value, 10);
		if (!(port >= 1 && port <= 65535)) {
			portMsg = 'Port must be between 1 and 65535.';
		} else if (RESERVED_PORTS[port]) {
			portMsg = 'Port ' + port + ' is reserved for ' + RESERVED_PORTS[port] + '.';
		} else if (port === 80 && toggleState('https')) {
			portMsg = 'Port 80 is used to redirect to HTTPS. Choose another, such as 443.';
		}

		var domain = '';
		if (toggleState('useDomain')) {
			domain = domainEl.value.trim();
			if (!domain) domainMsg = 'Enter a domain, or turn this off.';
			else if (domain.length > MAX_DOMAIN_LEN) domainMsg = 'Domain is too long (max ' + MAX_DOMAIN_LEN + ').';
			else if (!HOST_RE.test(domain)) domainMsg = 'Enter a valid hostname, e.g. blaster.local.';
		}

		Form.showError(domainEl, domainErr, domainMsg);
		Form.showError(portEl, portErr, portMsg);
		if (portMsg || domainMsg) {
			Form.focusInvalid(document);
			return null;
		}
		return { port: port, domain: domain };
	}

	// Address of the device itself for given settings.
	function deviceOrigin(s, host) {
		var port = s.listenPort === (s.https ? 443 : 80) ? '' : ':' + s.listenPort;
		return (s.https ? 'https://' : 'http://') + host + port;
	}

	// New address after a restart, or null if this page stays reachable.
	function newAddress(settings) {
		var host = location.hostname;
		// Reached through a proxy? Its address does not change.
		if (!state.safeMode && deviceOrigin(state.config.settings, host) !== location.origin) return null;
		// The device uses the domain only with HTTPS or a trusted proxy.
		var domain = settings.https || settings.trustedProxy ? settings.canonicalDomain.toLowerCase() : '';
		var next = deviceOrigin(settings, domain || host);
		return next === location.origin ? null : next + '/';
	}

	function save() {
		var v = validate();
		if (!v) return;
		var settings = {
			https: toggleState('https'),
			listenPort: v.port,
			trustedProxy: toggleState('trustedProxy'),
			canonicalDomain: v.domain,
			ledEnabled: toggleState('ledEnabled')  // carry it so a restart save doesn't reset it
		};
		var url = newAddress(settings);
		UI.confirmDialog({
			title: 'Save and restart?',
			message: 'The device restarts and you will need to sign in again.' +
				(url ? ' Its new address will be ' + url : ''),
			confirmLabel: 'Save & restart'
		}).then(function (ok) {
			if (!ok) return;
			UI.busy(document.querySelector('[data-save]'), Data.saveSettings(settings, state.rev, true)).then(function (res) {
				if (UI.writeFailed(res)) return;
				UI.restarting({
					mode: 'reconnect',
					newUrl: url,
					message: url ? 'The device is restarting at a new address.'
						: 'The device is restarting. This page reconnects automatically.'
				});
			});
		});
	}

	// Built from last-saved settings, not the form, so it doesn't pick up unsaved network edits.
	function saveLed(on) {
		var s = state.config.settings;
		var settings = {
			https: s.https,
			listenPort: s.listenPort,
			trustedProxy: s.trustedProxy,
			canonicalDomain: s.canonicalDomain,
			ledEnabled: on
		};
		var btn = document.querySelector('[data-toggle="ledEnabled"]');
		UI.busy(btn, Data.saveSettings(settings, state.rev)).then(function (res) {
			if (UI.writeFailed(res)) {
				setToggle(btn, !on);
				return;
			}
			state.rev = res.rev;
			state.config.settings = settings;
			UI.toast(on ? 'Status light on.' : 'Status light off.');
		});
	}

	// Export is compact JSON (matches the firmware) so it round-trips under the byte ceiling.

	function exportFile() {
		var json = JSON.stringify(state.config);
		var blob = new Blob([json], { type: 'application/json' });
		var url = URL.createObjectURL(blob);
		var a = document.createElement('a');
		a.href = url;
		a.download = 'remote-config.json';
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
		UI.toast('Backup downloaded.');
	}

	function validateImport(text, bytes) {
		var issues = [];
		if (bytes > MAX_BYTES) {
			return { ok: false, issues: ['File is too large (' + bytes + ' bytes; the limit is ' + MAX_BYTES + ').'] };
		}
		var cfg;
		try { cfg = JSON.parse(text); } catch (e) {
			return { ok: false, issues: ['File is not valid JSON.'] };
		}
		if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
			return { ok: false, issues: ['The top level of the file must be a configuration object.'] };
		}

		var devices = cfg.devices;
		if (!Array.isArray(devices)) {
			return { ok: false, issues: ['This file has no device list, so it is not a blaster backup.'] };
		}
		if (devices.length > MAX_DEVICES) {
			issues.push('Too many devices (' + devices.length + '; the limit is ' + MAX_DEVICES + ').');
		}

		var seenIds = {}, maxId = 1;
		devices.forEach(function (d) {
			var label = UI.escapeHtml(d && d.name ? d.name : ('id ' + (d && d.id)));
			if (!d || typeof d !== 'object') { issues.push('A device entry is not an object.'); return; }
			if (typeof d.id !== 'number' || !Number.isInteger(d.id) || d.id < 1) {
				issues.push('Device "' + label + '" has an invalid id (must be a whole number).');
			} else if (d.id === 1) {
				issues.push('Device "' + label + '" uses id 1, which is reserved for the bridge.');
			} else {
				if (seenIds[d.id]) issues.push('Two devices share id ' + d.id + '.');
				seenIds[d.id] = 1;
				if (d.id > maxId) maxId = d.id;
			}
			if (!Object.prototype.hasOwnProperty.call(SERVICES, d.service)) {
				issues.push('Device "' + label + '" has an unknown type "' + UI.escapeHtml(d.service) + '".');
			}
			if (d.name && UI.nameTooLong(d.name)) issues.push('Device name "' + label + '" is too long.');
			var cmds = d.commands || {};
			Object.keys(cmds).forEach(function (name) {
				var c = cmds[name], cl = UI.escapeHtml(name);
				var learned = c && c.kind && c.kind !== 'none';
				var pulses = (c && c.pulses) || [];
				if (UI.nameTooLong(name)) issues.push('Command name "' + cl + '" on "' + label + '" is too long.');
				if (learned && pulses.length === 0) issues.push('Command "' + cl + '" on "' + label + '" is marked learned but has no pulses.');
				if (pulses.length % 2 !== 0) issues.push('Command "' + cl + '" on "' + label + '" has an odd pulse count.');
				if (pulses.length > MAX_PULSES) issues.push('Command "' + cl + '" on "' + label + '" has too many pulses (limit ' + MAX_PULSES + ').');
				if (c && c.kind === 'rf' && c.freqMHz !== 315 && c.freqMHz !== 433) {
					issues.push('Command "' + cl + '" on "' + label + '" has an invalid RF frequency.');
				}
				if (c && c.repeatCount !== undefined &&
					(typeof c.repeatCount !== 'number' || !Number.isInteger(c.repeatCount) ||
					c.repeatCount < 1 || c.repeatCount > MAX_REPEAT)) {
					issues.push('Command "' + cl + '" on "' + label + '" has an invalid number of times to send.');
				}
				if (c && c.repeatDelayMs !== undefined &&
					(typeof c.repeatDelayMs !== 'number' || !Number.isInteger(c.repeatDelayMs) ||
					c.repeatDelayMs < 0 || c.repeatDelayMs > MAX_DELAY)) {
					issues.push('Command "' + cl + '" on "' + label + '" has an invalid pause between sends.');
				}
			});
		});

		if (maxId >= MAX_ID) issues.push('Device id ' + maxId + ' is too high.');

		if (issues.length) return { ok: false, issues: issues };
		// Ignore the file's counter: a damaged one could block adding devices.
		cfg.nextDeviceId = Math.max(state.config.nextDeviceId, maxId + 1);
		return { ok: true, config: cfg };
	}

	function renderResult(res) {
		var box = document.querySelector('[data-import-result]');
		if (!res.ok) {
			state.pending = null;
			box.innerHTML = '<div class="bk-result__title is-bad">' + UI.icon('i-trash', 16) + 'Can’t restore this file</div>' +
				'<ul class="bk-issues">' + res.issues.map(function (m) { return '<li>' + m + '</li>'; }).join('') + '</ul>';
			return;
		}
		state.pending = res.config;
		box.innerHTML = '<div class="sec__lead">Replaces all current devices and codes. HTTPS, port, proxy, and domain settings stay as they are.</div>' +
			'<button class="btn btn--primary" data-do-import>' + UI.icon('i-upload', 16) + 'Restore &amp; replace</button>';
		box.querySelector('[data-do-import]').addEventListener('click', doImport);
	}

	function doImport() {
		if (!state.pending) return;
		var file = state.pending.settings || {};
		// Keep web access as is: a bad file could lock you out or redirect you.
		var settings = Object.assign({}, state.config.settings);
		if (typeof file.ledEnabled === 'boolean') settings.ledEnabled = file.ledEnabled;
		var cfg = Object.assign({}, state.pending, { settings: settings });
		UI.busy(document.querySelector('[data-do-import]'), Data.replaceConfig(cfg, state.rev)).then(function (res) {
			if (UI.writeFailed(res)) return;
			UI.toast('Backup restored.');
			setTimeout(function () { location.href = 'dashboard.html'; }, 900);
		});
	}

	function onFile(e) {
		var file = e.target.files && e.target.files[0];
		if (!file) return;
		e.target.value = '';  // so picking the same file again works
		document.querySelector('[data-file-label]').textContent = file.name;
		state.pending = null;
		document.querySelector('[data-import-result]').innerHTML = '';
		var reader = new FileReader();
		reader.onload = function () { renderResult(validateImport(String(reader.result), file.size)); };
		reader.onerror = function () { renderResult({ ok: false, issues: ['Could not read the file.'] }); };
		reader.readAsText(file);
	}

	function copyFailed() {
		UI.toast('Could not copy. Select the password and copy it yourself.', true);
	}

	function actionFailed(res, msg) {
		UI.toast(res.error === 'network'
			? 'Lost contact with the device. It may be restarting, so reload the page in a moment.'
			: msg, true);
	}

	function wire() {
		document.querySelectorAll('[data-toggle]').forEach(function (btn) {
			btn.addEventListener('click', function () {
				var on = btn.getAttribute('aria-checked') !== 'true';
				setToggle(btn, on);
				var name = btn.getAttribute('data-toggle');
				if (name === 'useDomain') {
					document.querySelector('[data-domain-field]').hidden = !on;
					if (on) document.getElementById('set-domain').focus();
				} else if (name === 'ledEnabled') {
					saveLed(on);
				}
			});
		});
		document.querySelector('[data-save]').addEventListener('click', save);
		document.querySelector('[data-export]').addEventListener('click', exportFile);
		document.getElementById('bk-input').addEventListener('change', onFile);
		document.querySelector('[data-copy-ota]').addEventListener('click', function () {
			var pw = document.querySelector('[data-field="otaPassword"]').textContent;
			if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(pw)
					.then(function () { UI.toast('Password copied.'); })
					.catch(copyFailed);
			} else {
				copyFailed();
			}
		});
		document.querySelector('[data-regen-ota]').addEventListener('click', function () {
			UI.confirmDialog({
				title: 'Regenerate OTA password?',
				message: 'Issues a new OTA password and restarts the device. You’ll need to sign in again and update the OTA password in your upload tool.',
				confirmLabel: 'Regenerate & restart'
			}).then(function (ok) {
				if (!ok) return;
				Data.regenOtaPassword().then(function (res) {
					if (res && res.ok) {
						UI.restarting({ mode: 'reconnect', message: 'A new OTA password is being set and the device is restarting. Reconnecting…' });
					} else {
						actionFailed(res, 'Password not changed. Reload the page and try again.');
					}
				});
			});
		});
		document.querySelector('[data-factory]').addEventListener('click', function () {
			UI.confirmDialog({
				title: 'Factory reset?',
				message: 'Erases all devices, codes, settings, the sign-in password, HomeKit pairing, and Wi-Fi details. You will need to set the device up again from its own Wi-Fi network. This cannot be undone.',
				confirmLabel: 'Erase everything',
				danger: true
			}).then(function (ok) {
				if (!ok) return;
				Data.factoryReset().then(function (res) {
					if (res && res.ok) {
						UI.restarting({ message: 'Factory reset complete. The device is restarting into setup mode. Reconnect to its “RF-IR Blaster” Wi-Fi network to set it up again.' });
					} else {
						actionFailed(res, 'Factory reset did not start. Reload the page and try again.');
					}
				});
			});
		});
	}

	Promise.all([Data.getConfig(), Data.getStatus()]).then(function (r) {
		state.rev = r[0].rev;
		state.config = r[0].config;
		populate(r[0].config, r[1]);
		state.safeMode = r[1].safeMode;
		UI.banners(document.querySelector('[data-safe-banner]'), r[1], state.rev);
		wire();
		document.querySelector('[data-settings]').inert = false;
	}).catch(function () { UI.loadFailed(document.querySelector('[data-safe-banner]')); });
})();
