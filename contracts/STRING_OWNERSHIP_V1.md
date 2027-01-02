# String ownership in portable libraries

For built-in immutable String, use `return copy! self.name;` in a getter
that returns owned text from a receiver loan. An ordinary read or comparison
needs no snapshot. Preserve the declared lifetime of any borrowed result.
The compiler must reject an implicit owned extraction through a local alias.

* Core defines the value operation. An immutable backing allocation may be
  reused only if both values remain valid through either destruction order
  and all isolation and allocator restrictions hold.
* Alloc owns storage. The mutable Utf8String in stdlib/alloc/string.atto is
  a distinct array-backed builder. Its byte_copy returns a scalar. Never
  treat a copy of its mutable byte array as an immutable string snapshot.
  The owned String results in stdlib/alloc/text_fmt.atto may be returned
  directly when freshly constructed.
* Std readers may inspect text within the loan. A deferred output operation
  retaining borrowed text must obtain an owned snapshot or prove a valid
  lifetime before enqueueing. A shared handle must retain its Shared<T>
  type, freeze guarantees and release obligations.

A borrowed field cannot be converted into a shared owner with share!.
A compiler lacking typed handles must reject this operation. A plain String
return cannot implement a Shared<String> signature. This contract introduces
no new string methods, handle ABI or backend-specific library fork.

The portable guest in fixtures/borrowed-string-getter.atto returns 42.
Check that both snapshots compare equal after the second receiver call.
