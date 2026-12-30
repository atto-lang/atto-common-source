// HOST_REFERENCE_ONLY: portable arithmetic, not Java guest or allocation proof.
public final class CleanupExtentReference {
    private static final long MAX = 0xffffffffL;
    static boolean layout(long top,long limit,long size,long align,long[] out) {
        if(top<0||limit<0||size<0||top>MAX||limit>MAX||size>MAX||top>limit||align<1||align>64||(align&(align-1))!=0) return false;
        long pad=(-top)&(align-1);
        if(pad>limit-top||size>limit-top-pad) return false;
        out[0]=top+pad; out[1]=top+pad+size; return true;
    }
    static void check(boolean x) { if(!x) throw new AssertionError(); }
    static void compare(long t,long l,long n,long a,long[] out) {
        out[0]=1234;out[1]=5678;
        boolean got=layout(t,l,n,a,out);
        boolean valid=t>=0&&l>=0&&n>=0&&t<=MAX&&l<=MAX&&n<=MAX&&a>=1&&a<=64&&(a&(a-1))==0;
        long rounded=valid?((t+a-1)/a)*a:0;
        boolean want=valid&&t<=l&&rounded+n<=l;
        check(got==want);
        check(got?(out[0]==rounded&&out[1]==rounded+n):(out[0]==1234&&out[1]==5678));
    }
    public static void main(String[] args) {
        long[] out=new long[2];long cases=0,extremes=0;
        for(long l=0;l<=96;l++) for(long t=0;t<=97;t++) for(long n=0;n<=97;n++) for(long a=1;a<=64;a*=2) {compare(t,l,n,a,out);cases++;}
        for(long t:new long[]{0,1,MAX-64,MAX-1,MAX}) for(long l:new long[]{0,64,MAX-1,MAX}) for(long n:new long[]{0,1,64,MAX}) for(long a:new long[]{0,1,2,3,64,128}) {compare(t,l,n,a,out);extremes++;}
        compare(-1,MAX,1,1,out);compare(0,MAX+1,1,1,out);compare(0,MAX,MAX+1,1,out);
        System.out.printf("layout=%d extreme=%d invalid_domain=3%n",cases,extremes);
    }
}
