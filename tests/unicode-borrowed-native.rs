// Host-only allocation census for actual Rust borrows, not an Atto actor heap.
use std::alloc::{GlobalAlloc,Layout,System};
use std::sync::atomic::{AtomicUsize,Ordering::Relaxed};
use unicode_borrowed_reference::{Cursor,TextError,encode_into};
struct Census;
static ALLOCS:AtomicUsize=AtomicUsize::new(0);
static FREES:AtomicUsize=AtomicUsize::new(0);
unsafe impl GlobalAlloc for Census {
    unsafe fn alloc(&self,l:Layout)->*mut u8 { ALLOCS.fetch_add(1,Relaxed); unsafe{System.alloc(l)} }
    unsafe fn alloc_zeroed(&self,l:Layout)->*mut u8 { ALLOCS.fetch_add(1,Relaxed); unsafe{System.alloc_zeroed(l)} }
    unsafe fn realloc(&self,p:*mut u8,l:Layout,n:usize)->*mut u8 { ALLOCS.fetch_add(1,Relaxed); unsafe{System.realloc(p,l,n)} }
    unsafe fn dealloc(&self,p:*mut u8,l:Layout) { FREES.fetch_add(1,Relaxed); unsafe{System.dealloc(p,l)} }
}
#[global_allocator] static A:Census=Census;
fn main() {
    let a=ALLOCS.load(Relaxed);let f=FREES.load(Relaxed);
    let mut scalars=0;let mut rollback=0;
    for cp in 0..=0x10ffff {
        let Some(c)=char::from_u32(cp) else {continue};
        let mut buf=[0xA5u8;8];let mut expected=[0u8;4];
        let text=c.encode_utf8(&mut expected);let w=text.len();
        assert_eq!(encode_into(&mut buf,2,4,0,cp),Ok(w as u64));
        assert_eq!(&buf[2..2+w],text.as_bytes());
        assert!(buf[..2].iter().chain(&buf[2+w..]).all(|&b|b==0xA5));
        let mut cur=Cursor::new(&buf,2,w as u64).unwrap();
        assert_eq!(cur.next_scalar(),Ok(Some(cp)));assert_eq!(cur.position(),w as u64);
        assert_eq!(cur.next_scalar(),Ok(None));assert_eq!(cur.position(),w as u64);
        let prior=buf;
        assert_eq!(encode_into(&mut buf,2,(w-1) as u64,0,cp),Err(TextError::Capacity));assert_eq!(buf,prior);
        rollback+=1;scalars+=1;
    }
    for bytes in [&[0x80][..],&[0xc0,0x80],&[0xed,0xa0,0x80],&[0xf4,0x90,0x80,0x80],&[0xf0,0x9f,0x98]] {
        let mut cur=Cursor::new(bytes,0,bytes.len() as u64).unwrap();
        assert_eq!(cur.next_scalar(),Err(TextError::Malformed));assert_eq!(cur.position(),0);
    }
    let mut buf=[9u8;8];let original=buf;
    for cp in [0xd800,0xdfff,0x110000,u32::MAX] {
        assert_eq!(encode_into(&mut buf,2,4,0,cp),Err(TextError::InvalidScalar));assert_eq!(buf,original);
    }
    assert_eq!(encode_into(&mut buf,u64::MAX,0,0,65),Err(TextError::Bounds));
    assert_eq!(encode_into(&mut buf,0,4,5,65),Err(TextError::Bounds));assert_eq!(buf,original);
    assert!(matches!(Cursor::new(&buf,8,1),Err(TextError::Bounds)));
    let mut empty=Cursor::new(&buf,8,0).unwrap();assert_eq!(empty.next_scalar(),Ok(None));
    assert_eq!(scalars,1112064);assert_eq!(rollback,1112064);
    let allocs=ALLOCS.load(Relaxed)-a;let frees=FREES.load(Relaxed)-f;
    assert_eq!((allocs,frees),(0,0));
    println!("RUST_HOST_BORROWED scalars={scalars}; rollback={rollback}; allocation_calls={allocs}; deallocation_calls={frees}; cursor_bytes={}",std::mem::size_of::<Cursor<'_>>());
}
