#include "web_config_api.h"

#include "HomeSpan.h"

#include <Arduino.h>
#include <WiFi.h>
#include <esp_random.h>
#include <esp_http_server.h>
#include <nvs_flash.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

#include <ArduinoJson.h>

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>

#include "accessory_builder.h"
#include "auth_store.h"
#include "config_codec.h"
#include "config_json.h"
#include "config_validate.h"
#include "http_body.h"
#include "learn.h"
#include "nvs_blob_store.h"
#include "recovery.h"
#include "settings_change.h"
#include "ui.h"
#include "web_auth.h"

namespace web {

namespace {

// Room for one more learned code, so an oversized save still gets a clear error.
constexpr size_t kMaxBody = config::MAX_CONFIG_BYTES + 8192;

// Shown until onboarding stores the pairing code.
constexpr char kSetupCodePlaceholder[] = "Not available";

config::Config        g_config;          // authoritative copy; touched only on the httpd task
uint32_t              g_rev = 1;          // bumped per successful write; RAM-only, random start per boot
bool                  g_unreadable = false;  // stored config failed to load; a save would destroy it
config::NvsBlobStore* g_store = nullptr;
std::string           g_setupCode;       // formatted pairing code for /api/status; empty until onboarded
std::string           g_otaPassword;     // per-device OTA password for /api/status; set on first boot

// Handoff to the loop task: writes set a pending action, pollConfigApply drains it.
enum class Pending { None, Apply, Restart, Factory };
SemaphoreHandle_t g_lock        = nullptr;
Pending           g_pending     = Pending::None;
config::Config    g_pendingCfg;           // valid only when g_pending == Apply

// Learn session: httpd requests start/cancel + polls; the loop task (pollLearnApi) owns the driver. Own mutex.
enum class LearnPhase : uint8_t { Idle, StartReq, Listening, Captured, Failed, CancelReq };
SemaphoreHandle_t  g_learnLock   = nullptr;
LearnPhase         g_learnPhase  = LearnPhase::Idle;
config::StoredCode g_learnCode;                                 // valid when Captured
learn::FailReason  g_learnReason = learn::FailReason::Timeout;  // valid when Failed

std::string headerValue(httpd_req_t* req, const char* name) {
	size_t len = httpd_req_get_hdr_value_len(req, name);
	if (len == 0)
		return {};
	std::string v(len + 1, '\0');
	if (httpd_req_get_hdr_value_str(req, name, &v[0], v.size()) != ESP_OK)
		return {};
	v.resize(len);
	return v;
}

esp_err_t sendJson(httpd_req_t* req, const char* status, const std::string& body) {
	httpd_resp_set_status(req, status);
	httpd_resp_set_type(req, "application/json");
	httpd_resp_set_hdr(req, "Cache-Control", "no-store");
	httpd_resp_set_hdr(req, "X-Content-Type-Options", "nosniff");
	return httpd_resp_send(req, body.c_str(), body.size());
}

// Session gate for every API call; the page gate only covers .html loads.
bool requireSession(httpd_req_t* req, esp_err_t& err) {
	if (sessionValid(req))
		return true;
	err = sendJson(req, "401 Unauthorized", "{\"ok\":false,\"error\":\"auth\"}");
	return false;
}

// CSRF gate for state-changing calls: token in X-CSRF-Token, double-submit cookie.
bool requireCsrf(httpd_req_t* req, esp_err_t& err) {
	if (csrfValid(req, headerValue(req, "X-CSRF-Token")))
		return true;
	err = sendJson(req, "403 Forbidden", "{\"ok\":false,\"error\":\"forbidden\"}");
	return false;
}

// These calls take no body. Refuse one: the server would drain it with no deadline.
bool requireNoBody(httpd_req_t* req, esp_err_t& err) {
	if (req->content_len == 0)
		return true;
	sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"size\"}");
	err = ESP_FAIL;  // close socket, skip unread body
	return false;
}

uint32_t queryRev(httpd_req_t* req) {
	char q[64];
	if (httpd_req_get_url_query_str(req, q, sizeof(q)) != ESP_OK)
		return 0xFFFFFFFFu;  // no query -> never matches g_rev -> treated as conflict
	char val[16];
	if (httpd_query_key_value(q, "rev", val, sizeof(val)) != ESP_OK)
		return 0xFFFFFFFFu;
	return static_cast<uint32_t>(strtoul(val, nullptr, 10));
}

// True if ?<name>=1 is set.
bool queryFlag(httpd_req_t* req, const char* name) {
	char q[64];
	char val[4];
	return httpd_req_get_url_query_str(req, q, sizeof(q)) == ESP_OK &&
	       httpd_query_key_value(q, name, val, sizeof(val)) == ESP_OK &&
	       strcmp(val, "1") == 0;
}

void enqueue(Pending action) {
	if (!g_lock)
		return;
	xSemaphoreTake(g_lock, portMAX_DELAY);
	if (action >= g_pending) {  // keep queued restart or reset
		if (action == Pending::Apply)
			g_pendingCfg = g_config;
		g_pending = action;
	}
	xSemaphoreGive(g_lock);
}

const char* pairingText() {
	switch (homeSpan.getStatus().first) {
		case HS_PAIRED:
		case HS_CONNECTED:       return "Paired";
		case HS_WIFI_NEEDED:
		case HS_WIFI_CONNECTING: return "Connecting";
		case HS_PAIRING_NEEDED:  return "Not paired";
		default:                 return "Unknown";
	}
}

// --- handlers ---

esp_err_t handleGetConfig(httpd_req_t* req) {
	esp_err_t err;
	if (!requireSession(req, err))
		return err;
	std::string cfg;
	if (!config::toJson(g_config, cfg))
		return sendJson(req, "500 Internal Server Error", "{\"ok\":false,\"error\":\"encode\"}");
	std::string body = "{\"config\":" + cfg + ",\"rev\":" + std::to_string(g_rev) + "}";
	return sendJson(req, "200 OK", body);
}

esp_err_t handleGetStatus(httpd_req_t* req) {
	esp_err_t err;
	if (!requireSession(req, err))
		return err;
	std::string ip   = WiFi.localIP().toString().c_str();
	std::string wifi = std::to_string(WiFi.RSSI()) + " dBm";
	std::string code = g_setupCode.empty() ? kSetupCodePlaceholder : g_setupCode;
	std::string body = "{\"ip\":\"" + ip + "\",\"wifi\":\"" + wifi + "\",\"setupCode\":\"" +
	                   code + "\",\"pairing\":\"" + pairingText() + "\",\"otaPassword\":\"" +
	                   g_otaPassword + "\",\"safeMode\":" +
	                   (recovery::inSafeMode() ? "true" : "false") + ",\"configUnreadable\":" +
	                   (g_unreadable ? "true" : "false") + "}";
	return sendJson(req, "200 OK", body);
}

// Whole-config write: rev guard, parse/validate/persist, then live apply or (network
// change) persist-then-restart. Enqueues for the loop task; never touches HAP here.
esp_err_t handlePostConfig(httpd_req_t* req) {
	// Read body before any reply: the server drains leftovers with no deadline.
	std::string body;
	if (!readBody(req, body, kMaxBody)) {
		sendJson(req, "400 Bad Request", req->content_len > kMaxBody
		                                     ? "{\"ok\":false,\"error\":\"size\"}"
		                                     : "{\"ok\":false,\"error\":\"read\"}");
		return ESP_FAIL;  // close socket, skip unread body
	}

	esp_err_t err;
	if (!requireSession(req, err) || !requireCsrf(req, err))
		return err;
	if (body.size() > config::MAX_CONFIG_BYTES)
		return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"size\"}");

