//! Shared typed AI schema IR.
//!
//! Build-time descriptors for `std.ai.schema`: a finite, ordered list of
//! scalar fields plus the budget limits a decoder must enforce. This crate
//! is the single source of truth for descriptor shape and identity; the
//! Forge decoder, the Rust reference decoder (`atto-typed-ai`), the JS
//! host and the Java backend all consume descriptors produced here, and
//! are checked against the same canonical digest.
//!
//! Rules (mirroring `atto-source.forge/include/atto/ai/typed_decode_v1.hpp`
//! and `atto-source.rs/crates/typed-ai`):
//! * field names are lowercase snake_case, 1..=64 bytes, starting with a
//!   lowercase letter; duplicates are rejected;
//! * only `integer`, `boolean` and `string` kinds exist in v1;
//! * an invalid schema has no descriptor: construction fails closed;
//! * the digest is FNV-1a 64 over a canonical text encoding, so two
//!   descriptors with the same fields, order, version and limits always
//!   share a digest, and any change changes it.
//!
//! Assurance levels follow `atto-spec` `language/typed-ai-inference-v1.md`:
//! only `Predicted` and `Validated` are constructible in v1. `Verified`
//! and `Proven` are evidence-bound and have no constructor here.
//!
//! This is a build-time crate: allocation is fine. The decode path that
//! consumes descriptors is allocation-free (see `atto-typed-ai`).

use std::fmt;

/// IR identifier embedded in every canonical descriptor.
pub const IR_ID: &str = "atto-typed-ai-schema-ir/v1";
/// Only IR version defined so far.
pub const SCHEMA_IR_VERSION: u32 = 1;

/// Reference (trial host) ceilings, shared with the spec, JS host and
/// Forge decoder. Production profiles may be stricter, never looser
/// than their own admitted hardware budget.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub max_fields: usize,
    pub max_name: usize,
    pub max_string: usize,
    pub max_input: usize,
    pub max_prompt: usize,
    pub max_chunks: usize,
    pub max_attempts: usize,
    pub max_deadline_ms: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            max_fields: 32,
            max_name: 64,
            max_string: 1024,
            max_input: 16_384,
            max_prompt: 8_192,
            max_chunks: 128,
            max_attempts: 8,
            max_deadline_ms: 60_000,
        }
    }
}

impl Limits {
    pub fn reference() -> Self {
        Self::default()
    }

    /// Every budget must be non-zero; a zero budget admits nothing and
    /// is almost certainly a configuration error.
    pub fn validate(&self) -> Result<(), SchemaError> {
        if self.max_fields == 0
            || self.max_name == 0
            || self.max_string == 0
            || self.max_input == 0
            || self.max_prompt == 0
            || self.max_chunks == 0
            || self.max_attempts == 0
            || self.max_deadline_ms == 0
        {
            return Err(SchemaError::ZeroLimit);
        }
        Ok(())
    }

    /// True when every budget is at or below the reference ceilings.
    pub fn is_within_reference(&self) -> bool {
        let r = Limits::reference();
        self.max_fields <= r.max_fields
            && self.max_name <= r.max_name
            && self.max_string <= r.max_string
            && self.max_input <= r.max_input
            && self.max_prompt <= r.max_prompt
            && self.max_chunks <= r.max_chunks
            && self.max_attempts <= r.max_attempts
            && self.max_deadline_ms <= r.max_deadline_ms
    }
}

/// Field kinds admitted by the v1 decoder. Discriminants match the
/// Forge `Kind` order: integer, boolean, string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Integer,
    Boolean,
    String,
}

impl Kind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Kind::Integer => "integer",
            Kind::Boolean => "boolean",
            Kind::String => "string",
        }
    }

    pub fn discriminant(&self) -> u8 {
        match self {
            Kind::Integer => 0,
            Kind::Boolean => 1,
            Kind::String => 2,
        }
    }

    pub fn parse(s: &str) -> Result<Self, SchemaError> {
        match s {
            "integer" => Ok(Kind::Integer),
            "boolean" => Ok(Kind::Boolean),
            "string" => Ok(Kind::String),
            _ => Err(SchemaError::UnknownKind(s.to_owned())),
        }
    }
}

