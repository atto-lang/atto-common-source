//! Host-only reference for secret classification of finite resolved type graphs.
//! Not a compiler implementation or a whole-program noninterference proof.
//! rustc --edition=2021 -D warnings --test contracts/v1/secret_type_graph_v1.rs -o /tmp/secret-type-test
//! /tmp/secret-type-test --nocapture

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
enum Class { Public, Unknown, Secret }
const CLASSES: [Class; 3] = [Class::Public, Class::Unknown, Class::Secret];

// Edges point from a value to its constituents, aliases or captured values.
// Unknown includes unresolved external metadata, not an empty public type.
// Only a fully resolved public graph may be admitted to an ordinary public sink.
fn classify<const N: usize>(edges: &[[bool; N]; N], seed: [Class; N]) -> [Class; N] {
    let mut labels = seed;
    for _ in 0..N {
        let prior = labels;
        for i in 0..N {
            for j in 0..N {
                if edges[i][j] { labels[i] = labels[i].max(prior[j]); }
            }
        }
        if labels == prior { break; }
    }
    labels
}

fn reachable_oracle<const N: usize>(edges: &[[bool; N]; N], seed: [Class; N], root: usize) -> Class {
    let mut stack = vec![root];
    let mut seen = [false; N];
    let mut result = Class::Public;
    while let Some(i) = stack.pop() {
        if seen[i] { continue; }
        seen[i] = true;
        result = result.max(seed[i]);
        for j in 0..N {
            if edges[i][j] && !seen[j] { stack.push(j); }
        }
    }
    result
}

fn ordinary_sink_allowed(class: Class) -> bool { class == Class::Public }

#[test]
fn exhaustive_three_node_graphs() {
    let (mut graphs, mut roots, mut monotone) = (0, 0, 0);
    for mask in 0..512 {
        let edges = std::array::from_fn::<_, 3, _>(|i| std::array::from_fn::<_, 3, _>(|j| mask & (1 << (i * 3 + j)) != 0));
        for encoded in 0..27 {
            let seed = [CLASSES[encoded % 3], CLASSES[encoded / 3 % 3], CLASSES[encoded / 9 % 3]];
            let actual = classify(&edges, seed);
            graphs += 1;
            for (i, &class) in actual.iter().enumerate() {
                roots += 1;
                assert_eq!(class, reachable_oracle(&edges, seed, i));
                assert_eq!(ordinary_sink_allowed(class), reachable_oracle(&edges, seed, i) == Class::Public);
            }
            for i in 0..3 {
                if seed[i] != Class::Secret {
                    let mut raised = seed;
                    raised[i] = if seed[i] == Class::Public { Class::Unknown } else { Class::Secret };
                    let after = classify(&edges, raised);
                    assert!((0..3).all(|j| actual[j] <= after[j]));
                    monotone += 1;
                }
            }
        }
    }
    assert_eq!((graphs, roots, monotone), (13824, 41472, 27648));
    println!("HOST_MODEL_ONLY graphs={graphs} roots={roots} monotone={monotone}");
}

#[test]
fn recursive_aggregate_and_unknown_controls() {
    let edges = [[false, true, false], [true, false, true], [false, false, false]];
    assert_eq!(classify(&edges, [Class::Public; 3]), [Class::Public; 3]);
    assert_eq!(classify(&edges, [Class::Public, Class::Public, Class::Secret]), [Class::Secret; 3]);
    assert_eq!(classify(&edges, [Class::Public, Class::Public, Class::Unknown]), [Class::Unknown; 3]);
    assert!(!ordinary_sink_allowed(Class::Unknown));
    assert!(!ordinary_sink_allowed(Class::Secret));
}

#[test]
fn negative_controls_detect_shallow_and_unknown_public_mutations() {
    let chain = [[false, true, false], [false, false, true], [false; 3]];
    let seed = [Class::Public, Class::Public, Class::Secret];
    let shallow = [seed[0].max(seed[1]), seed[1].max(seed[2]), seed[2]];
    assert_eq!(shallow[0], Class::Public);
    assert_eq!(classify(&chain, seed)[0], Class::Secret);
    assert_ne!(shallow[0], reachable_oracle(&chain, seed, 0));
    let unknown_seed = [Class::Public, Class::Unknown, Class::Public];
    let erased = unknown_seed.map(|v| if v == Class::Unknown { Class::Public } else { v });
    assert!(ordinary_sink_allowed(classify(&chain, erased)[0]));
    assert!(!ordinary_sink_allowed(classify(&chain, unknown_seed)[0]));
}

#[test]
fn adding_constituent_edges_never_reduces_restrictions() {
    let (mut additions, mut roots, mut strict) = (0, 0, 0);
    for mask in 0..512 {
        let edges = std::array::from_fn::<_, 3, _>(|i| std::array::from_fn::<_, 3, _>(|j| mask & (1 << (i * 3 + j)) != 0));
        for encoded in 0..27 {
            let seed = [CLASSES[encoded % 3], CLASSES[encoded / 3 % 3], CLASSES[encoded / 9 % 3]];
            let before = classify(&edges, seed);
            for bit in 0..9 {
                if mask & (1 << bit) != 0 { continue; }
                let mut expanded = edges;
                expanded[bit / 3][bit % 3] = true;
                let after = classify(&expanded, seed);
                additions += 1;
                for i in 0..3 {
                    assert!(after[i] >= before[i]);
                    if after[i] > before[i] { strict += 1; }
                    roots += 1;
                }
            }
        }
    }
    assert_eq!((additions, roots, strict), (62208, 186624, 12288));
    println!("HOST_MODEL_ONLY additions={additions} roots={roots} strict={strict}");
}

#[test]
fn erased_constituent_is_not_an_authorized_public_projection() {
    let seed = [Class::Secret, Class::Public, Class::Public];
    let mut graph = [[false; 3]; 3];
    graph[1][0] = true;
    assert_eq!(classify(&graph, seed)[1], Class::Secret);
    // Removing an edge without proof can manufacture a public label. When
    // metadata is incomplete, the affected node must instead be Unknown.
    graph[1][0] = false;
    assert_eq!(classify(&graph, seed)[1], Class::Public);
    let incomplete = [Class::Secret, Class::Unknown, Class::Public];
    assert!(!ordinary_sink_allowed(classify(&graph, incomplete)[1]));
}
