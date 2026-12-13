/* HOST_ONLY simulation stream reference, not a cryptographic RNG. */
#define main philox_reference_main
#include "philox_simulation_v1.c"
#undef main

typedef struct { uint64_t stream, block; unsigned lane; int exhausted; } Cursor;
/* Canonical exhausted state retains final block/lane. No outputs on failure. */
static int valid(Cursor c) {
    return c.lane < 4 && (c.exhausted == 0 ||
        (c.exhausted == 1 && c.block == UINT64_MAX && c.lane == 3));
}
static int step(Cursor *c, uint32_t k0, uint32_t k1, uint32_t *out) {
    if (!valid(*c) || c->exhausted) return 0;
    *out = philox(coordinate(c->stream,c->block),k0,k1).w[c->lane];
    if (c->lane < 3) ++c->lane;
    else if (c->block == UINT64_MAX) c->exhausted = 1;
    else { ++c->block; c->lane = 0; }
    return 1;
}
static int equal_cursor(Cursor a, Cursor b) {
    return a.stream==b.stream && a.block==b.block && a.lane==b.lane && a.exhausted==b.exhausted;
}
int main(void) {
    const uint64_t bounds[]={0,1,UINT32_MAX,UINT64_C(1)<<32,UINT64_MAX-1,UINT64_MAX};
    unsigned transitions=0, failures=0;
    for (unsigned s=0;s<6;++s) for (unsigned b=0;b<6;++b) for (unsigned l=0;l<4;++l) {
        Cursor c={bounds[s],bounds[b],l,0};
        for (unsigned i=0;i<12;++i) {
            Cursor old=c; uint32_t out=0xabcdef01;
            if (old.exhausted) {
                assert(!step(&c,1,2,&out)); assert(out==0xabcdef01 && equal_cursor(c,old)); ++failures; continue;
            }
            assert(step(&c,1,2,&out)); ++transitions;
            assert(out==philox(coordinate(old.stream,old.block),1,2).w[old.lane]);
            assert(valid(c) && c.stream==old.stream);
            if (old.lane<3) assert(c.block==old.block && c.lane==old.lane+1 && !c.exhausted);
            else if (old.block==UINT64_MAX) assert(c.block==old.block && c.lane==3 && c.exhausted);
            else assert(c.block==old.block+1 && c.lane==0 && !c.exhausted);
        }
    }
    const Cursor bad[]={{0,0,4,0},{0,0,0,1},{0,UINT64_MAX,2,1},{0,UINT64_MAX,3,2}};
    for (unsigned i=0;i<sizeof bad/sizeof bad[0];++i) {
        Cursor c=bad[i]; uint32_t out=17;
        assert(!step(&c,1,2,&out) && out==17 && equal_cursor(c,bad[i])); ++failures;
    }
    for (unsigned s=0;s<64;++s) {
        Cursor c={s,0,0,0};
        for (unsigned i=0;i<256;++i) {
            Cursor replay=c; uint32_t a,b;
            assert(step(&c,1,2,&a) && step(&replay,1,2,&b));
            assert(a==b && equal_cursor(c,replay));
            assert(a==philox(coordinate(s,i/4),1,2).w[i%4]);
        }
    }
    printf("HOST_ONLY: %u successful boundary transitions, %u stable failures, 16384 replay pairs PASS\n",transitions,failures);
    return 0;
}