impl std::str::FromStr for Kind {
    type Err = SchemaError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Kind::parse(s)
    }
}

impl fmt::Display for Kind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// One schema field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    pub name: String,
    pub kind: Kind,
}

impl Field {
    pub fn new(name: impl Into<String>, kind: Kind) -> Self {
        Field {
            name: name.into(),
            kind,
        }
    }
}

/// Assurance level of a decoded value. Only `Predicted` and `Validated`
/// are constructible in v1; `Verified` and `Proven` require independent
/// evidence and have no constructor in this crate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Assurance {
    Predicted,
    Validated,
    Verified,
    Proven,
}

impl Assurance {
    pub fn as_str(&self) -> &'static str {
        match self {
            Assurance::Predicted => "Predicted",
            Assurance::Validated => "Validated",
            Assurance::Verified => "Verified",
            Assurance::Proven => "Proven",
        }
    }

    /// `Verified`/`Proven` facts must be bound to independent evidence.
    pub fn requires_evidence(&self) -> bool {
        matches!(self, Assurance::Verified | Assurance::Proven)
    }

    /// Only the first two levels can be produced by decoding/validation.
    pub fn constructible_in_v1(&self) -> bool {
        matches!(self, Assurance::Predicted | Assurance::Validated)
    }
}

impl fmt::Display for Assurance {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Evidence binding for a `Validated<T, P>` value: the predicate that
/// passed and the schema digest it was checked against. A binding with
/// an empty predicate or a malformed digest is rejected.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvidenceBinding {
    pub predicate_id: String,
    pub schema_digest_hex: String,
}

impl EvidenceBinding {
    pub fn new(
        predicate_id: impl Into<String>,
        schema_digest_hex: impl Into<String>,
    ) -> Result<Self, SchemaError> {
        let predicate_id = predicate_id.into();
        let schema_digest_hex = schema_digest_hex.into();
        if predicate_id.is_empty() {
            return Err(SchemaError::EmptyPredicate);
        }
        if !is_digest_hex(&schema_digest_hex) {
            return Err(SchemaError::BadDigest);
        }
        Ok(EvidenceBinding {
            predicate_id,
            schema_digest_hex,
        })
    }
}

fn is_digest_hex(s: &str) -> bool {
    s.len() == 16
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Why a schema or descriptor was rejected. Construction fails closed:
/// there is no "invalid but usable" descriptor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SchemaError {
    Empty,
    TooManyFields(usize),
    BadName(String),
    DuplicateName(String),
    UnknownKind(String),
    ZeroLimit,
    UnsupportedVersion(u32),
    BadDigest,
    EmptyPredicate,
    MalformedJson(String),
    MissingKey(&'static str),
    UnexpectedKey(String),
    WrongType(&'static str),
    DigestMismatch,
}

impl fmt::Display for SchemaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SchemaError::Empty => write!(f, "schema has no fields"),
            SchemaError::TooManyFields(n) => write!(f, "schema has {n} fields, over the limit"),
            SchemaError::BadName(n) => write!(f, "bad field name {n:?}"),
            SchemaError::DuplicateName(n) => write!(f, "duplicate field name {n:?}"),
            SchemaError::UnknownKind(k) => write!(f, "unknown field kind {k:?}"),
            SchemaError::ZeroLimit => write!(f, "a budget limit is zero"),
            SchemaError::UnsupportedVersion(v) => write!(f, "unsupported schema IR version {v}"),
            SchemaError::BadDigest => write!(f, "digest is not 16 lowercase hex digits"),
            SchemaError::EmptyPredicate => write!(f, "evidence binding has an empty predicate id"),
            SchemaError::MalformedJson(m) => write!(f, "malformed descriptor JSON: {m}"),
            SchemaError::MissingKey(k) => write!(f, "descriptor is missing key {k:?}"),
            SchemaError::UnexpectedKey(k) => write!(f, "descriptor has unexpected key {k:?}"),
            SchemaError::WrongType(k) => write!(f, "descriptor key {k:?} has the wrong type"),
            SchemaError::DigestMismatch => {
                write!(f, "descriptor digest does not match its contents")
            }
        }
    }
}

