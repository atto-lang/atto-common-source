#include "placement.h"
#include <assert.h>
int main(void) {
    atto_binding_v1 b = {ATTO_DIRECT_V1, 0, {0,0}, {1,1}};
    assert(atto_binding_shape_v1(b));
    b.tenant.slot = 1;
    assert(!atto_binding_shape_v1(b));
    b.placement = ATTO_HOSTED_V1;
    assert(!atto_binding_shape_v1(b));
    b.tenant.generation = 1;
    assert(atto_binding_shape_v1(b));
    b.admission.generation = 0;
    assert(!atto_binding_shape_v1(b));
    b.admission.generation = 1;
    b.placement = 99;
    assert(!atto_binding_shape_v1(b));
    return 0;
}
