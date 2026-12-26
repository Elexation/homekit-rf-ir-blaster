// First-boot setup wizard over the open AP: Wi-Fi -> pairing code -> done (QR + codes).
// Wi-Fi is verified live (device STA-connects while the page polls); advances on success.

(function () {
	'use strict';

	var Form = window.BlasterForm;
	var err = Form.showError;
	var VERIFY_TIMEOUT_MS = 5000;  // a dropped network can hang a request

	var FINISH_TIMEOUT_MS = 25000;  // the device answers within 20 s

	var SUBS = {
		wifi: 'Let’s get your device online.',
		code: 'Pick the code you’ll use to pair in the Home app.',
		done: 'Save these, then reconnect.'
	};
	var BAD_SSID = 'This network name is too long. The limit is 32 characters, and accents or emoji count as more than one.';
	var BAD_PASSWORD = 'The password must be 8 to 63 characters. Accents or emoji count as more than one.';
	var TRIVIAL = {
		'00000000': 1, '11111111': 1, '22222222': 1, '33333333': 1, '44444444': 1,
		'55555555': 1, '66666666': 1, '77777777': 1, '88888888': 1, '99999999': 1,
		'12345678': 1, '87654321': 1
	};

	var steps = {};
	document.querySelectorAll('[data-step]').forEach(function (el) {
		steps[el.getAttribute('data-step')] = el;
	});
	var dots = document.querySelectorAll('[data-dot]');
	var subEl = document.querySelector('[data-sub]');

	var ssidEl = document.getElementById('ob-ssid');
	var passEl = document.getElementById('ob-pass');
	var codeEl = document.getElementById('ob-code');
	var ssidErr = document.querySelector('[data-ssid-err]');
	var passErr = document.querySelector('[data-pass-err]');
	var codeErr = document.querySelector('[data-code-err]');
	var finishBtn = document.querySelector('[data-finish]');
	var regenBtn = document.querySelector('[data-regen]');
	var rebootBtn = document.querySelector('[data-reboot]');
	var rebootingEl = document.querySelector('[data-rebooting]');
	var wifiBtn = document.querySelector('[data-wifi-btn]');
	var testingEl = document.querySelector('[data-testing]');

	var state = { ssid: '', password: '' };

	function show(name, idx) {
		Object.keys(steps).forEach(function (k) { steps[k].hidden = (k !== name); });
		dots.forEach(function (d, i) { d.classList.toggle('is-active', i <= idx); });
		if (subEl && SUBS[name]) subEl.textContent = SUBS[name];
	}

	function failField(el, errEl, msg) {
		err(el, errEl, msg);
		el.focus();
	}

	function post(url, fields, timeoutMs) {
		var opts = { method: 'POST' };
		if (timeoutMs) opts.signal = AbortSignal.timeout(timeoutMs);
		if (fields) {
			opts.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
			opts.body = Object.keys(fields).map(function (k) {
				return encodeURIComponent(k) + '=' + encodeURIComponent(fields[k]);
			}).join('&');
		}
		return fetch(url, opts).then(function (r) { return r.json(); });
	}

	function fmtCode(c) {
		return /^\d{8}$/.test(c) ? c.slice(0, 3) + '-' + c.slice(3, 5) + '-' + c.slice(5) : c;
	}

	// Build the QR as an SVG with attribute-only styling so it stays CSP-clean.
	function renderQr(text) {
		var box = document.querySelector('[data-qr]');
		box.textContent = '';
		var qr = qrcode(0, 'M');
		qr.addData(text);
		qr.make();
		var n = qr.getModuleCount();
		var pad = 2;  // quiet zone in modules
		var dim = n + pad * 2;
		var ns = 'http://www.w3.org/2000/svg';
		var svg = document.createElementNS(ns, 'svg');
		svg.setAttribute('viewBox', '0 0 ' + dim + ' ' + dim);
		svg.setAttribute('class', 'ob-qr__svg');
		svg.setAttribute('role', 'img');
		svg.setAttribute('aria-label', 'HomeKit pairing QR code');
		var bg = document.createElementNS(ns, 'rect');
		bg.setAttribute('x', '0');
		bg.setAttribute('y', '0');
		bg.setAttribute('width', String(dim));
		bg.setAttribute('height', String(dim));
		bg.setAttribute('class', 'ob-qr__bg');
		svg.appendChild(bg);
		for (var r = 0; r < n; r++) {
			for (var c = 0; c < n; c++) {
				if (!qr.isDark(r, c)) continue;
				var m = document.createElementNS(ns, 'rect');
				m.setAttribute('x', String(c + pad));
				m.setAttribute('y', String(r + pad));
				m.setAttribute('width', '1');
				m.setAttribute('height', '1');
				m.setAttribute('class', 'ob-qr__m');
				svg.appendChild(m);
			}
		}
		box.appendChild(svg);
	}

	// Fill the SSID datalist from the device's boot scan; typing still works for hidden/late SSIDs.
	function loadNetworks() {
		var dl = document.getElementById('ob-networks');
		if (!dl) return;
		fetch('/api/onboard/networks').then(function (r) { return r.json(); }).then(function (d) {
			if (!d || !Array.isArray(d.networks)) return;
			d.networks.forEach(function (name) {
				var o = document.createElement('option');
				o.value = name;  // createElement, not innerHTML: SSIDs are untrusted broadcast
				dl.appendChild(o);
			});
		}).catch(function () { /* no suggestions; the field still accepts typing */ });
	}

	// auto: fill only an empty field, never what the user typed.
	function suggestCode(auto) {
		fetch('/api/onboard/state').then(function (r) { return r.json(); }).then(function (d) {
			if (!d || !d.code || (auto && codeEl.value)) return;
			codeEl.value = d.code;
			err(codeEl, codeErr, null);
		}).catch(function () {
			if (!auto) err(codeEl, codeErr, 'Couldn’t get a new code. Type your own instead.');
		});
	}

	function setTesting(on) {
		wifiBtn.disabled = on;
		ssidEl.disabled = on;
		passEl.disabled = on;
		testingEl.hidden = !on;
	}

	// The connect test drops STA, so the AP/page blips; poll through fetch failures until a result.
	function pollVerify(deadline) {
		fetch('/api/onboard/verify-status', { signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) }).then(function (r) { return r.json(); }).then(function (d) {
			if (d && d.state === 'ok') {
				setTesting(false);
				suggestCode(true);
				show('code', 1);
				codeEl.focus();
			} else if (d && d.state === 'fail') {
				setTesting(false);
				failField(passEl, passErr, 'Couldn’t connect. Check the name and password, and make sure the network is 2.4 GHz.');
			} else if (Date.now() > deadline) {
				setTesting(false);
				failField(passEl, passErr, 'Timed out. Move closer to the router and try again.');
			} else {
				setTimeout(function () { pollVerify(deadline); }, 900);
			}
		}).catch(function () {
			if (Date.now() > deadline) {
				setTesting(false);
				failField(passEl, passErr, 'Lost the setup network. Rejoin it and try again.');
			} else {
				setTimeout(function () { pollVerify(deadline); }, 1300);
			}
		});
	}

	steps.wifi.addEventListener('submit', function (e) {
		e.preventDefault();
		var ssid = ssidEl.value.trim();
		var pass = passEl.value;
		var ok = true;
		if (!ssid) { err(ssidEl, ssidErr, 'Enter your Wi-Fi network name.'); ok = false; }
		else err(ssidEl, ssidErr, null);
		if (pass && (pass.length < 8 || pass.length > 63)) {
			err(passEl, passErr, '8 to 63 characters, or blank for an open network.');
			ok = false;
		} else err(passEl, passErr, null);
		if (!ok) { Form.focusInvalid(steps.wifi); return; }
		state.ssid = ssid;
		state.password = pass;
		setTesting(true);
		post('/api/onboard/verify', { ssid: ssid, password: pass }, VERIFY_TIMEOUT_MS).then(function (res) {
			if (res && res.ok) { pollVerify(Date.now() + 40000); return; }
			setTesting(false);
			if (res && res.error === 'password') failField(passEl, passErr, BAD_PASSWORD);
			else if (res && res.error === 'ssid') failField(ssidEl, ssidErr, BAD_SSID);
			else failField(ssidEl, ssidErr, 'Couldn’t send that to the device. Try again.');
		}).catch(function () {
			pollVerify(Date.now() + 40000);  // the test may have already dropped us; poll anyway
		});
	});

	codeEl.addEventListener('input', function () {
		codeEl.value = codeEl.value.replace(/\D/g, '').slice(0, 8);
	});
	regenBtn.addEventListener('click', function () { suggestCode(false); });

	// Finish is idempotent; the AP can blip during SRP keygen, so retry through drops.
	function attemptFinish(code, triesLeft) {
		post('/api/onboard/finish', { ssid: state.ssid, password: state.password, code: code }, FINISH_TIMEOUT_MS)
			.then(function (res) {
				finishBtn.disabled = false;
				if (res && res.ok) {
					if (res.qr) renderQr(res.qr);
					document.querySelector('[data-show-code]').textContent = fmtCode(res.code || code);
					document.querySelector('[data-show-nonce]').textContent = res.nonce || '';
					document.querySelector('[data-show-ip]').textContent =
						res.ip ? 'https://' + res.ip : 'find it on your router';
					show('done', 2);
					document.querySelector('[data-done-title]').focus();
					return;
				}
				var m = 'Setup failed. Try again.';
				if (res && res.error === 'code') m = 'That code is too simple. Try another.';
				else if (res && res.error === 'ssid') m = BAD_SSID;
				else if (res && res.error === 'password') m = BAD_PASSWORD;
				failField(codeEl, codeErr, m);
			})
			.catch(function () {
				if (triesLeft > 0) {
					setTimeout(function () { attemptFinish(code, triesLeft - 1); }, 1500);
					return;
				}
				finishBtn.disabled = false;
				failField(codeEl, codeErr, 'Couldn’t reach the device. Rejoin the “RF-IR Blaster” Wi-Fi network and try again.');
			});
	}

	steps.code.addEventListener('submit', function (e) {
		e.preventDefault();
		var code = codeEl.value;
		if (!/^\d{8}$/.test(code)) { failField(codeEl, codeErr, 'Enter exactly 8 digits.'); return; }
		if (TRIVIAL[code]) { failField(codeEl, codeErr, 'That code is too simple. Try another.'); return; }
		err(codeEl, codeErr, null);
		finishBtn.disabled = true;
		attemptFinish(code, 3);
	});

	rebootBtn.addEventListener('click', function () {
		rebootBtn.disabled = true;
		rebootingEl.hidden = false;
		// The reply may be lost to the restart, so allow another try without an error.
		post('/api/onboard/reboot').catch(function () { rebootBtn.disabled = false; });
	});

	show('wifi', 0);
	loadNetworks();
	ssidEl.focus();
})();
