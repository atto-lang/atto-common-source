import hashlib, uuid, struct
ops=[('trace-label','site1',('routine','a')),('trace-label','site2',('routine','a')),('named',None,('b',)),('named',None,('c',)),('named',None,('d',)),('trace-label',None,('routine','a'))]
def encode(d,f):
    return b'atto.source-id.v1\0'+b''.join(struct.pack('>I',len(x))+x for x in (v.encode() for v in (d,'pkg',*f)))
def identity(p):
    b=bytearray(hashlib.sha256(p).digest()[:16]); b[6]=(b[6]&15)|128; b[8]=(b[8]&63)|128
    return str(uuid.UUID(bytes=bytes(b)))
sha=hashlib.sha256(); counts=[0,0]; print([identity(encode(d,f)) for d,s,f in ops])
for h in range(7776):
    entries={}; v=h
    for step in range(5):
        op=v%6; v//=6; d,s,f=ops[op]; p=encode(d,f); uid=identity(p)
        if (d=='trace-label' and s is None) or (uid in entries and entries[uid]!=(p,s)) or (uid not in entries and len(entries)==2):
            outcome='reject'; counts[1]+=1
        else:
            outcome=uid; entries[uid]=(p,s); counts[0]+=1
        sha.update(f'{h}:{step}:{op}:{outcome}:{len(entries)}\n'.encode('ascii'))
print(counts,sha.hexdigest())
