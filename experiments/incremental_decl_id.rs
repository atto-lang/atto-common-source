//! Reference encoder matching incremental_decl_id.py; not a compiler resolver.
#[derive(Debug, PartialEq, Eq)]
pub struct InvalidIdentity;
type Result<T> = std::result::Result<T, InvalidIdentity>;
pub struct DeclId<'a> {
    pub package: &'a str, pub scope_kind: &'a str, pub scope: &'a str,
    pub enclosing: &'a [&'a str], pub kind: &'a str, pub name: &'a str,
    pub overload: &'a [&'a str],
}
fn text(s: &str, max: usize) -> Result<()> {
    if s.is_empty() || s.len() > max || s.bytes().any(|b| b < 32 || b == 127) {
        return Err(InvalidIdentity);
    }
    Ok(())
}
fn frame(out: &mut Vec<u8>, s: &str) -> Result<()> {
    text(s, 4096)?;
    if out.len() + 4 + s.len() > 65536 { return Err(InvalidIdentity); }
    out.extend_from_slice(&(s.len() as u32).to_be_bytes());
    out.extend_from_slice(s.as_bytes());
    Ok(())
}
fn sequence(out: &mut Vec<u8>, s: &[&str]) -> Result<()> {
    if s.len() > 128 || out.len() + 4 > 65536 { return Err(InvalidIdentity); }
    out.extend_from_slice(&(s.len() as u32).to_be_bytes());
    for item in s { frame(out, item)?; }
    Ok(())
}
pub fn canonical(id: &DeclId<'_>) -> Result<Vec<u8>> {
    text(id.package, 512)?;
    text(id.scope, 4096)?;
    text(id.name, 512)?;
    let tag = match id.scope_kind {
        "namespace" => {
            if !id.scope.split('.').all(|s| {
                let mut b = s.bytes();
                b.next().is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
                    && b.all(|c| c.is_ascii_alphanumeric() || c == b'_')
            }) { return Err(InvalidIdentity); }
            b'N'
        }
        "file" => {
            if !id.scope.ends_with(".atto") || id.scope.contains('\\') ||
                id.scope.contains(':') || id.scope.split('/').any(|s| matches!(s, "" | "." | "..")) {
                return Err(InvalidIdentity);
            }
            b'F'
        }
        _ => return Err(InvalidIdentity),
    };
    if !matches!(id.kind, "function" | "method" | "constructor" | "type" | "field" | "actor" | "constant") {
        return Err(InvalidIdentity);
    }
    let mut out = b"atto.incremental.decl-id.v1\0".to_vec();
    frame(&mut out, id.package)?;
    out.push(tag);
    frame(&mut out, id.scope)?;
    sequence(&mut out, id.enclosing)?;
    frame(&mut out, id.kind)?;
    frame(&mut out, id.name)?;
    sequence(&mut out, id.overload)?;
    Ok(out)
}
