#include "http_body.h"

#include <esp_timer.h>

namespace web {

namespace {
constexpr int64_t kDeadlineUs = 15 * 1000 * 1000;
}

bool readBody(httpd_req_t* req, std::string& out, size_t maxLen) {
	out.clear();
	const size_t total = req->content_len;
	if (total > maxLen)
		return false;
	out.resize(total);
	const int64_t start = esp_timer_get_time();
	size_t got = 0;
	while (got < total) {
		// Stop slow client from holding the only server task.
		if (esp_timer_get_time() - start > kDeadlineUs)
			return false;
		int r = httpd_req_recv(req, &out[got], total - got);
		if (r == HTTPD_SOCK_ERR_TIMEOUT)
			continue;
		if (r <= 0)
			return false;
		got += static_cast<size_t>(r);
	}
	return true;
}

}  // namespace web
