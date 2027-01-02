//! Exhaustive exploration of slot x child x in-flight messages.
//!
//! Bounds: two restarts (three incarnations), three promotions among three
//! versions, two stop requests, one duplicated notice, and one or two open receives. Within
//! them every interleaving is tried.

use crate::table::Table;
use std::collections::{HashMap, VecDeque};

const RESTARTS: u8 = 2;
const PROMOTIONS: u8 = 3;
const IMAGES: u8 = 3;
const STOPS: u8 = 2;
/// Receives a child may have open at once: one for a serial actor, more for others.
const LIMITS: [u8; 2] = [1, 2];

/// Which stale notices the supervisor drops. `On` drops notices from an older
/// incarnation and ones already consumed. The partial fences exist so tests can
/// show that each half is needed.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Fence {
    On,
    #[cfg_attr(not(test), allow(dead_code))]
    IncarnationOnly,
    #[cfg_attr(not(test), allow(dead_code))]
    SequenceOnly,
}

pub struct Report {
    pub states: usize,
    pub transitions: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Notice {
    generation: u8,
    sequence: u8,
    kind: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct World {
    slot: String,
    generation: u8,
    consumed: u8,
    budget: u8,
    route: u8,
    installed: u8,
    refused: Option<u8>,
    sent: u8,
    stops: u8,
    child: Option<String>,
    child_image: u8,
    limit: u8,
    open: u8,
    notices_sent: u8,
    terminal_sent: bool,
    to_child: VecDeque<(String, u8)>,
    to_slot: VecDeque<Notice>,
    promotions: u8,
    duplicated: bool,
}

impl World {
    fn new(t: &Table, limit: u8) -> Result<Self, String> {
        Ok(World {
            slot: t.slot.enter("-")?,
            generation: 0,
            consumed: 0,
            budget: RESTARTS,
            route: 0,
            installed: 0,
            refused: None,
            sent: 0,
            stops: 0,
            child: None,
            child_image: 0,
            limit,
            open: 0,
            notices_sent: 0,
            terminal_sent: false,
            to_child: VecDeque::new(),
            to_slot: VecDeque::new(),
            promotions: 0,
            duplicated: false,
        })
    }

    fn guard(&self, name: &str) -> bool {
        let stale = self.route != self.installed && self.refused != Some(self.route);
        match name {
            "budget" => self.budget > 0,
            "exhausted" => self.budget == 0,
            "route_stale" => stale,
            "route_ok" => !stale,
            _ => false,
        }
    }

    fn child_done(&self) -> bool {
        self.child.as_deref().is_none_or(|c| c == "done")
    }

    fn finished(&self) -> bool {
        matches!(self.slot.as_str(), "stopped" | "escalated")
    }

    fn slot_event(&mut self, t: &Table, event: &str) -> Result<(), String> {
        let step = t.slot.step(&self.slot, event, &|g| self.guard(g))?;
        let emit = step.emit.to_owned();
        self.slot = step.target;
        match emit.as_str() {
            "-" | "escalate" => {}
            "charge" => {
                self.budget = self.budget.checked_sub(1).ok_or("restart budget went negative")?;
            }
            "send_stop" => self.to_child.push_back(("stop".into(), 0)),
            "send_upgrade" => {
                self.sent = self.route;
                self.to_child.push_back(("upgrade".into(), self.route));
            }
            "start_child" => {
                if !self.child_done() {
                    return Err("started a child while its previous incarnation was still running".into());
                }
                if self.stops > 0 {
                    return Err("started a child after the supervisor was told to stop".into());
                }
                self.generation += 1;
                self.consumed = 0;
                self.installed = self.route;
                self.refused = None;
                self.to_child.clear();
                self.child = Some(t.child.enter("-")?);
                self.child_image = self.route;
                self.open = 0;
                self.notices_sent = 0;
                self.terminal_sent = false;
            }
            other => return Err(format!("unknown slot emission {other}")),
        }
        Ok(())
    }

    fn child_event(&mut self, t: &Table, event: &str, image: u8) -> Result<(), String> {
        let from = self.child.clone().ok_or("event for a child that was never started")?;
        let step = t.child.step(&from, event, &|g| match g {
            "admit" => self.open < self.limit,
            "full" => self.open >= self.limit,
            "last" => self.open == 1,
            "more" => self.open > 1,
            _ => false,
        })?;
        let emit = step.emit.to_owned();
        let to = step.target;
        match event {
            "mail" if to != from => {
                self.open += 1;
                if self.open > self.limit {
                    return Err("more receives are open than the actor may have".into());
                }
            }
            "turn_end" => self.open = self.open.checked_sub(1).ok_or("a receive ended that was never open")?,
            "upgrade" if to != from => self.sent = image,
            _ => {}
        }
        if to.ends_with(".switching") && self.open > 0 {
            return Err("switched code while a turn was still open".into());
        }
        // A result that arrives after stop or panic is discarded, not installed.
        if event == "switch_ok" && from.ends_with(".switching") {
            self.child_image = self.sent;
        }
        if from == "done" && to != "done" {
            return Err("a finished child ran again".into());
        }
        self.child = Some(to);
        match emit.as_str() {
            "-" | "defer" | "refuse" | "cancel_owned" => {}
            kind => {
                if self.terminal_sent {
                    return Err(format!("child sent `{kind}` after its final notice"));
                }
                self.terminal_sent = matches!(kind, "stopped" | "failed");
                if self.terminal_sent && !self.child_done() {
                    return Err(format!("child reported `{kind}` before it had finished"));
                }
                self.notices_sent += 1;
                self.to_slot.push_back(Notice {
                    generation: self.generation,
                    sequence: self.notices_sent,
                    kind: kind.into(),
                });
            }
        }
        if self.child_done() && !self.terminal_sent {
            return Err("child finished without telling its supervisor".into());
        }
        Ok(())
    }

    fn deliver(&mut self, t: &Table, fence: Fence, keep: bool) -> Result<(), String> {
        let Some(n) = self.to_slot.front().cloned() else { return Ok(()) };
        if keep {
            self.duplicated = true;
        } else {
            self.to_slot.pop_front();
        }
        let old = fence != Fence::SequenceOnly && n.generation != self.generation;
        let repeated = fence != Fence::IncarnationOnly && n.sequence <= self.consumed;
        if old || repeated {
            return Ok(());
        }
        self.consumed = n.sequence;
        match n.kind.as_str() {
            "upgrade_ok" => self.installed = self.sent,
            "upgrade_refused" => self.refused = Some(self.sent),
            _ => {}
        }
        self.slot_event(t, &n.kind)
    }

    /// Every step the environment could take next.
    fn successors(&self, t: &Table, fence: Fence) -> Result<Vec<(String, World)>, String> {
        let mut out = Vec::new();
        let mut attempt = |label: &str, f: &dyn Fn(&mut World) -> Result<(), String>| -> Result<(), String> {
            let mut next = self.clone();
            f(&mut next).map_err(|e| format!("{e}\n  on `{label}`"))?;
            if next.to_slot.len() > 6 || next.to_child.len() > 4 {
                return Err(format!("unbounded message queue on `{label}`"));
            }
            out.push((label.to_owned(), next));
            Ok(())
        };
        if self.slot == "empty" {
            attempt("supervisor spawns", &|w| w.slot_event(t, "spawn"))?;
        }
        if self.slot == "restarting" {
            attempt("backoff elapses", &|w| w.slot_event(t, "backoff_elapsed"))?;
        }
        if self.stops < STOPS {
            attempt("supervisor told to stop", &|w| {
                w.slot_event(t, "stop")?;
                w.stops += 1;
                Ok(())
            })?;
        }
        if self.promotions < PROMOTIONS {
            for image in 0..IMAGES {
                attempt(&format!("promote {image}"), &|w| {
                    w.promotions += 1;
                    w.route = image;
                    // A refusal belongs to one attempt; promoting is a new one.
                    w.refused = None;
                    w.slot_event(t, "promote")
                })?;
            }
        }
        if !self.to_slot.is_empty() {
            attempt("notice delivered", &|w| w.deliver(t, fence, false))?;
            if !self.duplicated {
                attempt("notice delivered twice", &|w| w.deliver(t, fence, true))?;
            }
        }
        let Some(child) = self.child.clone() else { return Ok(out) };
        if !self.to_child.is_empty() {
            attempt("command reaches child", &|w| {
                let (event, image) = w.to_child.pop_front().ok_or("no command")?;
                w.child_event(t, &event, image)
            })?;
        }
        attempt("mail", &|w| w.child_event(t, "mail", 0))?;
        if child != "done" {
            attempt("child ends itself", &|w| w.child_event(t, "stop", 0))?;
            attempt("panic", &|w| w.child_event(t, "panic", 0))?;
        }
        for event in [
            "init_ok",
            "init_fail",
            "turn_end",
            "suspend",
            "resume",
            "drain_cancel",
            "drain_timeout",
            "upgrade_withdrawn",
            "switch_ok",
            "switch_fail",
            "owned_settled",
        ] {
            if t.child.handles(&child, event) {
                attempt(event, &|w| w.child_event(t, event, 0))?;
            }
        }
        Ok(out)
    }

    /// Holds in every reachable state.
    fn check(&self) -> Result<(), String> {
        if self.finished() && !self.child_done() {
            return Err(format!("supervisor is `{}` while its child still runs", self.slot));
        }
        let quiet = self.to_slot.is_empty() && self.to_child.is_empty();
        if quiet && self.slot == "present.running.steady" && !self.child_done() {
            if self.child_image != self.installed {
                return Err("supervisor has the wrong idea of which version is running".into());
            }
            if self.guard("route_stale") {
                return Err("a promoted version was forgotten".into());
            }
        }
        Ok(())
    }
}

pub fn explore(t: &Table, fence: Fence) -> Result<Report, String> {
    let mut worlds = LIMITS.iter().map(|&limit| World::new(t, limit)).collect::<Result<Vec<_>, _>>()?;
    let mut index: HashMap<World, usize> = worlds.iter().cloned().zip(0..).collect();
    let mut from: Vec<Option<(usize, String)>> = vec![None; worlds.len()];
    let mut back: Vec<Vec<usize>> = vec![Vec::new(); worlds.len()];
    let mut transitions = 0;
    let trace = |from: &[Option<(usize, String)>], mut at: usize| {
        let mut steps = Vec::new();
        while let Some((previous, label)) = &from[at] {
            steps.push(label.clone());
            at = *previous;
        }
        steps.reverse();
        steps.join(" > ")
    };
    let mut at = 0;
    while at < worlds.len() {
        let world = worlds[at].clone();
        let next = world
            .check()
            .and_then(|()| world.successors(t, fence))
            .map_err(|e| format!("{e}\n  after: {}", trace(&from, at)))?;
        for (label, w) in next {
            transitions += 1;
            let to = *index.entry(w.clone()).or_insert_with(|| {
                worlds.push(w);
                from.push(Some((at, label)));
                back.push(Vec::new());
                worlds.len() - 1
            });
            back[to].push(at);
        }
        at += 1;
    }
    // From everywhere, a finished supervisor with a finished child is reachable.
    let mut good = vec![false; worlds.len()];
    let mut queue: VecDeque<usize> =
        (0..worlds.len()).filter(|&i| worlds[i].finished() && worlds[i].child_done()).collect();
    queue.iter().for_each(|&i| good[i] = true);
    while let Some(i) = queue.pop_front() {
        for &p in &back[i] {
            if !std::mem::replace(&mut good[p], true) {
                queue.push_back(p);
            }
        }
    }
    if let Some(stuck) = good.iter().position(|g| !g) {
        return Err(format!("no way to finish\n  after: {}", trace(&from, stuck)));
    }
    let unused: Vec<String> = t.child.unused().into_iter().chain(t.slot.unused()).collect();
    if !unused.is_empty() {
        return Err(format!("rows that nothing reaches: {}", unused.join("; ")));
    }
    Ok(Report { states: worlds.len(), transitions })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TABLE: &str = include_str!("../../../contracts/v1/supervisor-boundary/boundary-machine-v1.tsv");

    fn run(text: &str, fence: Fence) -> Result<Report, String> {
        Table::parse(text).and_then(|t| explore(&t, fence))
    }

    /// Replace one row (tabs written as spaces) and expect a specific failure.
    fn broken(row: &str, replacement: &str, expected: &str) {
        let tabs = |s: &str| s.split(' ').collect::<Vec<_>>().join("\t");
        let (old, new) = (tabs(row), tabs(replacement));
        assert_eq!(TABLE.lines().filter(|l| *l == old).count(), 1, "row not found: {row}");
        let text: Vec<&str> = TABLE.lines().map(|l| if l == old { new.as_str() } else { l }).collect();
        let why = run(&text.join("\n"), Fence::On).err().unwrap_or_else(|| panic!("accepted: {replacement}"));
        assert!(why.contains(expected), "{replacement}\nexpected `{expected}`, got: {why}");
    }

    #[test]
    fn the_published_table_holds() {
        let r = run(TABLE, Fence::On).unwrap();
        assert!(r.states > 1000, "suspiciously small: {}", r.states);
    }

    #[test]
    fn notices_must_be_fenced_by_incarnation_and_sequence() {
        assert!(run(TABLE, Fence::IncarnationOnly).is_err());
        assert!(run(TABLE, Fence::SequenceOnly).is_err());
    }

    #[test]
    fn broken_boundary_rules_are_caught() {
        // Failure reported before owned work has settled.
        broken("child stopping owned_settled - done stopped", "child stopping owned_settled - done -", "without telling its supervisor");
        // Upgrade skips the drain.
        broken(
            "child live.serving.turn upgrade - live.upgrading.draining.turn -",
            "child live.serving.turn upgrade - live.upgrading.switching -",
            "turn was still open",
        );
        // A child that crashes while being stopped must not come back.
        broken("slot present.stopping failed - stopped -", "slot present.stopping failed - restarting -", "told to stop");
        // Giving up while the child still runs.
        broken("slot present stop - present.stopping send_stop", "slot present stop - stopped send_stop", "while its child still runs");
        // Forgetting a version promoted during an upgrade.
        broken(
            "slot present.running.upgrading upgrade_ok route_stale present.running.upgrading send_upgrade",
            "slot present.running.upgrading upgrade_ok route_stale present.running.steady -",
            "promoted version was forgotten",
        );
        // A crashed child that never settles leaves the pair stuck.
        broken("child failing owned_settled - done failed", "child failing owned_settled - = -", "no way to finish");
        // Restarting without paying for it.
        broken("slot present failed exhausted escalated escalate", "slot present failed exhausted restarting charge", "budget went negative");
        // Leaving an any-time event undefined.
        broken("child done mail - = refuse", "child done mail_typo - = refuse", "no rule for `mail`");
        // Switching while another receive is still open.
        broken(
            "child live.serving.turn turn_end more live.serving.suspended -",
            "child live.serving.turn turn_end more live.serving.idle -",
            "turn was still open",
        );
        // A serial actor must not take a second message while its receive waits.
        broken("child live.serving.suspended mail full = defer", "child live.serving.suspended mail full live.serving.turn -", "more receives are open");
        // A stop during the start must not lose the failure of that start.
        broken("child stopping.starting init_fail - failing -", "child stopping.starting init_fail - done -", "without telling its supervisor");
        // A finished child must stay finished.
        broken("child done stop - = -", "child done stop - stopping.settling -", "finished child ran again");
    }

    /// Follow one exact path and return the world it ends in.
    fn walk(limit: u8, path: &[&str]) -> World {
        let table = Table::parse(TABLE).unwrap();
        let mut world = World::new(&table, limit).unwrap();
        for step in path {
            let next = world.successors(&table, Fence::On).unwrap();
            world = next.into_iter().find(|(label, _)| label == step).unwrap_or_else(|| panic!("`{step}` is not possible")).1;
        }
        world
    }

    /// Found in review: a drain timeout used to make a version uninstallable.
    #[test]
    fn a_refused_version_can_be_promoted_again() {
        let refused = [
            "supervisor spawns", "init_ok", "notice delivered", "mail", "promote 1", "command reaches child",
            "drain_timeout", "notice delivered", "turn_end",
        ];
        let world = walk(1, &refused);
        assert_eq!((world.slot.as_str(), world.child_image), ("present.running.steady", 0));
        for again in [&["promote 0", "promote 1"][..], &["promote 1"][..]] {
            let mut path = refused.to_vec();
            path.extend(again);
            path.extend(["command reaches child", "switch_ok", "notice delivered"]);
            let world = walk(1, &path);
            assert_eq!((world.slot.as_str(), world.child_image), ("present.running.steady", 1), "{again:?}");
        }
    }

    #[test]
    fn a_retired_child_never_starts_a_turn() {
        // The bug fixed in atto-source.cranelift #1148.
        broken("child done mail - = refuse", "child done mail - live.serving.turn -", "finished child ran again");
    }
}
