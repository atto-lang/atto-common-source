import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;

/** Host reference for resolved identity fields only; not a guest compiler. */
public final class SourceIdentityVectors {
    static final HexFormat HEX = HexFormat.of();
    static byte[] utf8(String s) throws CharacterCodingException {
        var b = StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap(s));
        byte[] r = new byte[b.remaining()]; b.get(r); return r;
    }
    static byte[] frame(byte[]... fields) throws IOException {
        var out = new ByteArrayOutputStream();
        var data = new DataOutputStream(out);
        data.writeBytes("atto.source-id.v1"); data.writeByte(0);
        for (var f : fields) { data.writeInt(f.length); data.write(f); }
        return out.toByteArray();
    }
    static String uuid(byte[] encoded) throws Exception {
        byte[] h = MessageDigest.getInstance("SHA-256").digest(encoded);
        h[6] = (byte)((h[6] & 15) | 128); h[8] = (byte)((h[8] & 63) | 128);
        var b = ByteBuffer.wrap(h); return new UUID(b.getLong(), b.getLong()).toString();
    }
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    static List<byte[]> words(int max) {
        var words = new ArrayList<byte[]>();
        for (int n=0; n<=max; n++) for (int v=0; v<(1<<n); v++) {
            byte[] w = new byte[n]; for(int i=0;i<n;i++) w[i]=(byte)((v>>i)&1); words.add(w);
        }
        return words;
    }
    public static void main(String[] args) throws Exception {
        int n=0; var domains=new HashSet<String>();
        for (String line : Files.readAllLines(Path.of(args[0]))) {
            if (line.startsWith("#")) continue;
            String[] p=line.split("\\t",-1); check(p.length>=4);
            byte[][] f=new byte[p.length-1][];
            f[0]=utf8(p[0]); f[1]=utf8(p[1]);
            for(int i=3;i<p.length;i++) f[i-1]=HEX.parseHex(p[i]);
            String got=uuid(frame(f)); check(got.equals(p[2]));
            check(UUID.fromString(got).version()==8 && UUID.fromString(got).variant()==2);
            domains.add(p[0]); n++;
        }
        check(n==14 && domains.size()==10);
        var seen=new HashSet<String>(); var words=words(7);
        for (byte[] a:words) for(byte[] b:words) {
            byte[] x=frame(utf8("named-ns"),utf8("example"),a,b);
            check(seen.add(HEX.formatHex(x)));
            // Constructive inverse: exact fixed prefix, then length-delimited fields.
            var in=new DataInputStream(new ByteArrayInputStream(x));
            check(Arrays.equals(in.readNBytes(18),utf8("atto.source-id.v1\0")));
            for(byte[] f:new byte[][]{utf8("named-ns"),utf8("example"),a,b}) {
                int len=in.readInt(); check(len==f.length && Arrays.equals(in.readNBytes(len),f));
            }
            check(in.read()==-1);
        }
        check(seen.size()==65025);
        boolean rejected=false; try { utf8("\ud800"); } catch(CharacterCodingException e) { rejected=true; }
        check(rejected);
        System.out.printf("%d UUID vectors, %d domains, %d framing round trips and uniqueness checks; malformed UTF-16 rejected%n",n,domains.size(),seen.size());
    }
}
