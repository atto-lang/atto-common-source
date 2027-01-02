#pragma once
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

// Synchronous compiler boundary, never linked into an emitted guest.
// Pass a readable source span and a separate writable buffer of the given size.
// Positive return: projection byte count, including LF. Negative: negated
// diagnostic byte count, excluding LF. Neither is NUL terminated. Zero:
// invalid call or internal failure. Never consume a partial or stale response.
enum { ATTO_MACHINE_V1_REPLY = 512, ATTO_MACHINE_V1_SOURCE = 65536 };
int atto_machine_v1_compile(const unsigned char *source, size_t length,
                            char *reply, size_t capacity);
#ifdef __cplusplus
}
#endif
