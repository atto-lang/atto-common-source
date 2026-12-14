package dev.oreslang.runtime;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

// HOST_ONLY: actual registry calls with invocation/response stamps.
// No claim of complete scheduler or Java memory-model verification.
public final class JavaRegistryAdmissionHistoryV1 {
    private static final String[] NAMES={"register","launch0","launch1","close"};
    private static void check(boolean ok){if(!ok)throw new AssertionError("history invariant");}
    private static final class Obs {
        int call,ret;
        boolean ok;
    }
    private static void observe(int[] order,ExecutorService workers)throws Exception {
        var registry=new PoolRetirementRegistryV1(2,16,4,8);
        var pool=registry.register(1,8);
        var handler=registry.begin_handler();
        var observations=new Obs[]{new Obs(),new Obs(),new Obs(),new Obs()};
        var work=new ActorPooledIoV1[2];
        var tick=new AtomicInteger();
        java.util.function.IntConsumer invoke=i->{
            var o=observations[i];
            o.call=tick.getAndIncrement();
            try{
                if(i==0){registry.register(1,8);o.ok=true;}
                else if(i==3)o.ok=registry.close();
                else {work[i-1]=registry.launch(pool,handler);o.ok=true;}
            }catch(IllegalStateException denied){o.ok=false;}
            o.ret=tick.getAndIncrement();
        };
        if(order!=null){for(int i:order)invoke.accept(i);}
        else{
            var gate=new CountDownLatch(1);
            List<Future<?>> futures=new ArrayList<>();
            for(int i=0;i<4;i++){final int index=i;futures.add(workers.submit(()->{
                check(gate.await(5,TimeUnit.SECONDS));invoke.accept(index);return null;
            }));}
            gate.countDown();for(var f:futures)f.get(5,TimeUnit.SECONDS);
        }
        var s=registry.snapshot();
        var out=new StringBuilder("{\"ops\":[");
        for(int i=0;i<4;i++){
            var o=observations[i];if(i!=0)out.append(',');
            out.append("{\"op\":\"").append(NAMES[i]).append("\",\"call\":").append(o.call)
                .append(",\"return\":").append(o.ret).append(",\"ok\":").append(o.ok).append('}');
        }
        out.append("],\"snapshot\":{\"closed\":").append(s.closed()).append(",\"registered\":").append(s.pools().size())
            .append(",\"active\":").append(s.pools().get(0).leased()).append(",\"bytes\":").append(s.io_bytes()).append("}}");
        System.out.println(out);
        for(var w:work)if(w!=null){w.run(b->{});check(w.settle((b,e)->check(e==null))==null);}
        registry.finish_handler(handler);check(registry.try_retire());
    }
    private static void permutations(int[] p,int at,ExecutorService workers)throws Exception{
        if(at==p.length){observe(p,workers);return;}
        for(int i=at;i<p.length;i++){int tmp=p[at];p[at]=p[i];p[i]=tmp;permutations(p,at+1,workers);tmp=p[at];p[at]=p[i];p[i]=tmp;}
    }
    public static void main(String[] args)throws Exception {
        try(var workers=Executors.newFixedThreadPool(4)){
            permutations(new int[]{0,1,2,3},0,workers);
            for(int round=0;round<128;round++)observe(null,workers);
        }
    }
}
