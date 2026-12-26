// First-run setup. The web setup code is printed to serial at boot; the device
// re-checks the 8-char password rule as the authority.

(function () {
	'use strict';

	var Data = window.BlasterData;
	var Form = window.BlasterForm;
	var MIN_PASSWORD = 8;

	var form = document.querySelector('[data-setup]');
	var nonceEl = document.getElementById('auth-nonce');
	var passEl = document.getElementById('auth-password');
	var confirmEl = document.getElementById('auth-confirm');
	var nonceErr = document.querySelector('[data-nonce-err]');
	var passErr = document.querySelector('[data-password-err]');
	var confirmErr = document.querySelector('[data-confirm-err]');
	var formErr = document.querySelector('[data-form-err]');
	var submitBtn = form.querySelector('[data-submit]');

	function showFailure(error) {
		if (error === 'nonce') {
			Form.showError(nonceEl, nonceErr, 'That code doesn’t match. Use the web setup code from the last Wi-Fi setup screen, not the HomeKit pairing code.');
		} else if (error === 'weak') {
			Form.showError(passEl, passErr, 'Use at least ' + MIN_PASSWORD + ' characters.');
		} else if (error === 'store') {
			formErr.textContent = 'The device could not save this password. Restart it and try again.';
		} else if (error === 'forbidden') {
			formErr.textContent = 'This page is out of date. Reload it and try again.';
		} else {
			formErr.textContent = 'Lost contact with the device. Reload this page: the password may already be saved.';
		}
		Form.focusInvalid(form);
	}

	form.addEventListener('submit', function (e) {
		e.preventDefault();
		var nonce = nonceEl.value.trim();
		formErr.textContent = '';
		Form.showError(nonceEl, nonceErr, nonce ? null : 'Enter the web setup code.');
		Form.showError(passEl, passErr, passEl.value.length < MIN_PASSWORD
			? 'Use at least ' + MIN_PASSWORD + ' characters.' : null);
		Form.showError(confirmEl, confirmErr, confirmEl.value !== passEl.value ? 'Passwords don’t match.' : null);
		if (form.querySelector('.is-invalid')) {
			Form.focusInvalid(form);
			return;
		}

		submitBtn.disabled = true;
		Data.setup(passEl.value, nonce).then(function (res) {
			if (res.ok) {
				location.href = 'dashboard.html';
				return;
			}
			submitBtn.disabled = false;
			showFailure(res.error);
		});
	});

	nonceEl.focus();
})();
