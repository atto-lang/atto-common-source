/* Host-only simulation RNG candidate. Never use for cryptographic entropy.
 * Philox4x32-10 KATs: DEShawResearch/random123 tests/kat_vectors.
 * This is a reference, not an Atto compiler implementation. */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

typedef struct { uint32_t w[4]; } Block;
static Block philox(Block c, uint32_t k0, uint32_t k1) {
    for (unsigned i = 0; i < 10; ++i) {
        uint64_t p0 = UINT64_C(0xd2511f53) * c.w[0];
        uint64_t p1 = UINT64_C(0xcd9e8d57) * c.w[2];
        c = (Block){{(uint32_t)(p1 >> 32) ^ c.w[1] ^ k0, (uint32_t)p1,
                     (uint32_t)(p0 >> 32) ^ c.w[3] ^ k1, (uint32_t)p0}};
        k0 += UINT32_C(0x9e3779b9);
        k1 += UINT32_C(0xbb67ae85);
    }
    return c;
}
/* Candidate logical coordinates: stream and block are independent u64s. */
static Block coordinate(uint64_t stream, uint64_t block) {
    return (Block){{(uint32_t)block, (uint32_t)(block >> 32),
                    (uint32_t)stream, (uint32_t)(stream >> 32)}};
}
static int next_block(uint64_t *block) {
    if (*block == UINT64_MAX) return 0;
    ++*block;
    return 1;
}
static int same(Block a, Block b) {
    for (unsigned i = 0; i < 4; ++i) if (a.w[i] != b.w[i]) return 0;
    return 1;
}
int main(void) {
    assert(same(philox((Block){{0,0,0,0}},0,0),
                (Block){{0x6627e8d5,0xe169c58d,0xbc57ac4c,0x9b00dbd8}}));
    assert(same(philox((Block){{UINT32_MAX,UINT32_MAX,UINT32_MAX,UINT32_MAX}},UINT32_MAX,UINT32_MAX),
                (Block){{0x408f276d,0x41c83b0e,0xa20bc7c6,0x6d5451fd}}));
    assert(same(philox((Block){{0x243f6a88,0x85a308d3,0x13198a2e,0x03707344}},0xa4093822,0x299f31d0),
                (Block){{0xd16cfe09,0x94fdcceb,0x5001e420,0x24126ea1}}));
    const uint64_t boundaries[] = {0,1,UINT32_MAX,UINT64_C(1)<<32,UINT64_MAX-1,UINT64_MAX};
    for (unsigned i=0; i<6; ++i) for (unsigned j=0; j<6; ++j) {
        Block c=coordinate(boundaries[i], boundaries[j]);
        assert((((uint64_t)c.w[3]<<32)|c.w[2]) == boundaries[i]);
        assert((((uint64_t)c.w[1]<<32)|c.w[0]) == boundaries[j]);
    }
    uint64_t block=UINT64_MAX-1;
    assert(next_block(&block) && block==UINT64_MAX);
    assert(!next_block(&block) && block==UINT64_MAX);
    Block serial[4096];
    for (unsigned i=0; i<4096; ++i)
        serial[i]=philox(coordinate(i/64,i%64),0x12345678,0x9abcdef0);
    /* Odd stride permutes every index in a power-of-two domain. */
    unsigned seen[4096]={0};
    for (unsigned j=0; j<4096; ++j) {
        unsigned i=(j*4051u+17u)%4096u;
        assert(!seen[i]++);
        assert(same(serial[i],philox(coordinate(i/64,i%64),0x12345678,0x9abcdef0)));
    }
    for (unsigned i=0; i<4096; ++i) assert(seen[i]==1);
    for (unsigned i=0; i<4096; ++i) {
        printf("%08x %08x %08x %08x\n", (unsigned)serial[i].w[0],
               (unsigned)serial[i].w[1], (unsigned)serial[i].w[2], (unsigned)serial[i].w[3]);
    }
    fprintf(stderr,"HOST_ONLY 3 KATs, 36 coordinate boundaries, 4096 schedule replay blocks, counter exhaustion PASS\n");
    return 0;
}
