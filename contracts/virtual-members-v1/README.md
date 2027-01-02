# Members supplied by the language, v1

Some members exist without a declaration in the program: `option.map(f)`, `f::compose g`,
`C::new(args)`, `object.eq(other)`. The specification calls them virtual. This contract lists them
once for all compilers and says where the body of each one lives. Many were spelled out separately in
each compiler before, so names and results could drift apart.

`members.tsv` has one row per owner and member.

| `kind` | Who has the body | When to use it |
| --- | --- | --- |
| `atto` | The shared `.atto` function in `body` | The member can be written in ordinary Atto |
| `compiler` | Each compiler | The body needs the fields of the type, its storage, or a way to stop the program |
| `syntax` | Nobody; it is a form of call or construction | The compiler rewrites it before type checking ends |

`note` says why a row is not `atto`, or what limits a shared body.

## Rules for a compiler

- `value.member(args)` with kind `atto` means `function(value, args)`, using the listed function. A
  compiler may call that function or replace it with faster code that gives the same result, order of
  calls and cleanup. It must not define a different result.
- For `Function` rows, `f::compose g` means `compose(f, g)` and `f::and_then g` means `and_then(f, g)`.
- A member written in the program wins over a listed one, as the specification requires.
- Overriding in subclasses is ordinary method dispatch. It is not part of this list.

The specification decides what each member does. If a row disagrees with it, the row is wrong. See
[callable members](https://github.com/atto-lang/atto-spec/blob/main/language/explicit-invocation-v1.md),
[construction](https://github.com/atto-lang/atto-spec/blob/main/language/virtual-construction-v1.md),
[equality](https://github.com/atto-lang/atto-spec/blob/main/decisions/2026-12-31-equality.md),
[copies](https://github.com/atto-lang/atto-spec/blob/main/language/copyable-ownership-v1.md) and
[Option and Result](https://github.com/atto-lang/atto-spec/blob/main/spec/02-types-and-patterns.md).

## Add or move a member

1. Write the body as a `pub fnc` in a shared unit, with the owner as its first parameter.
2. Add a test program for the unit in `tests/fixtures/guests`.
3. Add or change the row here.
4. Add `programs/<owner>_<member>.atto`, for example `programs/option_map.atto`. It calls the member
   the way a program does, `option.map(f)`, and its `main` returns 42 when everything is right.

The check fails when a member with a shared body has no program that uses it, when a listed function does not exist, when a function in `alloc/callable`,
`alloc/array_with`, `alloc/option_with`, `alloc/result_with` or `std/future_with` has no row, or when rows are out of order or repeated.

```sh
rustc --edition=2021 --test -D warnings tests/virtual_members.rs -o /tmp/virtual-members
/tmp/virtual-members
```

## Run the programs

Every compiler runs the same programs, so a compiler does not need tests of its own for these members.
The [guest runner](../stdlib-guests-v1/README.md) runs them all with `--unit members/`:

```sh
cargo run --manifest-path tools/atto-guests/Cargo.toml -- run --backend cranelift \
  --compiler '<command>' --unit members/ --revision <compiler commit> --out /tmp/members.tsv
```

A program in `programs/refused` must not compile. Its first line names the error, for example
`// refused: E_MOVED`. A compiler may put its own name in place of the `E`, such as
`NET_NOMINAL_MOVED`.

A row does not say that a compiler supports the member. The recorded runs in
`contracts/stdlib-guests-v1/results` show which compilers run the shared bodies. The list covers the
members found in the Java, Cranelift and .NET compilers and the specification on 2026-12-31, except
most of those of futures, and those of streams, maps and actors, and most of those of strings.
