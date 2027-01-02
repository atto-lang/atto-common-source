//! The hierarchical table: parsing, inheritance and static checks.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub struct Row {
    pub state: String,
    pub event: String,
    pub guard: String,
    pub target: String,
    pub emit: String,
}

#[derive(Debug)]
pub struct Machine {
    rows: Vec<Row>,
    initial: BTreeMap<String, String>,
    leaves: BTreeSet<String>,
    used: RefCell<BTreeSet<usize>>,
}

#[derive(Debug)]
pub struct Table {
    pub child: Machine,
    pub slot: Machine,
}

/// What a leaf does with an event once inheritance and guards are resolved.
#[derive(Debug, PartialEq, Eq)]
pub struct Step<'a> {
    pub target: String,
    pub emit: &'a str,
}

fn within(leaf: &str, state: &str) -> bool {
    leaf == state || leaf.strip_prefix(state).is_some_and(|rest| rest.starts_with('.'))
}

impl Machine {
    fn build(name: &str, rows: Vec<Row>, initial: BTreeMap<String, String>) -> Result<Self, String> {
        let mut named: BTreeSet<String> = rows.iter().map(|r| r.state.clone()).collect();
        named.extend(rows.iter().map(|r| r.target.clone()).filter(|t| t != "=" && t != "never"));
        named.extend(initial.values().cloned());
        let leaves: BTreeSet<String> =
            named.iter().filter(|s| !named.iter().any(|o| o != *s && within(o, s))).cloned().collect();
        let mut seen = BTreeSet::new();
        for r in &rows {
            if !seen.insert((&r.state, &r.event, &r.guard)) {
                return Err(format!("{name}: duplicate row {} {} {}", r.state, r.event, r.guard));
            }
        }
        let m = Machine { rows, initial, leaves, used: RefCell::default() };
        for r in &m.rows {
            if r.target != "=" && r.target != "never" {
                m.enter(&r.target).map_err(|e| format!("{name}: {e}"))?;
            }
        }
        m.enter("-").map_err(|e| format!("{name}: {e}"))?;
        Ok(m)
    }

    /// Follow initial substates down to a leaf. `-` is the machine itself.
    pub fn enter(&self, state: &str) -> Result<String, String> {
        let mut at = state;
        for _ in 0..16 {
            if self.leaves.contains(at) {
                return Ok(at.to_owned());
            }
            at = self.initial.get(at).ok_or(format!("composite {at} has no initial substate"))?;
        }
        Err(format!("initial substates of {state} loop"))
    }

    /// Resolve one event in one leaf: the innermost state with a row for the
    /// event decides, and exactly one of its guards must hold.
    pub fn step(&self, leaf: &str, event: &str, holds: &dyn Fn(&str) -> bool) -> Result<Step<'_>, String> {
        let depth = self
            .rows
            .iter()
            .filter(|r| r.event == event && within(leaf, &r.state))
            .map(|r| r.state.len())
            .max()
            .ok_or_else(|| format!("no rule for `{event}` in `{leaf}`"))?;
        let mut hit = None;
        for (i, r) in self.rows.iter().enumerate() {
            let applies = r.event == event
                && within(leaf, &r.state)
                && r.state.len() == depth
                && (r.guard == "-" || holds(&r.guard));
            if applies && hit.replace(i).is_some() {
                return Err(format!("ambiguous guards for `{event}` in `{leaf}`"));
            }
        }
        let i = hit.ok_or_else(|| format!("no guard holds for `{event}` in `{leaf}`"))?;
        self.used.borrow_mut().insert(i);
        let row = &self.rows[i];
        let target = match row.target.as_str() {
            "never" => return Err(format!("`{event}` reached `{leaf}`, which the table says cannot happen")),
            "=" => leaf.to_owned(),
            other => self.enter(other)?,
        };
        Ok(Step { target, emit: &row.emit })
    }

    /// One row for each leaf, event and guard: inheritance, `=` and initial
    /// substates are resolved.
    pub fn flat(&self) -> Result<Vec<Row>, String> {
        let events: BTreeSet<&String> = self.rows.iter().map(|r| &r.event).collect();
        let mut flat = Vec::new();
        for leaf in &self.leaves {
            for event in &events {
                let found = || self.rows.iter().filter(|r| r.event == **event && within(leaf, &r.state));
                let depth = found().map(|r| r.state.len()).max();
                for r in found().filter(|r| Some(r.state.len()) == depth) {
                    let target = match r.target.as_str() {
                        "never" => "never".into(),
                        "=" => leaf.clone(),
                        other => self.enter(other)?,
                    };
                    flat.push(Row { state: leaf.clone(), target, ..r.clone() });
                }
            }
        }
        Ok(flat)
    }

    pub fn handles(&self, leaf: &str, event: &str) -> bool {
        self.rows.iter().any(|r| r.event == event && within(leaf, &r.state))
    }

    /// Every row must be exercised, except `never` rows, which must not be.
    pub fn unused(&self) -> Vec<String> {
        let used = self.used.borrow();
        self.rows
            .iter()
            .enumerate()
            .filter(|(i, r)| r.target != "never" && !used.contains(i))
            .map(|(_, r)| format!("{} {} {}", r.state, r.event, r.guard))
            .collect()
    }

    pub fn leaves(&self) -> impl Iterator<Item = &String> {
        self.leaves.iter()
    }
}

/// Events that can arrive in any state, so every leaf needs an explicit answer.
const CHILD_ANYTIME: [&str; 4] = ["mail", "upgrade", "stop", "panic"];
const SLOT_ANYTIME: [&str; 2] = ["stop", "promote"];
const SLOT_NOTICES: [&str; 5] = ["ready", "stopped", "failed", "upgrade_ok", "upgrade_refused"];

impl Table {
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut rows: BTreeMap<&str, Vec<Row>> = BTreeMap::new();
        let mut initial: BTreeMap<&str, BTreeMap<String, String>> = BTreeMap::new();
        for (n, line) in text.lines().enumerate() {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let c: Vec<&str> = line.split('\t').collect();
            let [machine, state, event, guard, target, emit] = c[..] else {
                return Err(format!("line {}: expected 6 tab-separated columns", n + 1));
            };
            match machine {
                // initial <machine> <composite> - <first substate> -
                "initial" => {
                    if initial.entry(state).or_default().insert(event.into(), target.into()).is_some() {
                        return Err(format!("line {}: second initial for {event}", n + 1));
                    }
                }
                "child" | "slot" => rows.entry(machine).or_default().push(Row {
                    state: state.into(),
                    event: event.into(),
                    guard: guard.into(),
                    target: target.into(),
                    emit: emit.into(),
                }),
                other => return Err(format!("line {}: unknown machine {other}", n + 1)),
            }
        }
        let mut build = |name: &str| {
            Machine::build(name, rows.remove(name).unwrap_or_default(), initial.remove(name).unwrap_or_default())
        };
        let table = Table { child: build("child")?, slot: build("slot")? };
        for (machine, events, only) in [
            (&table.child, &CHILD_ANYTIME[..], ""),
            (&table.slot, &SLOT_ANYTIME[..], ""),
            (&table.slot, &SLOT_NOTICES[..], "present"),
        ] {
            for leaf in machine.leaves().filter(|l| only.is_empty() || within(l, only)) {
                if let Some(e) = events.iter().find(|e| !machine.handles(leaf, e)) {
                    return Err(format!("`{leaf}` has no rule for `{e}`, which can arrive at any time"));
                }
            }
        }
        Ok(table)
    }
}
