import java.util.*;

/** MODEL_ONLY: stable identity graph; no authentication or compiler authority. */
public final class ProofLayoutTransitionV1 {
    record Node(int id, int summary, List<Integer> deps) {
        Node { deps = List.copyOf(deps); }
    }
    static final class Snapshot {
        final int context;
        private final NavigableMap<Integer, Node> nodes = new TreeMap<>();
        private final Map<Integer, List<Integer>> reverse = new TreeMap<>();
        Snapshot(int context, List<Node> input) {
            if (context <= 0 || input.size() > 1_000_000) throw new IllegalArgumentException("snapshot");
            this.context = context;
            long edges = 0;
            for (Node n : input) {
                if (n.id() <= 0 || n.summary() <= 0 || nodes.putIfAbsent(n.id(), n) != null)
                    throw new IllegalArgumentException("identity");
                edges += n.deps().size();
                if (edges > 16_000_000) throw new IllegalArgumentException("edges");
                int prior = 0;
                for (int dep : n.deps()) {
                    if (dep <= prior) throw new IllegalArgumentException("order");
                    prior = dep;
                }
            }
            for (Node n : nodes.values()) for (int dep : n.deps()) {
                if (!nodes.containsKey(dep)) throw new IllegalArgumentException("unknown dependency");
                reverse.computeIfAbsent(dep, ignored -> new ArrayList<>()).add(n.id());
            }
        }
    }
    record Result(List<Integer> retired, List<Integer> recheck) {
        Result { retired = List.copyOf(retired); recheck = List.copyOf(recheck); }
    }
    static final class BudgetExceeded extends RuntimeException {
        private static final long serialVersionUID = 1L;
    }
    static void visit(int id, TreeSet<Integer> seen, ArrayList<Integer> work, int budget) {
        if (seen.contains(id)) return;
        if (work.size() == budget) throw new BudgetExceeded();
        seen.add(id); work.add(id);
    }
    static Result invalidate(Snapshot old, Snapshot next, int budget) {
        long union = old.nodes.size();
        for (int id : next.nodes.keySet()) if (!old.nodes.containsKey(id)) union++;
        if (budget < 0 || budget > union) throw new IllegalArgumentException("budget");
        var seen = new TreeSet<Integer>(); var work = new ArrayList<Integer>();
        for (var entry : old.nodes.entrySet())
            if (old.context != next.context || !entry.getValue().equals(next.nodes.get(entry.getKey())))
                visit(entry.getKey(), seen, work, budget);
        for (int id : next.nodes.keySet()) if (!old.nodes.containsKey(id)) visit(id, seen, work, budget);
        for (int i = 0; i < work.size(); i++)
            for (int parent : old.reverse.getOrDefault(work.get(i), List.of())) visit(parent, seen, work, budget);
        var retired = new ArrayList<Integer>(); var recheck = new ArrayList<Integer>();
        for (int id : seen) (next.nodes.containsKey(id) ? recheck : retired).add(id);
        return new Result(retired, recheck);
    }
    record Graph(int present, int[] rows) {}
    static List<Graph> graphs() {
        var out = new ArrayList<Graph>();
        for (int p = 0; p < 8; p++) {
            var edges = new ArrayList<int[]>();
            for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++)
                if (i != j && (p & (1 << i)) != 0 && (p & (1 << j)) != 0) edges.add(new int[]{i,j});
            for (int mask = 0; mask < (1 << edges.size()); mask++) {
                int[] rows = new int[3];
                for (int k = 0; k < edges.size(); k++) if ((mask & (1 << k)) != 0)
                    rows[edges.get(k)[0]] |= 1 << edges.get(k)[1];
                out.add(new Graph(p, rows));
            }
        }
        return out;
    }
    static List<Integer> ids(int mask) {
        var out = new ArrayList<Integer>(); for (int i = 0; i < 3; i++) if ((mask & (1 << i)) != 0) out.add(i+1);
        return out;
    }
    static Snapshot snapshot(Graph g, int changes, int context) {
        var nodes = new ArrayList<Node>();
        for (int i = 0; i < 3; i++) if ((g.present() & (1 << i)) != 0)
            nodes.add(new Node(i+1, (changes & (1 << i)) == 0 ? 7 : 8, ids(g.rows()[i])));
        return new Snapshot(context, nodes);
    }
    static int oracle(Graph a, Graph b, int changes, boolean context) {
        int seed = context ? a.present() | b.present() : (a.present() ^ b.present()) | (changes & a.present() & b.present());
        for (int i = 0; i < 3; i++) if ((a.present() & b.present() & (1 << i)) != 0 && a.rows()[i] != b.rows()[i]) seed |= 1 << i;
        // Independent union-forward fixed point.
        for (int pass = 0; pass < 3; pass++) for (int i = 0; i < 3; i++)
            if (((a.rows()[i] | b.rows()[i]) & seed) != 0) seed |= 1 << i;
        return seed;
    }
    static void require(boolean ok) { if (!ok) throw new AssertionError(); }
    public static void main(String[] args) {
        int cases = 0, accepted = 0, denied = 0;
        var graphs = graphs();
        for (Graph a : graphs) for (Graph b : graphs) {
            var old = snapshot(a, 0, 1);
            for (int change = 0; change < 8; change++) for (int ctx = 0; ctx < 2; ctx++) {
                var next = snapshot(b, change, 1+ctx);
                int invalid = oracle(a,b,change,ctx != 0);
                var expected = new Result(ids(a.present() & ~b.present()), ids(b.present() & invalid));
                for (int budget = 0; budget <= Integer.bitCount(a.present() | b.present()); budget++) {
                    try {
                        var actual = invalidate(old,next,budget);
                        require(Integer.bitCount(invalid) <= budget && actual.equals(expected)); accepted++;
                    } catch (BudgetExceeded e) {
                        require(Integer.bitCount(invalid) > budget); denied++;
                    }
                    cases++;
                }
            }
        }
        var old = new Snapshot(1,List.of(new Node(2,7,List.of(3)),new Node(3,7,List.of())));
        var next = new Snapshot(1,List.of(new Node(1,7,List.of()),new Node(3,7,List.of()),new Node(2,7,List.of(3))));
        require(invalidate(old,next,1).equals(new Result(List.of(),List.of(1))));
        var removed = new Snapshot(1,List.of(new Node(2,7,List.of())));
        require(invalidate(old,removed,2).equals(new Result(List.of(3),List.of(2))));
        try { new Snapshot(1,List.of(new Node(1,7,List.of(2)))); throw new AssertionError(); } catch (IllegalArgumentException expected) {}
        try { new Snapshot(1,List.of(new Node(1,7,List.of()),new Node(1,7,List.of()))); throw new AssertionError(); } catch (IllegalArgumentException expected) {}
        var self = new Snapshot(1,List.of(new Node(1,7,List.of(1))));
        require(invalidate(self,self,0).equals(new Result(List.of(),List.of())));
        require(cases==407248 && accepted==108388 && denied==298860);
        System.out.printf("JAVA_LAYOUT_PASS cases=%d accepted=%d denied=%d%n",cases,accepted,denied);
    }
}