	if (queryRev(req) != g_rev)
		return sendJson(req, "200 OK",
		                "{\"conflict\":true,\"rev\":" + std::to_string(g_rev) + "}");

	// Never overwrite an unreadable config unless the user agreed.
	if (g_unreadable && !queryFlag(req, "replace"))
		return sendJson(req, "409 Conflict", "{\"ok\":false,\"error\":\"unreadable\"}");

	config::Config incoming;
	if (!config::fromJson(body.c_str(), body.size(), incoming))
		return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"parse\"}");
	// Never reuse ids: Apple Home ties rooms and automations to them.
	incoming.nextDeviceId = std::max(incoming.nextDeviceId, g_config.nextDeviceId);
	if (config::validateIncoming(incoming) != config::ValidateError::Ok)
		return sendJson(req, "400 Bad Request", "{\"ok\":false,\"error\":\"invalid\"}");
	std::string cfg;  // encode the echo first: a failure after saving would look unsaved
	if (!config::toJson(incoming, cfg))
		return sendJson(req, "500 Internal Server Error", "{\"ok\":false,\"error\":\"encode\"}");
	if (!config::save(*g_store, incoming))
		return sendJson(req, "500 Internal Server Error", "{\"ok\":false,\"error\":\"store\"}");

	bool restart = queryFlag(req, "restart") || config::requiresRestart(g_config.settings, incoming.settings);
	g_config = std::move(incoming);
	g_unreadable = false;
	uint32_t newRev = ++g_rev;

	std::string out = "{\"conflict\":false,\"rev\":" + std::to_string(newRev) +
	                  ",\"restart\":" + (restart ? "true" : "false") +
	                  ",\"config\":" + cfg + "}";
	esp_err_t res = sendJson(req, "200 OK", out);  // flush the response before acting
	enqueue(restart ? Pending::Restart : Pending::Apply);
	return res;
}

