"""Run one external compiler command. No substitutions when a tool is missing."""
from pathlib import Path
import subprocess
import sys
import tempfile
import re
from consume_test import positive, invalid_sources, inputs, expected, require

rows = inputs + [(0,0,0), (2**53+1,0,-2**63), (-2**63,1,2**63-1), (11,1,0)]
target, *command = sys.argv[1:]
require(target in ("java","net","c","rust","js") and command, "target and compiler command required")
def compile_case(source):
    return subprocess.run(command, input=source.encode(), capture_output=True, timeout=15)

def run(cmd,root):
    return subprocess.run(cmd,cwd=root,check=True,stdout=subprocess.PIPE,timeout=90).stdout

with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)
    parts=[]
    calls=[]
    answers=[]
    for i,(source,slot) in enumerate(positive):
        result=compile_case(source)
        require(result.returncode==0 and result.stdout and not result.stderr,(i,result))
        code=result.stdout.decode()
        # Namespace each translation unit for one host compiler invocation.
        name=f"Case{i}"
        if target in ("java","net"):
            require(code.count("class Machine ")==1,code)
            parts.append(code.replace("class Machine ",f"class {name} "))
            entry=name+".entry"
        elif target=="js":
            (root/f"{name}.mjs").write_text(code)
            parts.append(f'import {{ entry as {name} }} from "./{name}.mjs";')
            entry=name
        else:
            require(code.count(" entry(")==1,code)
            parts.append(code.replace(" entry(",f" {name}("))
            entry=name
        for row in rows:
            def literal(x):
                if target=="js": return f"{x}n"
                if target=="rust": return str(x)
                if x==-2**63: return "(-9223372036854775807L-1L)"
                return f"{x}L"
            call=entry+"("+",".join(map(literal,row))+")"
            calls.append({"c":'printf("%" PRId64 "\\n",'+call+');',
                          "java":f"System.out.println({call});",
                          "net":f"System.Console.WriteLine({call});",
                          "rust":'println!("{}",'+call+');',
                          "js":f"console.log({call}.toString());"}[target])
            answers.append(expected(row,slot))
    invalid=list(invalid_sources())
    for i,(source,code) in enumerate(invalid):
        result=compile_case(source)
        diag=re.fullmatch(r"E_SM_"+re.escape(code)+r" at byte ([0-9]+)\n?",result.stderr.decode())
        require(result.returncode==1 and not result.stdout and diag and
                int(diag[1])<=len(source.encode()),(i,code,result))
    start={"c":"#include <inttypes.h>\n#include <stdio.h>\nint main(void){",
           "java":"class Run { public static void main(String[] args){",
           "net":"class Run { public static void Main(){",
           "rust":"fn main(){","js":""}[target]
    end={"java":"}}","net":"}}","js":""}.get(target,"}")
    file={"c":"run.c","java":"Run.java","net":"Run.cs","rust":"run.rs","js":"run.mjs"}[target]
    (root/file).write_text("\n".join([*parts,start,*calls,end]))
    if target=="c":
        run(["cc","-std=c11","-Wall","-Wextra","-Werror","-O2","-fsanitize=undefined",
             "-fno-sanitize-recover=all",file,"-o","run"],root)
        cmd=["./run"]
    elif target=="java":
        run(["java","-m","jdk.compiler/com.sun.tools.javac.Main",file],root)
        cmd=["java","-Xverify:all","-cp",".","Run"]
    elif target=="net":
        run(["mcs","-out:run.exe",file],root)
        cmd=["mono","run.exe"]
    elif target=="rust":
        run(["rustc","--edition=2021","-O",file,"-o","run"],root)
        cmd=["./run"]
    else:
        cmd=["node",file]
    values=run(cmd,root).decode().splitlines()
    require(len(values)==len(answers),(target,len(values),len(answers)))
    for i,(got,want) in enumerate(zip(values,answers)):
        require(got==str(want),(target,i//len(rows),rows[i%len(rows)],got,want))
    print(target,len(values),"executions,",len(invalid),"rejected sources")
