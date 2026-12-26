use atto_typed_ai_schema_ir::{
    Assurance, Descriptor, EvidenceBinding, Field, Kind, Limits, Schema, SchemaError,
    SCHEMA_IR_VERSION,
};

fn example_fields() -> Vec<Field> {
    vec![
        Field::new("age", Kind::Integer),
        Field::new("name", Kind::String),
        Field::new("active", Kind::Boolean),
    ]
}

#[test]
fn reference_limits_match_decoder() {
    let l = Limits::reference();
    assert_eq!(l.max_fields, 32);
    assert_eq!(l.max_name, 64);
    assert_eq!(l.max_string, 1024);
    assert_eq!(l.max_input, 16_384);
    assert_eq!(l.max_prompt, 8_192);
    assert_eq!(l.max_chunks, 128);
    assert_eq!(l.max_attempts, 8);
    assert_eq!(l.max_deadline_ms, 60_000);
    assert!(l.is_within_reference());
    assert!(l.validate().is_ok());
}

#[test]
fn digest_is_deterministic_and_order_sensitive() {
    let a = Descriptor::from_fields(example_fields()).unwrap();
    let b = Descriptor::from_fields(example_fields()).unwrap();
    assert_eq!(a.digest_hex(), b.digest_hex());
    assert_eq!(a.digest_hex().len(), 16);
    assert!(a
        .digest_hex()
        .bytes()
        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));

    let mut reordered = example_fields();
    reordered.swap(0, 1);
    let c = Descriptor::from_fields(reordered).unwrap();
    assert_ne!(
        a.digest_hex(),
        c.digest_hex(),
        "field order must change the digest"
    );

    let mut renamed = example_fields();
    renamed[0].name = "years".to_owned();
    let d = Descriptor::from_fields(renamed).unwrap();
    assert_ne!(a.digest_hex(), d.digest_hex());
}

#[test]
fn digest_golden_vector() {
    // Pinned so a silent change to the canonical encoding fails loudly.
    let d = Descriptor::from_fields(example_fields()).unwrap();
    assert_eq!(d.digest_hex(), "d5bca124da619f88");
}

#[test]
fn invalid_schemas_fail_closed() {
    assert_eq!(Schema::new(vec![]).unwrap_err(), SchemaError::Empty);
    assert!(matches!(
        Schema::new(vec![Field::new("Age", Kind::Integer)]).unwrap_err(),
        SchemaError::BadName(_)
    ));
    assert!(matches!(
        Schema::new(vec![Field::new("1age", Kind::Integer)]).unwrap_err(),
        SchemaError::BadName(_)
    ));
    assert!(matches!(
        Schema::new(vec![Field::new("a-b", Kind::Integer)]).unwrap_err(),
        SchemaError::BadName(_)
    ));
    assert!(matches!(
        Schema::new(vec![Field::new("", Kind::Integer)]).unwrap_err(),
        SchemaError::BadName(_)
    ));
    assert!(matches!(
        Schema::new(vec![
            Field::new("age", Kind::Integer),
            Field::new("age", Kind::String),
        ])
        .unwrap_err(),
        SchemaError::DuplicateName(_)
    ));
    let many: Vec<Field> = (0..33)
        .map(|i| Field::new(format!("f{i}"), Kind::Integer))
        .collect();
    assert!(matches!(
        Schema::new(many).unwrap_err(),
        SchemaError::TooManyFields(33)
    ));
    assert!(matches!(
        Schema::with_limits(SCHEMA_IR_VERSION + 1, example_fields(), Limits::reference())
            .unwrap_err(),
        SchemaError::UnsupportedVersion(_)
    ));
    let mut zero = Limits::reference();
    zero.max_chunks = 0;
    assert_eq!(
        Schema::with_limits(SCHEMA_IR_VERSION, example_fields(), zero).unwrap_err(),
        SchemaError::ZeroLimit
    );
    assert!(Kind::parse("float").is_err());
    assert_eq!(Kind::parse("integer").unwrap(), Kind::Integer);
    assert_eq!(Kind::Integer.discriminant(), 0);
    assert_eq!(Kind::Boolean.discriminant(), 1);
    assert_eq!(Kind::String.discriminant(), 2);
}