impl std::error::Error for SchemaError {}

fn valid_name(name: &str, max_name: usize) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= max_name
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

/// A validated schema: ordered fields plus the limits that govern it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Schema {
    pub version: u32,
    pub fields: Vec<Field>,
    pub limits: Limits,
}

impl Schema {
    pub fn new(fields: Vec<Field>) -> Result<Self, SchemaError> {
        Self::with_limits(SCHEMA_IR_VERSION, fields, Limits::reference())
    }

    pub fn with_limits(
        version: u32,
        fields: Vec<Field>,
        limits: Limits,
    ) -> Result<Self, SchemaError> {
        if version != SCHEMA_IR_VERSION {
            return Err(SchemaError::UnsupportedVersion(version));
        }
        limits.validate()?;
        if fields.is_empty() {
            return Err(SchemaError::Empty);
        }
        if fields.len() > limits.max_fields {
            return Err(SchemaError::TooManyFields(fields.len()));
        }
        for (i, field) in fields.iter().enumerate() {
            if !valid_name(&field.name, limits.max_name) {
                return Err(SchemaError::BadName(field.name.clone()));
            }
            if fields[..i].iter().any(|f| f.name == field.name) {
                return Err(SchemaError::DuplicateName(field.name.clone()));
            }
        }
        Ok(Schema {
            version,
            fields,
            limits,
        })
    }

    /// Canonical text encoding fed to the digest. Field order is
    /// significant: it is the decode order.
    pub fn canonical_bytes(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(IR_ID.as_bytes());
        out.push(b'\n');
        out.extend_from_slice(format!("version={}\n", self.version).as_bytes());
        for field in &self.fields {
            out.extend_from_slice(
                format!(
                    "{}:{}={}\n",
                    field.name.len(),
                    field.name,
                    field.kind.discriminant()
                )
                .as_bytes(),
            );
        }
        let l = &self.limits;
        out.extend_from_slice(
            format!(
                "limits={},{},{},{},{},{},{},{}\n",
                l.max_fields,
                l.max_name,
                l.max_string,
                l.max_input,
                l.max_prompt,
                l.max_chunks,
                l.max_attempts,
                l.max_deadline_ms
            )
            .as_bytes(),
        );
        out
    }

    /// FNV-1a 64 over [`Schema::canonical_bytes`].
    pub fn digest(&self) -> [u8; 8] {
        let mut hash: u64 = 0xcbf29ce484222325;
        for &b in &self.canonical_bytes() {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash.to_be_bytes()
    }

    pub fn digest_hex(&self) -> String {
        self.digest().iter().map(|b| format!("{b:02x}")).collect()
    }

    /// Fields as owned `(name, kind)` pairs for backends that build
    /// their own fixed-array plan (e.g. `atto-typed-ai::Field`).
    pub fn plan_fields(&self) -> Vec<Field> {
        self.fields.clone()
    }
}

/// A schema plus its computed digest. This is what backends exchange.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Descriptor {
    schema: Schema,
    digest_hex: String,
}

impl Descriptor {
    pub fn build(schema: Schema) -> Result<Self, SchemaError> {
        let digest_hex = schema.digest_hex();
        Ok(Descriptor { schema, digest_hex })
    }

    pub fn from_fields(fields: Vec<Field>) -> Result<Self, SchemaError> {
        Self::build(Schema::new(fields)?)
    }

    pub fn schema(&self) -> &Schema {
        &self.schema
    }

    pub fn version(&self) -> u32 {
        self.schema.version
    }

    pub fn fields(&self) -> &[Field] {
        &self.schema.fields
    }

    pub fn limits(&self) -> &Limits {
        &self.schema.limits
    }

    pub fn digest_hex(&self) -> &str {
        &self.digest_hex
    }

