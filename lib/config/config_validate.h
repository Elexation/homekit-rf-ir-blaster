#pragma once

#include "config_model.h"

namespace config {

enum class ValidateError {
	Ok = 0,
	TooManyDevices,
	DuplicateDeviceId,
	NextIdNotMonotonic,
	ReservedDeviceId,
	BadService,
	EmptyLearnedCode,
	OddPulseCount,
	TooManyPulses,
	BadRfFreq,
	BadIrCarrier,
	BadRepeatCount,
	BadRepeatDelay,
	BadFrameRepeat,
	BadListenPort,
	ReservedListenPort,
	DomainTooLong,
	BadCanonicalDomain,
	NameTooLong,
	BadRollingFlag,
	EmptyName,
	HttpsOnRedirectPort,
	NextIdTooHigh,
};

// Structural bounds and invariants; byte-size and depth ceilings live in the codec.
ValidateError validate(const Config& cfg);

// validate(), plus rules for new saves only. A stored config failing
// validate() loads as empty, so never move these there.
ValidateError validateIncoming(const Config& cfg);

inline bool isValid(const Config& cfg) {
	return validate(cfg) == ValidateError::Ok;
}

}  // namespace config
