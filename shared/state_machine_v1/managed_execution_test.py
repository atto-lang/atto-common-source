"""Compile and execute one managed machine backend. Never substitute a reference emitter."""
import argparse
from pathlib import Path
import os
import subprocess
from tempfile import TemporaryDirectory
from consume_test import positive, inputs, invalid_sources, expected, require

PACKAGE = "dev.oreslang.launcher"
SUBDIR = Path(*PACKAGE.split("."))
ROWS = inputs + [(0,0,0),(2**53+1,0,-2**63),(-2**63,1,2**63-1),(11,1,0)]
HOST = r"""
package dev.oreslang.launcher;
import java.io.*;
import java.nio.file.*;
import java.util.*;
public class MachineSuite {
    static void require(boolean ok) { if (!ok) throw new AssertionError(); }
    static void negative(String source, String code) throws Exception {
        require(MachineSource.accepts(source));
        try {
            MachineSource.compile(source);
            throw new AssertionError("accepted " + code);
        } catch (IOException e) {
            require(e.getMessage().matches(code + " at byte [0-9]+"));
            int offset = Integer.parseInt(e.getMessage().substring(e.getMessage().lastIndexOf(' ')+1));
            require(offset >= 0 && offset <= source.length());
        }
    }
    public static void main(String[] args) throws Exception {
        require(!MachineSource.accepts("// define state_machine Fake as\nfnc main()"));
        require(!MachineSource.accepts("define class X as\nString x = \"define state_machine\";"));
        require(!MachineSource.accepts("define enum Fake as A; end\nfnc main()"));
        Path root=Path.of(args[0]);
        String sample=Files.readString(root.resolve("0.atto"));
        negative(sample + "\0", "E_SM_ENCODING");
        negative(sample + " ".repeat(65537), "E_SM_LIMIT");
        require(MachineSource.run("// lead\n"+sample,true,List.of())==0);
        for (var row:List.of(List.of("1"),List.of("2","3","+1"),List.of("2","3","9223372036854775808"))) {
            try {
                MachineSource.run(sample,false,row);
                throw new AssertionError("accepted bad arguments");
            } catch (IllegalArgumentException expected) { }
        }
        for (String line:Files.readAllLines(root.resolve("errors"))) {
            String[] pair=line.split(" ");
            negative(Files.readString(root.resolve(pair[0])),pair[1]);
        }
        int index=0;
        for (String line:Files.readAllLines(root.resolve("rows"))) {
            String source=Files.readString(root.resolve(index+".atto"));
            require(MachineSource.accepts(source));
            var program=MachineSource.compile(source);
            /*prepare*/
            for (String vector:line.split(" ")) {
                long[] values=Arrays.stream(vector.split(",")).mapToLong(Long::parseLong).toArray();
                System.out.println(/*execute*/);
            }
            index++;
        }
    }
}
"""
AOT = """package dev.oreslang.launcher;
public class GuestMain {
    static long run(int index, long[] p) {
        return switch (index) {
            /*cases*/
            default -> throw new IllegalArgumentException();
        };
    }
    public static void main(String[] args) throws Exception {
        int index=0;
        for (String line:java.nio.file.Files.readAllLines(java.nio.file.Path.of(args[0]))) {
            for (String vector:line.split(" ")) {
                long[] p=java.util.Arrays.stream(vector.split(",")).mapToLong(Long::parseLong).toArray();
                System.out.println(run(index,p));
            }
            index++;
        }
    }
}
"""


