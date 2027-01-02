#[path = "nominal_guest.rs"]
mod nominal_guest;
use std::path::Path;
fn main() {
    for path in std::env::args().skip(1) {
        let id = Path::new(&path).file_stem().unwrap().to_str().unwrap();
        let src = std::fs::read_to_string(&path).unwrap();
        let result = match nominal_guest::compile(&src) {
            Ok(object) => match nominal_guest::run_object(object) {
                Some(n) => n.to_string(),
                None => "bounds".into(),
            },
            Err(message) => format!("reject\t{}", message.replace('\n', " ")),
        };
        println!("{id}\t{result}");
    }
}
