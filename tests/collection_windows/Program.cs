using System;
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using Ores.Net.Compiler;

foreach (var file in args)
{
    var id = Path.GetFileNameWithoutExtension(file);
    var folder = Directory.CreateTempSubdirectory("atto-collection-");
    var context = new AssemblyLoadContext(id, true);
    try
    {
        var module = OresStructuredCfgLowering.LowerModule(File.ReadAllText(file));
        var path = Path.Combine(folder.FullName, "OresGenerated.dll");
        CilEmitter.EmitLibrary(module, path);
        var program = context.LoadFromAssemblyPath(path).GetType("Oreslang.Generated.OresProgram");
        var method = program.GetMethod("Run", BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static);
        Console.WriteLine(id + "\t" + method.Invoke(null, null));
    }
    catch (FormatException error)
    {
        Console.WriteLine(id + "\treject\t" + error.Message.Replace('\n', ' '));
    }
    catch (TargetInvocationException error)
    {
        Console.WriteLine(id + "\terror\t" + error.InnerException.GetType().Name);
    }
    finally
    {
        context.Unload();
        folder.Delete(true);
    }
}
