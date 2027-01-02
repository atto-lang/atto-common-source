# Reusable UTF-8 StringBuilder

`alloc/string_builder` holds growing text as UTF-8 bytes. It needs core/io,
core/string_growth, core/unicode and alloc/byte_region, and nothing hosted.
`std/string_builder` adds two names for moving text to and from a ByteBuffer.

```atto
import module string_builder from "atto.alloc/string_builder";
import module byte_region from "atto.alloc/byte_region";

// A length-checked label for a packet. Returns its length in bytes.
pub fnc write_label(String name, int id, mut byte_region.ByteRegion packet): int {
  let mut string_builder.StringBuilder label = new string_builder.StringBuilder(64, 4096);
  label.append(name);
  label.append_scalar(32);
  label.append_int(id);
  return label.write_to(borrow! packet, 0);
}
```

Sizes are UTF-8 bytes. The second constructor argument limits the capacity;
`string_builder.builder(capacity)` has no limit. reserve takes an additional
length. Capacity doubles when that is enough, up to the limit. reserve_exact
grows only to the required length. Neither shrinks; shrink_to_fit does. clear
keeps the capacity and does not erase the bytes. The limit does not cover the
snapshot that append takes, or the String that to_string returns.

- append takes one scalar snapshot of a String. For bytes that are already
  UTF-8 use append_source or append_utf8, which accept any io.ByteSource: a
  ByteRegion, a ByteBuffer or another builder. The bytes are checked as they
  are written behind the committed text.
- append_pair checks both source lengths before reserving once. Each source
  must end on a character boundary. Both become visible together or not at all.
- append_int writes decimal digits directly, including the smallest int.
- Failed appends preserve committed text. Capacity may change and hidden
  tail bytes may remain. byte_at returns -1 and read_u8 throws outside the
  committed text.
- write_to takes any io.ByteTarget and checks the range before it writes.
- to_string returns an independent String.

## Check it

`tests/fixtures/guests/alloc/string_builder.atto` runs on every compiler that
can build it; see `contracts/stdlib-guests-v1/README.md`. For 600 one-byte
appends from zero capacity it checks 11 growths. The Rust host reference
`verification/native/string_builder.rs` covers consuming finish, which has no
Atto form yet.

## Short ASCII fields

For at most seven ASCII bytes, the separate alloc/small_ascii_builder unit
stores the payload in one signed word plus an explicit byte count. Use it
for short tags or protocol fields with a known maximum. The class itself can
still require allocation. Appending needs no secondary buffer.

```atto
import class SmallAsciiBuilder from "atto.alloc/small_ascii_builder";

pub fnc main(): int {
  let mut SmallAsciiBuilder tag = new SmallAsciiBuilder();
  if !tag.append(42) then return 1; fi
  return tag.byte_at(0);
}
```

Check append's boolean result. A full builder or a byte outside 0 through 127
returns false and leaves all prior bytes intact. A zero byte is ordinary data.
byte_at returns -1 outside the committed prefix. clear resets both words.
This bounded type cannot substitute for the dynamic UTF-8 StringBuilder.
