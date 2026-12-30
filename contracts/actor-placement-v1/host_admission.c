#include "host_admission.h"
#include <assert.h>
int main(void) {
    atto_actor_v1 a = {1, 2};
    atto_binding_v1 b = {ATTO_HOSTED_V1, 0, {3, 4}, {5, 6}};
    atto_host_domain_v1 d = {b.tenant, 1};
    atto_host_grant_v1 g = {a, b, 100, 1, 1};
    assert(atto_host_allows_v1(&g, &d, a, b, 99));
    assert(!atto_host_allows_v1(&g, &d, a, b, 100));
    assert(!atto_host_allows_v1(0, &d, a, b, 1));
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
    d.live = 0;
    assert(!atto_host_allows_v1(&g, &d, a, b, 1));
    d.live = 1;
    ++d.identity.generation;
    assert(!atto_host_allows_v1(&g, &d, a, b, 1));
    b.placement = ATTO_DIRECT_V1;
    b.tenant.slot = b.tenant.generation = 0;
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
    g.binding = b;
    assert(atto_host_allows_v1(&g, 0, a, b, 1));
    assert(!atto_host_allows_v1(&g, &d, a, b, 1));
    g.trust = 0;
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
    g.trust = 1;
    ++a.generation;
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
    --a.generation;
    ++b.admission.generation;
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
    --b.admission.generation;
    g.live = 0;
    assert(!atto_host_allows_v1(&g, 0, a, b, 1));
}
