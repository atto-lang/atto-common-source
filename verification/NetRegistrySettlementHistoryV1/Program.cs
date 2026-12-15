using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using R = Ores.Net.Runtime.PoolRetirementRegistryV1;

internal static class Program
{
    static readonly string[] Names={"close","finish","settle","retire"};
    static void Need(bool ok){if(!ok)throw new Exception("history invariant");}
    static void Observe(int[]? order,TextWriter output){
        var r=new R(1,8,4,8);
        var p=r.Register(1,8);var h=r.BeginHandler();
        using var work=r.Launch(p,h);
        Need(work.RequestCancel()&&!work.RequestCancel());Need(r.Observe().IoBytes==8);
        work.Run(b=>b[0]=42);
        var obs=new (int Begin,int End,bool Ok)[4];
        int tick=0;
        void Invoke(int i){
            int begin=Interlocked.Increment(ref tick),end;bool ok=false;
            if(i==0)ok=r.Close();
            else if(i==1){r.FinishHandler(h);ok=true;}
            else if(i==2){Need(work.Settle((b,e)=>Need(e is null&&b[0]==42)) is null);ok=true;}
            else ok=r.TryRetire();
            end=Interlocked.Increment(ref tick);obs[i]=(begin,end,ok);
        }
        if(order is not null){foreach(int i in order)Invoke(i);}
        else{
            using var start=new ManualResetEventSlim();
            var tasks=new Task[4];
            for(int i=0;i<4;i++){
                int index=i;
                tasks[i]=Task.Run(()=>{Need(start.Wait(TimeSpan.FromSeconds(5)));Invoke(index);});
            }
            start.Set();Need(Task.WaitAll(tasks,TimeSpan.FromSeconds(5)));
        }
        var s=r.Observe();
        output.Write("{\"ops\":[");
        for(int i=0;i<4;i++){
            if(i!=0)output.Write(",");
            var o=obs[i];
            output.Write($"{{\"op\":\"{Names[i]}\",\"call\":{o.Begin},\"return\":{o.End},\"ok\":{(o.Ok?"true":"false")}}}");
        }
        output.WriteLine($"],\"snapshot\":{{\"closed\":{(s.Closed?"true":"false")},\"handlers\":{s.Handlers},\"work\":{s.Work},\"ioBytes\":{s.IoBytes},\"storageBytes\":{s.Pools[0].StorageBytes},\"retired\":{(s.Retired?"true":"false")}}}}}");
        Need(r.TryRetire());
    }
    static void Permute(int[] order,int at,TextWriter output){
        if(at==order.Length){Observe(order,output);return;}
        for(int i=at;i<order.Length;i++){
            (order[at],order[i])=(order[i],order[at]);
            Permute(order,at+1,output);
            (order[at],order[i])=(order[i],order[at]);
        }
    }
    static void Main(string[] args){
        Need(args.Length==1);using var output=new StreamWriter(args[0]);
        Permute(new[]{0,1,2,3},0,output);
        for(int i=0;i<128;i++)Observe(null,output);
    }
}
