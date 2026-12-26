"""Execute the portable pilot via LLVM's C API and Node's WebAssembly engine."""
import ctypes as c
import ctypes.util
from pathlib import Path
import subprocess
import sys
from consume_test import expected, positive, invalid_sources, inputs, require

binary = Path(sys.argv[1]).resolve(strict=True)
lib = c.CDLL(ctypes.util.find_library("LLVM-19") or "libLLVM-19.so")
ptr, string, integer = c.c_void_p, c.c_char_p, c.c_int
def api(name, result, *args):
    f = getattr(lib, "LLVM"+name)
    f.argtypes = args
    f.restype = result
    return f
for suffix in ["TargetInfo","Target","TargetMC","AsmPrinter"]:
    api("InitializeX86"+suffix,None)()
api("LinkInMCJIT",None)()
context = api("GetGlobalContext",ptr)()
def execute(code):
    buf=api("CreateMemoryBufferWithMemoryRangeCopy",ptr,string,c.c_size_t,string)(code,len(code),b"order")
    module,engine,error=ptr(),ptr(),string()
    parse=api("ParseIRInContext",integer,ptr,ptr,c.POINTER(ptr),c.POINTER(string))
    require(parse(context,buf,c.byref(module),c.byref(error))==0,error.value)
    verify=api("VerifyModule",integer,ptr,integer,c.POINTER(string))
    require(verify(module,2,c.byref(error))==0,error.value)
    create=api("CreateExecutionEngineForModule",integer,c.POINTER(ptr),ptr,c.POINTER(string))
    require(create(c.byref(engine),module,c.byref(error))==0,error.value)
    try:
        address=api("GetFunctionAddress",c.c_uint64,ptr,string)(engine,b"entry")
        require(address,"missing entry")
        fn=c.CFUNCTYPE(c.c_int64,c.c_int64,c.c_int64,c.c_int64)(address)
        return [fn(*row) for row in inputs]
    finally:
        api("DisposeExecutionEngine",None,ptr)(engine)

node = """
const mod = new WebAssembly.Module(require('fs').readFileSync(0));
const fn = new WebAssembly.Instance(mod).exports.entry;
for (const row of process.argv.slice(1)) console.log(fn(...row.split(',').map(BigInt)).toString());
"""
for target in ["llvm","wasm"]:
    def emit(src):
        return subprocess.run([binary,target],input=src.encode(),capture_output=True,timeout=5)
    for src,slot in positive:
        r=emit(src)
        require(r.returncode==0 and not r.stderr,r)
        if target=="llvm":
            values=execute(r.stdout)
        else:
            cmd=["node","-e",node,*[",".join(map(str,row)) for row in inputs]]
            values=list(map(int,subprocess.check_output(cmd,input=r.stdout,timeout=10).splitlines()))
        require(values==[expected(row,slot) for row in inputs],(target,slot,values))
    for invalid,code in invalid_sources():
        r=emit(invalid)
        require(r.returncode==1 and not r.stdout and r.stderr.startswith(("E_SM_"+code+" at byte ").encode()),r)
    print(target,len(positive)*len(inputs),"executions,",len(list(invalid_sources())),"rejected sources")
