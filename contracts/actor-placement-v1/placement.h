#ifndef ATTO_PLACEMENT_V1_H
#define ATTO_PLACEMENT_V1_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

/* Host-only draft. Handles are broker references, never guest pointers.
 * Resolve against live records under the same fence as admission.
 * Zero is invalid for every live handle. */
typedef struct { uint64_t slot, generation; } atto_actor_v1;
typedef struct { uint64_t slot, generation; } atto_heap_v1;
typedef struct { uint64_t slot, generation; } atto_tenant_v1;
typedef struct { uint64_t slot, generation; } atto_grant_v1;

#define ATTO_DIRECT_V1 1u
#define ATTO_HOSTED_V1 2u
typedef struct {
    uint32_t placement;
    uint32_t reserved;
    atto_tenant_v1 tenant;
    atto_grant_v1 admission;
} atto_binding_v1;

/* Structural checks only. Success never authorizes execution. */
static inline int atto_binding_shape_v1(atto_binding_v1 b) {
    if (b.reserved || !b.admission.slot || !b.admission.generation) return 0;
    if (b.placement == ATTO_DIRECT_V1)
        return !b.tenant.slot && !b.tenant.generation;
    return b.placement == ATTO_HOSTED_V1 && b.tenant.slot && b.tenant.generation;
}

/* Zero return means success. Ignore outputs on error.
 * Broker derives trust from authenticated code and host policy.
 * Direct requires explicit trusted grant. Hosted requires matching live
 * tenant authority and qualified confinement for untrusted execution.
 * Never downgrade on rejection. Recheck every resume and delivery. */
int32_t atto_admit_turn_v1(atto_actor_v1 actor, atto_binding_v1 binding);
int32_t atto_actor_heap_v1(atto_actor_v1 owner, atto_heap_v1 *out);
int32_t atto_heap_retire_v1(atto_actor_v1 owner, atto_heap_v1 heap);
int32_t atto_tenant_revoke_v1(atto_tenant_v1 tenant, atto_grant_v1 grant);
#ifdef __cplusplus
}
#endif
#endif
