import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;

/** Experimental declaration identity codec, not a Java compiler resolver. */
public final class IncrementalDeclId {
    private static final Set<String> KINDS = Set.of("function", "method", "constructor",
            "type", "field", "actor", "constant");
    private static byte[] text(String s, int max) {
        if (s == null || s.isEmpty() || s.length() > max ||
                s.chars().anyMatch(c -> c < 32 || c == 127))
            throw new IllegalArgumentException("invalid identity component");
        try {
            var b = StandardCharsets.UTF_8.newEncoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).encode(CharBuffer.wrap(s));
            if (b.remaining() > max) throw new IllegalArgumentException("identity component exceeds byte bound");
            byte[] out = new byte[b.remaining()];
            b.get(out);
            return out;
        } catch (CharacterCodingException ex) {
            throw new IllegalArgumentException("invalid Unicode identity", ex);
        }
    }
    private static void frame(DataOutputStream out, String s) throws IOException {
        byte[] bytes = text(s, 4096);
        out.writeInt(bytes.length);
        out.write(bytes);
    }
    private static void sequence(DataOutputStream out, List<String> items) throws IOException {
        if (items == null || items.size() > 128) throw new IllegalArgumentException("invalid identity sequence");
        out.writeInt(items.size());
        for (String s : items) frame(out, s);
    }
    public static byte[] canonical(String pkg, String scopeKind, String scope,
                                   List<String> enclosing, String kind, String name,
                                   List<String> overload) {
        text(pkg, 512);
        text(scope, 4096);
        text(name, 512);
        int tag;
        if ("namespace".equals(scopeKind)) {
            if (!scope.matches("[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*"))
                throw new IllegalArgumentException("invalid resolved namespace");
            tag = 'N';
        } else if ("file".equals(scopeKind)) {
            if (!scope.endsWith(".atto") || scope.contains("\\") || scope.contains(":"))
                throw new IllegalArgumentException("invalid logical file scope");
            for (String p : scope.split("/", -1))
                if (p.isEmpty() || p.equals(".") || p.equals(".."))
                    throw new IllegalArgumentException("invalid logical file scope");
            tag = 'F';
        } else throw new IllegalArgumentException("invalid scope kind");
        if (kind == null || !KINDS.contains(kind)) throw new IllegalArgumentException("unsupported declaration kind");
        var bytes = new ByteArrayOutputStream();
        try (var out = new DataOutputStream(bytes)) {
            out.write("atto.incremental.decl-id.v1\0".getBytes(StandardCharsets.US_ASCII));
            frame(out, pkg);
            out.writeByte(tag);
            frame(out, scope);
            sequence(out, enclosing);
            frame(out, kind);
            frame(out, name);
            sequence(out, overload);
        } catch (IOException impossible) { throw new IllegalStateException(impossible); }
        if (bytes.size() > 65536) throw new IllegalArgumentException("declaration identity exceeds bound");
        return bytes.toByteArray();
    }
}