esp_err_t handleFactoryReset(httpd_req_t* req) {
	esp_err_t err;
	if (!requireNoBody(req, err) || !requireSession(req, err) || !requireCsrf(req, err))
		return err;
	esp_err_t res = sendJson(req, "200 OK", "{\"ok\":true}");
	enqueue(Pending::Factory);
	return res;
}

// Reboot after persisting: HomeSpan binds the OTA password once at begin(), so setup() re-arms it.
esp_err_t handleRegenOtaPassword(httpd_req_t* req) {
	esp_err_t err;
	if (!requireNoBody(req, err) || !requireSession(req, err) || !requireCsrf(req, err))
		return err;
	std::string pw = runtime::makeOtaPassword();
	runtime::AuthStore auth;
	if (!auth.ok() || !auth.setOtaPassword(pw))
		return sendJson(req, "500 Internal Server Error", "{\"ok\":false,\"error\":\"store\"}");
	g_otaPassword = pw;
	esp_err_t res = sendJson(req, "200 OK", "{\"ok\":true}");
	enqueue(Pending::Restart);
	return res;
}

const char* failReasonText(learn::FailReason r) {
	switch (r) {
		case learn::FailReason::Rolling: return "rolling";
		case learn::FailReason::Noisy:   return "noisy";
		case learn::FailReason::Timeout: return "timeout";
	}
	return "timeout";
}

// Arm a capture: request the loop task start the receiver. Non-blocking (httpd stays free).
esp_err_t handleLearnStart(httpd_req_t* req) {
	esp_err_t err;
	if (!requireSession(req, err))
		return err;
	if (g_learnLock) {
		xSemaphoreTake(g_learnLock, portMAX_DELAY);
		g_learnPhase = LearnPhase::StartReq;
		xSemaphoreGive(g_learnLock);
	}
	return sendJson(req, "200 OK", "{\"ok\":true}");
}

// Read-only: report the in-flight capture's outcome for the client's poll loop.
esp_err_t handleLearnPoll(httpd_req_t* req) {
	esp_err_t err;
	if (!requireSession(req, err))
		return err;
	LearnPhase         phase = LearnPhase::Idle;
	config::StoredCode code;
	learn::FailReason  reason = learn::FailReason::Timeout;
	if (g_learnLock) {
		xSemaphoreTake(g_learnLock, portMAX_DELAY);
		phase = g_learnPhase;
		if (phase == LearnPhase::Captured)
			code = g_learnCode;
		reason = g_learnReason;
		xSemaphoreGive(g_learnLock);
	}
	if (phase == LearnPhase::Captured) {
		std::string cj;
		if (!config::codeToJson(code, cj))
			return sendJson(req, "500 Internal Server Error", "{\"ok\":false,\"error\":\"encode\"}");
		return sendJson(req, "200 OK", "{\"ok\":true,\"code\":" + cj + "}");
	}
	if (phase == LearnPhase::Failed)
		return sendJson(req, "200 OK",
		                std::string("{\"ok\":false,\"reason\":\"") + failReasonText(reason) + "\"}");
	// Canceled elsewhere, or lost to a reboot?
	if (phase == LearnPhase::Idle || phase == LearnPhase::CancelReq)
		return sendJson(req, "200 OK", "{\"ok\":false,\"reason\":\"timeout\"}");
	return sendJson(req, "200 OK", "{\"status\":\"listening\"}");
}

esp_err_t handleLearnCancel(httpd_req_t* req) {
	esp_err_t err;
	if (!requireNoBody(req, err) || !requireSession(req, err))
		return err;
	if (g_learnLock) {
		xSemaphoreTake(g_learnLock, portMAX_DELAY);
		g_learnPhase = LearnPhase::CancelReq;
		xSemaphoreGive(g_learnLock);
	}
	return sendJson(req, "200 OK", "{\"ok\":true}");
}

void registerUri(httpd_handle_t server, const char* path, httpd_method_t method,
                 esp_err_t (*fn)(httpd_req_t*)) {
	httpd_uri_t uri = {
		.uri      = path,
		.method   = method,
		.handler  = fn,
		.user_ctx = nullptr,
	};
	httpd_register_uri_handler(server, &uri);
}

}  // namespace