def fixtures(root):
    programs = [(s, ROWS, [expected(v,slot) for v in ROWS]) for s,slot in positive]
    for size in (1,2,4):
        params = ",".join(f"a{i}:int" for i in range(size))
        source = f"""define state_machine Move as
          initial state Ready {{ int value; }}
          terminal state Done {{ int value; }}
          transition finish: Ready -> Done;
        end
        fnc main({params}):int {{
          const r = Move.Ready(a{size-1});
          const d = Move.finish(take! r);
          return d.value;
        }}"""
        rows = [(0,)*(size-1)+(v,) for v in (-2**63,2**63-1)]
        programs.append((source,rows,[r[-1] for r in rows]))
    answers, calls, lines = [], [], []
    for index,(source,rows,want) in enumerate(programs):
        (root/f"{index}.atto").write_text(source)
        args = ",".join(f"p[{i}]" for i in range(len(rows[0])))
        calls.append(f"case {index} -> MachineGuest{index}.entry({args});")
        lines.append(" ".join(",".join(map(str,row)) for row in rows))
        answers.extend(map(str,want))
    (root/"rows").write_text("\n".join(lines)+"\n")
    errors = []
    for index,(source,code) in enumerate(invalid_sources()):
        (root/f"reject{index}.atto").write_text(source)
        errors.append(f"reject{index}.atto E_SM_{code}")
    (root/"errors").write_text("\n".join(errors)+"\n")
    return answers,calls,len(errors)


def run(opts, root):
    graal = opts.backend == "graal"
    repo = opts.repo.resolve(strict=True)
    src = repo/"src/main/java"/SUBDIR
    classes,guests = root/"compiler",root/"guests"
    (guests/SUBDIR).mkdir(parents=True)
    answers,calls,errors = fixtures(root)
    cp = str(classes)
    if graal:
        cp += os.pathsep + os.environ["TRUFFLE_CP"]
        prepare = "var target=MachineTarget.compile(program);"
        execute = "(long)target.call(values)"
    else:
        prepare = 'Files.write(root.resolve("guests/dev/oreslang/launcher/MachineGuest"+index+".class"),MachineTarget.emit(program,index));'
        execute = "MachineTarget.execute(program,values)"
    (root/"MachineSuite.java").write_text(HOST.replace("/*prepare*/",prepare).replace("/*execute*/",execute))
    def call(*command, **kw):
        return subprocess.run(command,cwd=root,check=True,timeout=900,**kw)
    def verify(kind,*command):
        result=call(*command,stdout=subprocess.PIPE,text=True)
        require(result.stdout.splitlines()==answers,(kind,result.stdout[:200]))
        print(opts.backend,kind,len(answers),"matching guest values",flush=True)
    call("javac","--release","22","-proc:none","-d",classes,"-cp",cp,
         *(src/f"{name}.java" for name in ["MachineV1","MachineSource","MachineTarget"]),"MachineSuite.java")
    library = opts.library.resolve(strict=True)
    jvm=["java","-XX:-UsePerfData","-Xverify:all","--enable-native-access=ALL-UNNAMED",f"-Djava.library.path={library}"]
    verify("Truffle" if graal else "bytecode",*jvm,"-cp",cp,PACKAGE+".MachineSuite",root)
    print(opts.backend,errors,"semantic rejections plus encoding, bounds and argument checks",flush=True)
    if not graal:
        (root/"GuestMain.java").write_text(AOT.replace("/*cases*/","\n".join(calls)))
        call("javac","--release","22","-d",guests,"-cp",guests,"GuestMain.java")
        call("jar","--create","--file","guest.jar","--main-class",PACKAGE+".GuestMain","-C",guests,".")
        verify("standalone JAR","java","-XX:-UsePerfData","-Xverify:all","-jar","guest.jar",root/"rows")
    if opts.native:
        main = PACKAGE + (".MachineSuite" if graal else ".GuestMain")
        call("native-image","--no-fallback","-Ob","--parallelism=3","-J-Xmx3200m",
             "-cp",cp if graal else guests,"-o","image",main)
        if graal:
            verify("Truffle host Native Image",root/"image",f"-Djava.library.path={library}",root)
        else:
            verify("guest Native Image",root/"image",root/"rows")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backend",choices=("java","graal"))
    parser.add_argument("repo",type=Path)
    parser.add_argument("library",type=Path,help="trusted directory with the common JNI library")
    parser.add_argument("--native",action="store_true")
    with TemporaryDirectory() as tmp:
        run(parser.parse_args(),Path(tmp))
