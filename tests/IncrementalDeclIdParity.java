import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Collections;

public final class IncrementalDeclIdParity {
    static String decode(String s) {
        return new String(HexFormat.of().parseHex(s), StandardCharsets.UTF_8);
    }
    static List<String> seq(String s) {
        return s.isEmpty() ? List.of() : Arrays.stream(s.split(",", -1)).map(IncrementalDeclIdParity::decode).toList();
    }
    static void check(boolean ok) {
        if (!ok) throw new AssertionError("declaration identity parity");
    }
    static void deny(Runnable action) {
        try { action.run(); }
        catch (IllegalArgumentException expected) { return; }
        throw new AssertionError("invalid identity accepted");
    }
    static byte[] encode(String p,String sk,String s,List<String> e,String k,String n,List<String> o) {
        return IncrementalDeclId.canonical(p,sk,s,e,k,n,o);
    }
    public static void main(String[] args) throws Exception {
        var seen = new HashSet<String>();
        int count = 0;
        try (var lines = Files.lines(Path.of(args[0]), StandardCharsets.UTF_8)) {
            for (String line : (Iterable<String>) lines::iterator) {
                String[] f = line.split("\t", -1);
                check(f.length == 8);
                String actual = HexFormat.of().formatHex(encode(decode(f[0]),f[1],decode(f[2]),seq(f[3]),f[4],decode(f[5]),seq(f[6])));
                check(actual.equals(f[7]) && seen.add(actual));
                count++;
            }
        }
        check(count == 13440);
        var empty = List.<String>of();
        String p = "workspace:shop", k = "function", n = "send", sk = "namespace", s = "a.b";
        deny(()->encode(p,"unknown",s,empty,k,n,empty));
        deny(()->encode(p,sk,"a..b",empty,k,n,empty));
        deny(()->encode(p,sk,"a\n",empty,k,n,empty));
        deny(()->encode("",sk,s,empty,k,n,empty));
        deny(()->encode(p,sk,s,empty,k,"\ud800",empty));
        deny(()->encode(p,sk,s,empty,k,"x\0y",empty));
        deny(()->encode(p,sk,s,empty,k,"𐐀".repeat(129),empty));
        deny(()->encode(p,sk,s,empty,k,n,List.of("")));
        deny(()->encode(p,sk,s,Collections.nCopies(129,"a"),k,n,empty));
        deny(()->encode(p,"file","../a.atto",empty,k,n,empty));
        deny(()->encode(p,"file","/a.atto",empty,k,n,empty));
        deny(()->encode(p,"file","x\\a.atto",empty,k,n,empty));
        deny(()->encode(p,sk,s,empty,k,n,Collections.nCopies(128,"a".repeat(4096))));
        System.out.println("JVM: "+count+" exact canonical byte matches; 13 invalid controls denied");
    }
}