    /// Deterministic canonical JSON: fixed key order, no whitespace.
    /// Names are validated snake_case ASCII, so no escaping is needed.
    pub fn to_canonical_json(&self) -> String {
        let l = &self.schema.limits;
        let mut out = String::new();
        out.push_str("{\"ir\":");
        out.push_str(&json_string(IR_ID));
        out.push_str(",\"version\":");
        out.push_str(&self.schema.version.to_string());
        out.push_str(",\"digest\":");
        out.push_str(&json_string(&self.digest_hex));
        out.push_str(",\"limits\":{\"max_fields\":");
        out.push_str(&l.max_fields.to_string());
        out.push_str(",\"max_name\":");
        out.push_str(&l.max_name.to_string());
        out.push_str(",\"max_string\":");
        out.push_str(&l.max_string.to_string());
        out.push_str(",\"max_input\":");
        out.push_str(&l.max_input.to_string());
        out.push_str(",\"max_prompt\":");
        out.push_str(&l.max_prompt.to_string());
        out.push_str(",\"max_chunks\":");
        out.push_str(&l.max_chunks.to_string());
        out.push_str(",\"max_attempts\":");
        out.push_str(&l.max_attempts.to_string());
        out.push_str(",\"max_deadline_ms\":");
        out.push_str(&l.max_deadline_ms.to_string());
        out.push_str("},\"fields\":[");
        for (i, field) in self.schema.fields.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"name\":");
            out.push_str(&json_string(&field.name));
            out.push_str(",\"kind\":");
            out.push_str(&json_string(field.kind.as_str()));
            out.push('}');
        }
        out.push_str("]}");
        out
    }

    /// Parse a canonical descriptor, verifying structure, limits,
    /// field rules and that the embedded digest matches the contents.
    pub fn from_canonical_json(text: &str) -> Result<Self, SchemaError> {
        let value = parse_json(text)?;
        let obj = expect_object(&value, "descriptor")?;
        for (key, _) in obj.iter() {
            if !matches!(
                key.as_str(),
                "ir" | "version" | "digest" | "limits" | "fields"
            ) {
                return Err(SchemaError::UnexpectedKey(key.clone()));
            }
        }
        let ir = expect_string(get(obj, "ir")?, "ir")?;
        if ir != IR_ID {
            return Err(SchemaError::MalformedJson(format!("unexpected ir {ir:?}")));
        }
        let version = expect_u64(get(obj, "version")?, "version")? as u32;
        let digest = expect_string(get(obj, "digest")?, "digest")?;
        if !is_digest_hex(digest) {
            return Err(SchemaError::BadDigest);
        }
        let limits_obj = expect_object(get(obj, "limits")?, "limits")?;
        for (key, _) in limits_obj.iter() {
            if !matches!(
                key.as_str(),
                "max_fields"
                    | "max_name"
                    | "max_string"
                    | "max_input"
                    | "max_prompt"
                    | "max_chunks"
                    | "max_attempts"
                    | "max_deadline_ms"
            ) {
                return Err(SchemaError::UnexpectedKey(key.clone()));
            }
        }
        let limits = Limits {
            max_fields: expect_usize(get(limits_obj, "max_fields")?, "max_fields")?,
            max_name: expect_usize(get(limits_obj, "max_name")?, "max_name")?,
            max_string: expect_usize(get(limits_obj, "max_string")?, "max_string")?,
            max_input: expect_usize(get(limits_obj, "max_input")?, "max_input")?,
            max_prompt: expect_usize(get(limits_obj, "max_prompt")?, "max_prompt")?,
            max_chunks: expect_usize(get(limits_obj, "max_chunks")?, "max_chunks")?,
            max_attempts: expect_usize(get(limits_obj, "max_attempts")?, "max_attempts")?,
            max_deadline_ms: expect_u64(get(limits_obj, "max_deadline_ms")?, "max_deadline_ms")?,
        };
        let fields_value = expect_array(get(obj, "fields")?, "fields")?;
        let mut fields = Vec::new();
        for entry in fields_value {
            let entry_obj = expect_object(entry, "field")?;
            for (key, _) in entry_obj.iter() {
                if !matches!(key.as_str(), "name" | "kind") {
                    return Err(SchemaError::UnexpectedKey(key.clone()));
                }
            }
            let name = expect_string(get(entry_obj, "name")?, "name")?;
            let kind = Kind::parse(expect_string(get(entry_obj, "kind")?, "kind")?)?;
            fields.push(Field::new(name, kind));
        }
        let schema = Schema::with_limits(version, fields, limits)?;
        let descriptor = Descriptor::build(schema)?;
        if descriptor.digest_hex != digest {
            return Err(SchemaError::DigestMismatch);
        }
        Ok(descriptor)
    }
}

