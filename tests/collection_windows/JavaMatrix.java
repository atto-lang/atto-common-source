import dev.oreslang.runtime.*;
import java.io.OutputStream;
import java.nio.file.Path;
import java.util.Map;

class JavaMatrix {
    public static void main(String[] args) {
        for (String arg : args) {
            Path path = Path.of(arg).toAbsolutePath();
            String id = path.getFileName().toString().replace(".atto", "");
            boolean valid = false;
            try {
                LinkedProgramRunner.validate(path, Map.of());
                valid = true;
                var result = LinkedProgramRunner.runWithExitStatus(
                    path, IsolatePolicy.developer(), ExecutionProfile.serverJit(),
                    OutputStream.nullOutputStream(), OutputStream.nullOutputStream());
                System.out.println(id + "\t" + result.exitStatus());
            } catch (Exception error) {
                String phase = valid ? "error" : "reject";
                System.out.println(id + "\t" + phase + "\t" + error.toString().replace('\n', ' '));
            }
        }
    }
}
