// Field-error helper shared by every page with a form.

window.BlasterForm = (function () {
	'use strict';

	// Show msg under a field, or clear it when msg is null.
	function showError(el, errEl, msg) {
		if (!errEl.id) errEl.id = el.id + '-err';
		var ids = (el.getAttribute('aria-describedby') || '').split(' ').filter(function (id) {
			return id && id !== errEl.id;
		});
		if (msg) ids.push(errEl.id);
		if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
		else el.removeAttribute('aria-describedby');
		el.classList.toggle('is-invalid', !!msg);
		if (msg) el.setAttribute('aria-invalid', 'true');
		else el.removeAttribute('aria-invalid');
		errEl.textContent = msg || '';
		errEl.hidden = !msg;
	}

	// Focus first field in error, so screen readers read its message.
	function focusInvalid(root) {
		var el = root.querySelector('.is-invalid');
		if (el) el.focus();
	}

	return { showError: showError, focusInvalid: focusInvalid };
})();