void configApiBegin(const config::Config& cfg, bool unreadable) {
	g_config = cfg;
	g_unreadable = unreadable;
	g_rev    = esp_random() >> 1;  // so a tab from before a reboot conflicts
	g_store  = new config::NvsBlobStore();
	g_lock   = xSemaphoreCreateMutex();
	g_learnLock = xSemaphoreCreateMutex();

	// Cache the onboarding-set pairing code once, formatted for display.
	runtime::AuthStore auth;
	std::string raw;
	if (auth.ok() && auth.getSetupCode(raw) && raw.size() == 8)
		g_setupCode = raw.substr(0, 3) + "-" + raw.substr(3, 2) + "-" + raw.substr(5, 3);
	std::string otapw;
	if (auth.ok() && auth.getOtaPassword(otapw))
		g_otaPassword = otapw;
}

void registerConfigApi(httpd_handle_t server) {
	registerUri(server, "/api/config", HTTP_GET, handleGetConfig);
	registerUri(server, "/api/status", HTTP_GET, handleGetStatus);
	registerUri(server, "/api/config", HTTP_POST, handlePostConfig);
	registerUri(server, "/api/factory-reset", HTTP_POST, handleFactoryReset);
	registerUri(server, "/api/ota-password/regenerate", HTTP_POST, handleRegenOtaPassword);
	registerUri(server, "/api/learn/start", HTTP_GET, handleLearnStart);
	registerUri(server, "/api/learn/poll", HTTP_GET, handleLearnPoll);
	registerUri(server, "/api/learn/cancel", HTTP_POST, handleLearnCancel);
}

void pollConfigApply() {
	if (!g_lock)
		return;
	Pending        action = Pending::None;
	config::Config cfg;
	if (xSemaphoreTake(g_lock, 0) == pdTRUE) {
		action = g_pending;
		if (action == Pending::Apply)
			cfg = std::move(g_pendingCfg);
		g_pending = Pending::None;
		xSemaphoreGive(g_lock);
	}
	switch (action) {
		case Pending::Apply:
			applyConfigChange(cfg);
			setLedEnabled(cfg.settings.ledEnabled);  // live display pref; no restart needed
			break;
		case Pending::Restart:
			delay(150);  // let the HTTP response flush before the socket drops
			ESP.restart();
			break;
		case Pending::Factory:
			delay(150);
			nvs_flash_erase();  // wipes config, auth, HomeKit pairing, and WiFi creds
			ESP.restart();
			break;
		case Pending::None:
			break;
	}
}

// Loop-task owner of the learn driver: reads the httpd-set phase, drives capture, publishes
// the result. Publishes under g_learnLock but calls the driver outside it (no httpd wait).
void pollLearnApi() {
	if (!g_learnLock)
		return;
	if (xSemaphoreTake(g_learnLock, 0) != pdTRUE)
		return;  // non-blocking: never stall loop() on the httpd learn handlers
	LearnPhase phase = g_learnPhase;
	xSemaphoreGive(g_learnLock);

	switch (phase) {
		case LearnPhase::StartReq:
			startLearn();
			xSemaphoreTake(g_learnLock, portMAX_DELAY);
			if (g_learnPhase == LearnPhase::StartReq)  // honor a cancel that raced the arm
				g_learnPhase = LearnPhase::Listening;
			xSemaphoreGive(g_learnLock);
			break;
		case LearnPhase::CancelReq:
			cancelLearn();
			xSemaphoreTake(g_learnLock, portMAX_DELAY);
			if (g_learnPhase == LearnPhase::CancelReq)  // keep a start that raced the cancel
				g_learnPhase = LearnPhase::Idle;
			xSemaphoreGive(g_learnLock);
			break;
		case LearnPhase::Listening: {
			pollLearn();  // drains bursts, ticks the window, stops RX on a terminal state
			learn::State st = learnState();
			if (st == learn::State::Captured) {
				config::StoredCode code = takeLearnedCode();  // resets the machine to Idle
				xSemaphoreTake(g_learnLock, portMAX_DELAY);
				if (g_learnPhase == LearnPhase::Listening) {
					g_learnCode  = std::move(code);
					g_learnPhase = LearnPhase::Captured;
				}
				xSemaphoreGive(g_learnLock);
			} else if (st == learn::State::Failed) {
				learn::FailReason reason = learnFailReason();  // machine self-heals on next begin()
				xSemaphoreTake(g_learnLock, portMAX_DELAY);
				if (g_learnPhase == LearnPhase::Listening) {
					g_learnReason = reason;
					g_learnPhase  = LearnPhase::Failed;
				}
				xSemaphoreGive(g_learnLock);
			}
			break;
		}
		default:  // Idle / Captured / Failed: terminal result waiting for the client
			break;
	}
}

}  // namespace web