fn json_string(s: &str) -> String {
    // Descriptor strings are validated ASCII (names, kinds, IR id,
    // hex digests); quote them without escaping.
    format!("\"{s}\"")
}

fn get<'a>(obj: &'a [(String, Json)], key: &'static str) -> Result<&'a Json, SchemaError> {
    obj.iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v)
        .ok_or(SchemaError::MissingKey(key))
}

fn expect_object<'a>(
    value: &'a Json,
    key: &'static str,
) -> Result<&'a [(String, Json)], SchemaError> {
    match value {
        Json::Object(entries) => Ok(entries),
        _ => Err(SchemaError::WrongType(key)),
    }
}

fn expect_array<'a>(value: &'a Json, key: &'static str) -> Result<&'a Vec<Json>, SchemaError> {
    match value {
        Json::Array(items) => Ok(items),
        _ => Err(SchemaError::WrongType(key)),
    }
}

fn expect_string<'a>(value: &'a Json, key: &'static str) -> Result<&'a str, SchemaError> {
    match value {
        Json::String(s) => Ok(s),
        _ => Err(SchemaError::WrongType(key)),
    }
}

fn expect_u64(value: &Json, key: &'static str) -> Result<u64, SchemaError> {
    match value {
        Json::Number(n) if *n >= 0 => Ok(*n as u64),
        _ => Err(SchemaError::WrongType(key)),
    }
}

fn expect_usize(value: &Json, key: &'static str) -> Result<usize, SchemaError> {
    Ok(expect_u64(value, key)? as usize)
}

// --- Minimal strict JSON parser (objects, arrays, strings, integers) ---

#[derive(Debug, Clone, PartialEq)]
enum Json {
    Object(Vec<(String, Json)>),
    Array(Vec<Json>),
    String(String),
    Number(i64),
    Bool(bool),
    Null,
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(text: &'a str) -> Self {
        JsonParser {
            bytes: text.as_bytes(),
            pos: 0,
        }
    }

    fn err(&self, msg: &str) -> SchemaError {
        SchemaError::MalformedJson(format!("{msg} at byte {}", self.pos))
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn expect(&mut self, byte: u8) -> Result<(), SchemaError> {
        self.ws();
        if self.peek() == Some(byte) {
            self.pos += 1;
            Ok(())
        } else {
            Err(self.err(&format!("expected {:?}", byte as char)))
        }
    }

    fn value(&mut self) -> Result<Json, SchemaError> {
        self.ws();
        match self.peek() {
            Some(b'{') => self.object(),
            Some(b'[') => self.array(),
            Some(b'"') => Ok(Json::String(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(self.err("expected a JSON value")),
        }
    }

    fn literal(&mut self, word: &str, value: Json) -> Result<Json, SchemaError> {
        if self.bytes[self.pos..].starts_with(word.as_bytes()) {
            self.pos += word.len();
            Ok(value)
        } else {
            Err(self.err("bad literal"))
        }
    }

    fn number(&mut self) -> Result<Json, SchemaError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(self.err("bad number")),
        }
        if matches!(self.peek(), Some(b'.' | b'e' | b'E')) {
            return Err(self.err("non-integer numbers are not allowed in descriptors"));
        }
        let text = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| self.err("bad number"))?;
        text.parse::<i64>()
            .map(Json::Number)
            .map_err(|_| self.err("number out of range"))
    }

