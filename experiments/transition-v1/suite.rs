pub mod data;
pub mod machine;
#[test]
fn committed_configuration_drives_delta() {
    use data::{Gate::*, Network};
    use machine::*;
    let chart = Chart {
        nodes: &[Node(1, None, 0), Node(2, None, 0)],
        edges: &[Edge(1, true, 2, 0)],
    };
    let mut m = Machine::<_, 1, 1>::new(
        &chart,
        Image {
            actor: 1,
            epoch: 1,
            version: 0,
            now: 0,
            deadline: None,
            active: [1],
        },
    )
    .unwrap();
    let mut network = Network::new(vec![Input, Not(0)]).unwrap();
    m.send(1, true).unwrap();
    assert!(m.turn::<1>(1, 0).is_err());
    assert_eq!(network.output(1), Some(true));
    m.turn::<2>(1, 0).unwrap();
    let s = m.snapshot();
    network.apply(s.version, &[(0, s.active[0] == 2)]).unwrap();
    assert_eq!(network.output(1), Some(false));
}