#[test]
fn canonical_json_round_trips() {
    let d = Descriptor::from_fields(example_fields()).unwrap();
    let json = d.to_canonical_json();
    assert!(json.starts_with("{\"ir\":\"atto-typed-ai-schema-ir/v1\",\"version\":1,"));
    let parsed = Descriptor::from_canonical_json(&json).unwrap();
    assert_eq!(parsed, d);
    assert_eq!(parsed.to_canonical_json(), json);
}

#[test]
fn tampered_descriptors_are_rejected() {
    let d = Descriptor::from_fields(example_fields()).unwrap();
    let json = d.to_canonical_json();

    // Flip one digest hex digit.
    let mut tampered = json.clone();
    let pos = tampered.find("\"digest\":\"").unwrap() + 10;
    let replacement = if tampered.as_bytes()[pos] == b'0' {
        '1'
    } else {
        '0'
    };
    tampered.replace_range(pos..pos + 1, &replacement.to_string());
    assert_eq!(
        Descriptor::from_canonical_json(&tampered).unwrap_err(),
        SchemaError::DigestMismatch
    );

    // Change a field kind without recomputing the digest.
    let tampered = json.replacen("\"kind\":\"integer\"", "\"kind\":\"string\"", 1);
    assert_eq!(
        Descriptor::from_canonical_json(&tampered).unwrap_err(),
        SchemaError::DigestMismatch
    );

    // Extra key.
    let tampered = json.replacen("\"fields\":", "\"extra\":1,\"fields\":", 1);
    assert!(matches!(
        Descriptor::from_canonical_json(&tampered).unwrap_err(),
        SchemaError::UnexpectedKey(_)
    ));

    // Unknown kind.
    let tampered = json.replacen("\"kind\":\"integer\"", "\"kind\":\"float\"", 1);
    assert!(matches!(
        Descriptor::from_canonical_json(&tampered).unwrap_err(),
        SchemaError::UnknownKind(_)
    ));

    // Trailing data and duplicate keys.
    assert!(Descriptor::from_canonical_json(&format!("{json} x")).is_err());
    assert!(Descriptor::from_canonical_json("{\"ir\":\"x\",\"ir\":\"y\"}").is_err());
    assert!(Descriptor::from_canonical_json("not json").is_err());
}

#[test]
fn assurance_levels() {
    assert!(Assurance::Predicted.constructible_in_v1());
    assert!(Assurance::Validated.constructible_in_v1());
    assert!(!Assurance::Verified.constructible_in_v1());
    assert!(!Assurance::Proven.constructible_in_v1());
    assert!(!Assurance::Predicted.requires_evidence());
    assert!(Assurance::Verified.requires_evidence());
    assert!(Assurance::Proven.requires_evidence());
    assert!(Assurance::Predicted < Assurance::Validated);
    assert!(Assurance::Validated < Assurance::Verified);
    assert!(Assurance::Verified < Assurance::Proven);
}

#[test]
fn evidence_binding_requires_predicate_and_digest() {
    let d = Descriptor::from_fields(example_fields()).unwrap();
    let binding = EvidenceBinding::new("adult", d.digest_hex()).unwrap();
    assert_eq!(binding.predicate_id, "adult");
    assert_eq!(binding.schema_digest_hex, d.digest_hex());
    assert!(EvidenceBinding::new("", d.digest_hex()).is_err());
    assert!(EvidenceBinding::new("adult", "not-a-digest").is_err());
    assert!(EvidenceBinding::new("adult", "ABCDEF0123456789").is_err());
}

#[test]
fn plan_fields_preserve_order_and_kinds() {
    let schema = Schema::new(example_fields()).unwrap();
    let fields = schema.plan_fields();
    assert_eq!(fields.len(), 3);
    assert_eq!(fields[0].name, "age");
    assert_eq!(fields[0].kind, Kind::Integer);
    assert_eq!(fields[1].name, "name");
    assert_eq!(fields[1].kind, Kind::String);
    assert_eq!(fields[2].name, "active");
    assert_eq!(fields[2].kind, Kind::Boolean);
}
