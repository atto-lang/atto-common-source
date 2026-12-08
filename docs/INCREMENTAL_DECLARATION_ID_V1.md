# Experimental incremental declaration identity v1

A declaration key is a structured tuple of resolver-issued package instance,
tagged namespace or logical file scope, enclosing declaration path, declaration
kind, canonical name and resolver-owned overload discriminator. Use the binary
canonical encoding (domain tag, big-endian u32 UTF-8 field lengths, scope tag,
u32 sequence counts and framed sequence entries); the SHA-256 is an indexing
digest, not an authorization or a mathematical proof of collision freedom.

Workspace instance identities must remain stable across ordinary source edits.
Dependency package instances are pinned by the package resolver; different pins
remain distinct. Do not substitute a mutable display name or content hash of
the edited workspace for the stable workspace instance. Pin/manifest/profile
and semantic interface fingerprints are separate dependency facts. A move
between files of the same named namespace preserves top-level identity; file
fallback is scoped to the logical file. Rename, changed overload discriminator,
or namespace move is remove/add until a verified migration policy exists.

The resolver owns canonical Unicode, overload selection, enclosing identities,
and actual namespace resolution. This narrow reference uses the existing ASCII
dotted namespace profile; names are exact Unicode scalars. No source parser,
anonymous declaration algorithm, production cache admission, full overload
policy, backend adoption, or persisted typed IR is claimed.
