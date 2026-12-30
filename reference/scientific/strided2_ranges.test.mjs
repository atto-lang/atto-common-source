// MODEL_ONLY: BigInt admission model checked against explicit address sets.
const L = 2147483647n, MAX = (1n<<63n)-1n, MIN = -MAX-1n;
const abs = n => n < 0n ? -n : n;
function read(cap,o,r,c,a,b) {
  if (cap<0n || o<0n || o>cap || r<0n || r>L || c<0n || c>L || abs(a)>L || abs(b)>L) return false;
  if (r===0n || c===0n) return true;
  if (o===cap) return false;
  let x=(r-1n)*a,y=(c-1n)*b;
  let lo=(x<0n?-x:0n)+(y<0n?-y:0n),hi=(x>0n?x:0n)+(y>0n?y:0n);
  if (lo>MAX || hi>MAX) throw Error('span overflow');
  return lo<=o && hi<=cap-1n-o;
}
function write(cap,o,r,c,a,b) {
  if (!read(cap,o,r,c,a,b)) return false;
  if (r===0n || c===0n) return true;
  if ((r>1n && a===0n)||(c>1n && b===0n)) return false;
  if (r<=1n || c<=1n) return true;
  return abs(a)>(c-1n)*abs(b)||abs(b)>(r-1n)*abs(a);
}
function check(ok,msg) { if(!ok) throw Error(msg); }
let cases=0, accepted=0, conservative=0;
for(let cap=-1n;cap<=9n;cap++)
for(let o=-1n;o<=10n;o++)
for(let r=-1n;r<=4n;r++)
for(let c=-1n;c<=4n;c++)
for(let a=-4n;a<=4n;a++)
for(let b=-4n;b<=4n;b++){
 const p=[];
 for(let i=0n;i<r;i++)for(let j=0n;j<c;j++) p.push(o+i*a+j*b);
 const valid=cap>=0n&&o>=0n&&o<=cap&&r>=0n&&c>=0n&&p.every(x=>x>=0n&&x<cap);
 const injective=valid&&new Set(p).size===p.length;
 const got=write(cap,o,r,c,a,b);
 check(read(cap,o,r,c,a,b)===valid,'read mismatch');
 check(!got||injective,'unsound write admission');
 if(got) accepted++;
 if(injective&&!got) conservative++;
 cases++;
}
const span=2n*(L-1n)*L;
const edge=[
 [MAX,0n,L,L,L,L,true,false],
 [span,0n,L,L,L,L,false,false],
 [span+1n,span,L,L,-L,-L,true,false],
 [span+1n,span-1n,L,L,-L,-L,false,false],
 [MAX,MAX,0n,L,0n,L,true,true],
 [MAX,MAX,0n,L,MIN,L,false,false],
 [MAX,0n,L+1n,0n,0n,0n,false,false],
 [MIN,0n,0n,0n,0n,0n,false,false],
 [0n,0n,1n,1n,0n,0n,false,false],
 [1n,0n,1n,1n,0n,0n,true,true],
 [8n,0n,2n,3n,3n,2n,true,false],
 [6n,5n,2n,3n,-3n,-1n,true,true],
];
for(const [cap,o,r,c,a,b,rd,wr] of edge) {
 check(read(cap,o,r,c,a,b)===rd,'edge read');
 check(write(cap,o,r,c,a,b)===wr,'edge write');
}
console.log(JSON.stringify({scope:'MODEL_ONLY',cases,accepted,conservative,edges:edge.length}));
