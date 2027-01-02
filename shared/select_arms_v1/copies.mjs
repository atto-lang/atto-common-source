// Which files each compiler copies from this directory, and where it keeps them.
const rust = {'select_arms_v1.rs': 'src/select_arms_v1.rs'};
const java = {'SelectArmsV1.java': 'src/main/java/dev/oreslang/compiler/SelectArmsV1.java'};
const ports = {
  c: rust, cranelift: rust, mini: rust, rs: rust, rust,
  llvm: {...rust, 'select_arms_v1.hpp': 'src/main/cpp/oreslang/select_arms_v1.hpp'},
  forge: {'select_arms_v1.hpp': 'compiler/select_arms_v1.hpp'},
  net: {'SelectArmsV1.cs': 'compiler/Atto.Cil.Compiler/SelectArmsV1.cs'},
  java, graal: java,
  js: {'select-arms-v1.mjs': 'src/select-arms-v1.mjs'},
};
const tests = Object.fromEntries(['corpus.txt', 'check-corpus.mjs'].map(t => [t, `tests/select_arms_v1/${t}`]));

// Compiler name -> [file here, path in the compiler][].
export const copies = Object.fromEntries(
  Object.entries(ports).map(([name, files]) => [name, Object.entries({...files, ...tests})]));
