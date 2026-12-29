#include <stdint.h>
#include <stdio.h>
#include <inttypes.h>
extern int32_t atto_mini_eval(int64_t, int64_t, int64_t*);
int main(void) {
    int64_t n, v, actual;
    while (scanf("%"SCNd64" %"SCNd64, &n, &v) == 2) {
        if (atto_mini_eval(n, v, &actual) != 0) return 1;
        printf("%"PRId64"\n", actual);
    }
    return ferror(stdin) ? 1 : 0;
}
