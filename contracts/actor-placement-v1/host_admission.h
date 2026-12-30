#ifndef ATTO_HOST_ADMISSION_V1
#define ATTO_HOST_ADMISSION_V1
#include "placement.h"

/* Host-private records. Never load them from guest memory. Host authenticates
 * the caller and supplies the current actor and tenant records under the same
 * lock as dispatch. Matching IDs alone cannot authenticate a caller.
 * Trust 1 is trusted host code. No untrusted profile is qualified here. */
typedef struct {
    atto_actor_v1 owner;
    atto_binding_v1 binding;
    uint64_t expires_exclusive;
    uint32_t live;
    uint32_t trust;
} atto_host_grant_v1;

typedef struct {
    atto_tenant_v1 identity;
    uint32_t live;
} atto_host_domain_v1;

static inline int atto_host_allows_v1(const atto_host_grant_v1 *grant,
                                      const atto_host_domain_v1 *domain,
                                      atto_actor_v1 actor,
                                      atto_binding_v1 request, uint64_t now) {
    if (!grant || grant->live != 1 || grant->trust != 1 ||
        now >= grant->expires_exclusive || !actor.slot || !actor.generation ||
        actor.slot != grant->owner.slot || actor.generation != grant->owner.generation ||
        !atto_binding_shape_v1(request) || !atto_binding_shape_v1(grant->binding))
        return 0;
    const atto_binding_v1 issued = grant->binding;
    if (issued.placement != request.placement ||
        issued.admission.slot != request.admission.slot ||
        issued.admission.generation != request.admission.generation ||
        issued.tenant.slot != request.tenant.slot ||
        issued.tenant.generation != request.tenant.generation)
        return 0;
    if (issued.placement == ATTO_DIRECT_V1) return domain == 0;
    return domain && domain->live == 1 &&
           domain->identity.slot == issued.tenant.slot &&
           domain->identity.generation == issued.tenant.generation;
}
#endif
