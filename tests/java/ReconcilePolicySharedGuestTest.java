package dev.oreslang;

import dev.oreslang.runtime.ExecutionProfile;
import dev.oreslang.runtime.IsolatePolicy;
import dev.oreslang.runtime.LinkedProgramRunner;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import static org.junit.jupiter.api.Assertions.*;

final class ReconcilePolicySharedGuestTest {
    @TempDir Path temp;
    @Test void exactSharedGuest() throws Exception {
        verify("reconcile-policy-v1", "bc4eee426239a579468023066c6d5cf3690f577a", "reconcile_action(2, 1, 0, 0, 2)", "reconcile_action(true, 1, 0, 0, 2)");
    }
    @Test void exactRetryGuest() throws Exception {
        verify("reconcile-retry-v1", "284e2c7bddd2a86822e9a2ae368104d7461f1736", "reconcile_retry_decision(1, 2, 0, 0, 0)", "reconcile_retry_decision(true, 2, 0, 0, 0)");
    }
    private void verify(String kind, String hash, String before, String after) throws Exception {
        byte[] raw = Files.readAllBytes(Path.of("fixtures", kind, "smoke.atto"));
        var digest = MessageDigest.getInstance("SHA-1");
        digest.update(("blob " + raw.length + "\0").getBytes(StandardCharsets.US_ASCII));
        assertEquals(hash, HexFormat.of().formatHex(digest.digest(raw)));
        String source = new String(raw, StandardCharsets.UTF_8);
        Path entry = Files.write(temp.resolve("smoke.atto"), raw);
        assertNotNull(LinkedProgramRunner.validate(entry));
        var out = new ByteArrayOutputStream();
        var err = new ByteArrayOutputStream();
        var result = LinkedProgramRunner.runWithExitStatus(entry, IsolatePolicy.developer(),
            ExecutionProfile.serverJit(), out, err);
        assertEquals(42, result.exitStatus(), err.toString(StandardCharsets.UTF_8));
        assertEquals(0, out.size());
        assertEquals(0, err.size());
        String wrong = source.replace(before, after);
        assertNotEquals(source, wrong);
        Path negative = Files.writeString(temp.resolve("wrong-type.atto"), wrong);
        RuntimeException rejected = assertThrows(RuntimeException.class, () -> LinkedProgramRunner.validate(negative));
        assertNotNull(rejected.getMessage());
        assertTrue(rejected.getMessage().toLowerCase(java.util.Locale.ROOT).matches("(?s).*(type|bool|int).*"), rejected.getMessage());
        System.out.println("RECONCILE_JAVA_GUEST_PASS result=42 negative=type profile=serverJit fixture=" + hash);
    }
}
