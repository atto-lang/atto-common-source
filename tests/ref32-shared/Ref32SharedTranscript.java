// Actual pinned Java FFM host adapter. No guest source/compiler lowering.
import java.io.BufferedReader;
import java.io.InputStreamReader;
public final class Ref32SharedTranscript {
    private static final ActorRef32Arena.Owner[] OWNERS = {
        new ActorRef32Arena.Owner(7,9,1),
        new ActorRef32Arena.Owner(7,10,1),
        new ActorRef32Arena.Owner(7,9,2)
    };
    public static void main(String[] args) throws Exception {
        ActorRef32Arena[] heaps = {
            new ActorRef32Arena(OWNERS[0],2),
            new ActorRef32Arena(OWNERS[1],2),
            new ActorRef32Arena(OWNERS[0],2),
            new ActorRef32Arena(OWNERS[0],1)
        };
        ActorRef32Arena.TrustedRef[] refs = new ActorRef32Arena.TrustedRef[128];
        try (var in = new BufferedReader(new InputStreamReader(System.in))) {
            String line;
            while ((line=in.readLine())!=null) {
                String[] p=line.split(" ");
                int h=Integer.parseInt(p[1]);
                var heap=heaps[h];
                if(p[0].equals("C")) { heap.close();System.out.println("1");continue; }
                var caller=OWNERS[Integer.parseInt(p[2])];
                int type=Integer.parseInt(p[3]);
                int offset=(p[0].equals("R")||p[0].equals("W"))?Integer.parseInt(p[4]):0;
                int reg=Integer.parseInt(p[(p[0].equals("R")||p[0].equals("W"))?5:4]);
                try {
                    switch(p[0]) {
                        case "A" -> {
                            refs[reg]=heap.allocate(caller,type);
                            System.out.println(refs[reg]==null?"0":Integer.toUnsignedString(refs[reg].guest_token()));
                        }
                        case "R" -> System.out.println("1 "+heap.read_i64(refs[reg],caller,type,offset));
                        case "W" -> {heap.write_i64(refs[reg],caller,type,offset,Long.parseLong(p[6]));System.out.println("1");}
                        case "F" -> {heap.release(refs[reg],caller,type);System.out.println("1");}
                        default -> throw new AssertionError("unknown operation");
                    }
                } catch(IllegalArgumentException|IllegalStateException|IndexOutOfBoundsException denied) {
                    if(p[0].equals("A"))refs[reg]=null;
                    System.out.println(p[0].equals("R")?"0 0":"0");
                }
            }
        } finally {
            for(var heap:heaps)heap.close();
        }
    }
}
