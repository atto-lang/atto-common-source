//! MODEL_ONLY: atomic abstract events, immutable candidates, nonwrapping
//! bounded epochs; not a compiler/cache, concurrency memory model or FS proof.
//! Equal source contents do not imply equal source incarnation.
//! Workers capture both source epoch and publication generation. A cache hit
//! requires current epoch. Reuse after separate revalidation is out of scope.

#[derive(Clone, Copy)]
enum Mode {
    Correct, NoSourceFence, ContentOnly, NoGenerationFence,
    NoReadFence, ReadContentOnly,
}
#[derive(Clone, Copy)]
struct Candidate { epoch: u8, generation: u8 }
#[derive(Clone, Copy, Default)]
struct State {
    epoch: u8,
    generation: u8,
    published: Option<Candidate>,
    workers: [Option<Candidate>; 2],
}
#[derive(Default, Debug)]
struct Counts {
    histories: u32, transitions: u32, violations: u32,
    accepted: u32, stale_source: u32, stale_generation: u32,
    hits: u32, misses: u32,
}
fn walk(mode: Mode, mask: u8, s: State, bad: bool, counts: &mut Counts) {
    if mask == u8::MAX {
        counts.histories += 1;
        counts.violations += u32::from(bad);
        return;
    }
    // Two ordered worker begin/commit pairs, ordered edits, ordered reads.
    for event in 0..8u8 {
        let bit = 1u8 << event;
        if mask & bit != 0 || (event % 2 == 1 && mask & (bit >> 1) == 0) {
            continue;
        }
        let mut t = s;
        let mut violation = bad;
        counts.transitions += 1;
        match event {
            0 | 2 => t.workers[usize::from(event / 2)] =
                Some(Candidate { epoch: s.epoch, generation: s.generation }),
            4 | 5 => t.epoch = s.epoch.checked_add(1).unwrap(),
            1 | 3 => {
                let c = s.workers[usize::from(event / 2)].unwrap();
                let fresh = c.epoch == s.epoch;
                let cas = c.generation == s.generation;
                let source_ok = match mode {
                    Mode::NoSourceFence => true,
                    Mode::ContentOnly => c.epoch % 2 == s.epoch % 2,
                    _ => fresh,
                };
                let generation_ok = matches!(mode, Mode::NoGenerationFence) || cas;
                if source_ok && generation_ok {
                    t.generation = s.generation.checked_add(1).unwrap();
                    t.published = Some(c);
                    counts.accepted += 1;
                    counts.stale_source += u32::from(!fresh);
                    counts.stale_generation += u32::from(!cas);
                    violation |= !fresh || !cas;
                }
            }
            6 | 7 => {
                let hit = s.published.filter(|c| match mode {
                    Mode::NoReadFence => true,
                    Mode::ReadContentOnly => c.epoch % 2 == s.epoch % 2,
                    _ => c.epoch == s.epoch,
                });
                if let Some(c) = hit {
                    counts.hits += 1;
                    violation |= c.epoch != s.epoch;
                } else {
                    counts.misses += 1;
                }
            }
            _ => unreachable!(),
        }
        walk(mode, mask | bit, t, violation, counts);
    }
}
fn run(mode: Mode) -> Counts {
    let mut c = Counts::default();
    walk(mode, 0, State::default(), false, &mut c);
    assert_eq!((c.histories, c.transitions), (2520, 7364));
    c
}
#[test]
fn exact_schedule_census_and_mutation_controls() {
    let c = run(Mode::Correct);
    assert_eq!((c.violations, c.accepted, c.stale_source, c.stale_generation,
        c.hits, c.misses), (0, 1006, 0, 0, 504, 1337));
    for (mode, expected) in [
        (Mode::NoSourceFence, 1288),
        (Mode::ContentOnly, 504),
        (Mode::NoGenerationFence, 336),
        (Mode::NoReadFence, 624),
        (Mode::ReadContentOnly, 214),
    ] {
        assert_eq!(run(mode).violations, expected);
    }
    println!("EPOCH_FENCE_PASS schedules=2520 transitions=7364 mutants=5");
}
