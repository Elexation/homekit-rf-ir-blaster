#pragma once

#include <esp_http_server.h>

#include <string>

namespace web {

// Read whole request body. False if too big, stalled or closed.
bool readBody(httpd_req_t* req, std::string& out, size_t maxLen);

}  // namespace web
