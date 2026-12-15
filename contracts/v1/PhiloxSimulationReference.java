// HOST_ONLY deterministic simulation reference; not cryptographic randomness.
public final class PhiloxSimulationReference {
    private PhiloxSimulationReference() {}
    static int[] block(int[] input, int k0, int k1) {
        int a = input[0], b = input[1], c = input[2], d = input[3];
        for (int round = 0; round < 10; round++) {
            // The signed long stores the full unsigned 64-bit product bit pattern.
            long p = Integer.toUnsignedLong(a) * 0xd2511f53L;
            long q = Integer.toUnsignedLong(c) * 0xcd9e8d57L;
            int na = (int)(q >>> 32) ^ b ^ k0;
            int nc = (int)(p >>> 32) ^ d ^ k1;
            a = na; b = (int)q; c = nc; d = (int)p;
            k0 += 0x9e3779b9; k1 += 0xbb67ae85;
        }
        return new int[]{a,b,c,d};
    }
    static int[] coordinate(long stream, long index) {
        return new int[]{(int)index, (int)(index >>> 32), (int)stream, (int)(stream >>> 32)};
    }
    static long join(int lo, int hi) {
        return Integer.toUnsignedLong(lo) | ((long)hi << 32);
    }
    static void require(boolean condition) {
        if (!condition) throw new AssertionError("Philox reference mismatch");
    }
    static void kat(int[] in, int k0, int k1, int[] expected) {
        require(java.util.Arrays.equals(block(in,k0,k1),expected));
    }
    public static void main(String[] args) {
        kat(new int[4],0,0,new int[]{0x6627e8d5,0xe169c58d,0xbc57ac4c,0x9b00dbd8});
        kat(new int[]{-1,-1,-1,-1},-1,-1,new int[]{0x408f276d,0x41c83b0e,0xa20bc7c6,0x6d5451fd});
        kat(new int[]{0x243f6a88,0x85a308d3,0x13198a2e,0x03707344},0xa4093822,0x299f31d0,
            new int[]{0xd16cfe09,0x94fdcceb,0x5001e420,0x24126ea1});
        long[] bounds = {0,1,0xffffffffL,1L<<32,Long.MAX_VALUE,Long.MIN_VALUE,-2,-1};
        for (long s : bounds) for (long i : bounds) {
            int[] c = coordinate(s,i);
            require(join(c[0],c[1]) == i && join(c[2],c[3]) == s);
        }
        for (int i = 0; i < 4096; i++) {
            int[] w = block(coordinate(i/64,i%64),0x12345678,0x9abcdef0);
            System.out.printf(java.util.Locale.ROOT,"%08x %08x %08x %08x%n",w[0],w[1],w[2],w[3]);
        }
        System.err.println("HOST_ONLY: 3 KATs, 64 coordinate boundary pairs, 4096 blocks");
    }
}
