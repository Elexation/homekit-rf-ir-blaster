// Sign-in page.

(function () {
	'use strict';

	var Data = window.BlasterData;
	var Form = window.BlasterForm;

	var form = document.querySelector('[data-login]');
	var passEl = document.getElementById('auth-password');
	var errEl = document.querySelector('[data-password-err]');
	var submitBtn = form.querySelector('[data-submit]');

	function fail(msg) {
		Form.showError(passEl, errEl, msg);
		passEl.focus();
	}

	function lockedMsg(retryMs) {
		var min = Math.max(1, Math.ceil((retryMs || 0) / 60000));
		return 'Too many attempts. Try again in ' + min + (min === 1 ? ' minute.' : ' minutes.');
	}

	function failMsg(res) {
		if (res.error === 'locked') return lockedMsg(res.retryMs);
		if (res.error === 'invalid') return 'Wrong password.';
		if (res.error === 'forbidden') return 'This page is out of date. Reload it and sign in again.';
		return 'Could not reach the device. Check that it has power and Wi-Fi, then try again.';
	}

	form.addEventListener('submit', function (e) {
		e.preventDefault();
		if (!passEl.value) {
			fail('Enter the password.');
			return;
		}
		Form.showError(passEl, errEl, null);
		submitBtn.disabled = true;
		Data.login(passEl.value).then(function (res) {
			if (res.ok) {
				location.href = 'dashboard.html';
				return;
			}
			submitBtn.disabled = false;
			fail(failMsg(res));
		});
	});

	passEl.focus();
})();