    fn string(&mut self) -> Result<String, SchemaError> {
        // Opening quote.
        self.pos += 1;
        let mut out = String::new();
        loop {
            let c = self.peek().ok_or_else(|| self.err("unterminated string"))?;
            self.pos += 1;
            match c {
                b'"' => return Ok(out),
                b'\\' => {
                    let esc = self.peek().ok_or_else(|| self.err("unterminated escape"))?;
                    self.pos += 1;
                    match esc {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let cp = self.hex4()?;
                            if (0xd800..0xdc00).contains(&cp) {
                                // High surrogate: require a low surrogate.
                                if self.peek() == Some(b'\\')
                                    && self.bytes.get(self.pos + 1) == Some(&b'u')
                                {
                                    self.pos += 2;
                                    let lo = self.hex4()?;
                                    if !(0xdc00..0xe000).contains(&lo) {
                                        return Err(self.err("bad low surrogate"));
                                    }
                                    let combined = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
                                    out.push(
                                        char::from_u32(combined)
                                            .ok_or_else(|| self.err("bad code point"))?,
                                    );
                                } else {
                                    return Err(self.err("unpaired high surrogate"));
                                }
                            } else if (0xdc00..0xe000).contains(&cp) {
                                return Err(self.err("unpaired low surrogate"));
                            } else {
                                out.push(
                                    char::from_u32(cp).ok_or_else(|| self.err("bad code point"))?,
                                );
                            }
                        }
                        _ => return Err(self.err("bad escape")),
                    }
                }
                0x00..=0x1f => return Err(self.err("control character in string")),
                _ => {
                    // Copy one UTF-8 sequence verbatim.
                    let start = self.pos - 1;
                    let len = if c >= 0xf0 {
                        4
                    } else if c >= 0xe0 {
                        3
                    } else if c >= 0xc0 {
                        2
                    } else {
                        1
                    };
                    if self.pos + len - 1 > self.bytes.len() {
                        return Err(self.err("truncated UTF-8"));
                    }
                    let chunk = &self.bytes[start..start + len];
                    let text = std::str::from_utf8(chunk).map_err(|_| self.err("invalid UTF-8"))?;
                    out.push_str(text);
                    self.pos += len - 1;
                }
            }
        }
    }

    fn hex4(&mut self) -> Result<u32, SchemaError> {
        let mut value: u32 = 0;
        for _ in 0..4 {
            let c = self
                .peek()
                .ok_or_else(|| self.err("truncated \\u escape"))?;
            self.pos += 1;
            let digit = match c {
                b'0'..=b'9' => (c - b'0') as u32,
                b'a'..=b'f' => (c - b'a') as u32 + 10,
                b'A'..=b'F' => (c - b'A') as u32 + 10,
                _ => return Err(self.err("bad hex digit")),
            };
            value = (value << 4) | digit;
        }
        Ok(value)
    }

    fn object(&mut self) -> Result<Json, SchemaError> {
        self.pos += 1; // '{'
        let mut entries: Vec<(String, Json)> = Vec::new();
        self.ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(Json::Object(entries));
        }
        loop {
            self.ws();
            if self.peek() != Some(b'"') {
                return Err(self.err("expected object key"));
            }
            let key = self.string()?;
            if entries.iter().any(|(k, _)| *k == key) {
                return Err(self.err(&format!("duplicate key {key:?}")));
            }
            self.expect(b':')?;
            let value = self.value()?;
            entries.push((key, value));
            self.ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(Json::Object(entries));
                }
                _ => return Err(self.err("expected ',' or '}' in object")),
            }
        }
    }

    fn array(&mut self) -> Result<Json, SchemaError> {
        self.pos += 1; // '['
        let mut items = Vec::new();
        self.ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(Json::Array(items));
        }
        loop {
            items.push(self.value()?);
            self.ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(Json::Array(items));
                }
                _ => return Err(self.err("expected ',' or ']' in array")),
            }
        }
    }
}

fn parse_json(text: &str) -> Result<Json, SchemaError> {
    let mut parser = JsonParser::new(text);
    let value = parser.value()?;
    parser.ws();
    if parser.pos != parser.bytes.len() {
        return Err(parser.err("trailing data after JSON value"));
    }
    Ok(value)
}
