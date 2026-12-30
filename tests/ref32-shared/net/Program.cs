// Actual pinned .NET actor arena; typed field policy lives in this adapter.
using System.Buffers.Binary;
using Ores.Net.Runtime;
using System.Globalization;

internal static class Program
{
    private sealed record Reference(ActorArenaHandle Handle, uint Type);
    private static readonly ulong[] Actors = [9, 10, 9];
    private static readonly ulong[] Incarnations = [1, 1, 2];

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    private static void Controls()
    {
        var budget = new ActorArenaBudget(8192);
        long processBefore = ActorArenaBudget.Process.ReservedBytes;
        using var arena = new ActorArena(100, 1, 4096, 512, 2, 2, 2, budget);
        ActorArenaHandle persistent;
        ActorScratchHandle scratch;
        ActorArenaReadLoan loan;
        ActorArenaLifetimePin pin;
        byte[] bytes = [42];
        byte[] output = [0];
        using (var turn = arena.EnterTurn(100, 1))
        {
            persistent = arena.AllocatePersistent(turn, 32);
            scratch = arena.AllocateScratch(turn, 32);
            arena.Write(turn, persistent, 0, bytes);
            arena.WriteScratch(turn, scratch, 0, bytes);
            loan = arena.BorrowRead(turn, persistent);
            pin = arena.AcquireLifetimePin(turn);
        }
        using (var turn = arena.EnterTurn(100, 1))
        {
            arena.Read(turn, persistent, 0, output);
            Require(output[0] == 42, "persistent lifetime");
            bool stale = false;
            try { arena.ReadScratch(turn, scratch, 0, output); }
            catch (InvalidOperationException) { stale = true; }
            Require(stale, "scratch retirement");
            var fresh = arena.AllocateScratch(turn, 32);
            arena.ReadScratch(turn, fresh, 0, output);
            Require(output[0] == 0, "fresh scratch zero");
            bool frozen = false;
            try { arena.Write(turn, persistent, 0, new byte[] { 19 }); }
            catch (InvalidOperationException) { frozen = true; }
            Require(frozen, "loan freezes writes");
            arena.Read(turn, persistent, 0, output);
            Require(output[0] == 42, "loan denial preserves bytes");
        }
        Require(!arena.Retire() && !arena.IsReclaimed, "pin and loan delay reclaim");
        loan.Dispose();
        Require(!arena.IsReclaimed, "pin alone delays reclaim");
        pin.Dispose();
        Require(arena.TryReclaim() && arena.IsReclaimed, "last pin permits reclaim");
        Require(budget.ReservedBytes == 0 &&
                ActorArenaBudget.Process.ReservedBytes == processBefore, "refund both budgets");
        Console.Error.WriteLine("NET_ARENA_LIFETIME_CONTROLS_PASS 9");
    }

    private static void Main()
    {
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        using var h0 = new ActorArena(9, 1, 4096, 512, 2);
        using var h1 = new ActorArena(10, 1, 4096, 512, 2);
        using var h2 = new ActorArena(9, 1, 4096, 512, 2);
        using var h3 = new ActorArena(9, 1, 4096, 512, 1);
        ActorArena[] heaps = [h0, h1, h2, h3];
        var refs = new Reference?[128];
        var buffer = new byte[8];
        string? line;
        while ((line = Console.ReadLine()) is not null)
        {
            var p = line.Split(' ');
            var op = p[0];
            var heap = heaps[int.Parse(p[1])];
            if (op == "C")
            {
                Require(heap.Retire(), "quiescent retire");
                Console.WriteLine("1");
                continue;
            }
            int c = int.Parse(p[2]);
            uint type = uint.Parse(p[3]);
            bool field = op == "R" || op == "W";
            int offset = field ? int.Parse(p[4]) : 0;
            int reg = int.Parse(p[field ? 5 : 4]);
            string result = op == "R" ? "0 0" : "0";
            try
            {
                using var turn = heap.EnterTurn(Actors[c], Incarnations[c]);
                if (op == "A")
                {
                    refs[reg] = null;
                    if (type != 0)
                    {
                        refs[reg] = new Reference(heap.AllocatePersistent(turn, 32), type);
                        result = "1";
                    }
                }
                else if (refs[reg] is { } reference && type != 0 && reference.Type == type)
                {
                    if (op == "F")
                    {
                        heap.ReleasePersistent(turn, reference.Handle);
                        result = "1";
                    }
                    else if (field && offset >= 0 && offset <= 24 && offset % 8 == 0)
                    {
                        if (op == "R")
                        {
                            heap.Read(turn, reference.Handle, offset, buffer);
                            result = "1 " + BinaryPrimitives.ReadInt64LittleEndian(buffer);
                        }
                        else
                        {
                            BinaryPrimitives.WriteInt64LittleEndian(buffer, long.Parse(p[6]));
                            heap.Write(turn, reference.Handle, offset, buffer);
                            result = "1";
                        }
                    }
                }
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException or OverflowException)
            {
                if (op == "A") refs[reg] = null;
            }
            Console.WriteLine(result);
        }
        foreach (var heap in heaps) Require(heap.Retire(), "final retire");
        Controls();
    }
}
