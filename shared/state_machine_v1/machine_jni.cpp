#include "machine_abi.h"
#include <jni.h>
#include <vector>

// Perform no JVM callbacks while the checker runs. The snapshot is bounded,
// and the checker never holds references to the VM's input or output storage.
extern "C" JNIEXPORT jint JNICALL
Java_dev_oreslang_launcher_MachineSource_compile0(JNIEnv* env, jclass,
                                                 jbyteArray input, jbyteArray output) {
  if (!input || !output || env->GetArrayLength(output)<ATTO_MACHINE_V1_REPLY) return 0;
  const jsize length=env->GetArrayLength(input);
  if (length>ATTO_MACHINE_V1_SOURCE) return 0;
  try {
    std::vector<jbyte> source(length+1);
    env->GetByteArrayRegion(input,0,length,source.data());
    if (env->ExceptionCheck()) return 0;
    char reply[ATTO_MACHINE_V1_REPLY];
    const int n=atto_machine_v1_compile(reinterpret_cast<const unsigned char*>(source.data()),
                                        length,reply,sizeof(reply));
    if (n) env->SetByteArrayRegion(output,0,n<0 ? -n : n,reinterpret_cast<const jbyte*>(reply));
    return n;
  } catch (...) {
    return 0;
  }
}
