/* Calls compiled Atto units through their generated headers only. */
#include "stdlib/core/borrow_ranges.atto.h"
#include "stdlib/core/byte_bounds.atto.h"
#include "stdlib/core/byte_budget.atto.h"
#include <stdio.h>

static int calls;
static int failures;

static void expect(const char *call, int64_t got, int64_t want) {
    calls++;
    if (got != want) {
        failures++;
        fprintf(stderr, "%s = %lld, expected %lld\n", call, (long long)got, (long long)want);
    }
}
#define EXPECT(call, want) expect(#call, call, want)

int main(void) {
    EXPECT(atto_core_borrow_ranges_range_fits(100, 90, 10), true);
    EXPECT(atto_core_borrow_ranges_range_fits(100, 90, 11), false);
    EXPECT(atto_core_borrow_ranges_range_fits(INT64_MAX, INT64_MAX, 1), false);
    EXPECT(atto_core_borrow_ranges_ranges_overlap(100, 0, 10, 10, 10), false);
    EXPECT(atto_core_borrow_ranges_ranges_overlap(100, 0, 11, 10, 10), true);
    EXPECT(atto_core_borrow_ranges_mutable_split_admissible(100, 0, 50, 50, 50), true);
    EXPECT(atto_core_borrow_ranges_mutable_split_admissible(100, 0, 51, 50, 50), false);
    EXPECT(atto_core_borrow_ranges_read_loan_slot_admissible(3, 4, false, 0), true);
    EXPECT(atto_core_borrow_ranges_read_loan_slot_admissible(3, 4, true, 0), false);
    EXPECT(atto_core_borrow_ranges_write_loan_slot_admissible(0, false), true);
    EXPECT(atto_core_borrow_ranges_write_loan_slot_admissible(1, false), false);
    EXPECT(atto_core_borrow_ranges_owner_move_slot_admissible(true, 0, false), true);
    EXPECT(atto_core_borrow_ranges_owner_move_slot_admissible(false, 0, false), false);

    EXPECT(atto_core_byte_bounds_byte_range_valid(8, 4, 4), true);
    EXPECT(atto_core_byte_bounds_byte_range_valid(8, INT64_MAX, 4), false);
    EXPECT(atto_core_byte_bounds_byte_u8_valid(255), true);
    EXPECT(atto_core_byte_bounds_byte_u8_valid(256), false);
    EXPECT(atto_core_byte_bounds_byte_u16_valid(65535), true);
    EXPECT(atto_core_byte_bounds_byte_u16_valid(-1), false);
    EXPECT(atto_core_byte_bounds_byte_u32_valid(INT64_C(4294967295)), true);
    EXPECT(atto_core_byte_bounds_byte_u32_valid(INT64_C(4294967296)), false);

    EXPECT(atto_core_byte_budget_bytes_left(30, 100), 70);
    EXPECT(atto_core_byte_budget_bytes_left(0, INT64_MAX), INT64_MAX);
    EXPECT(atto_core_byte_budget_bytes_left(101, 100), -1);
    EXPECT(atto_core_byte_budget_can_fit_bytes(30, 70, 100), true);
    EXPECT(atto_core_byte_budget_can_fit_bytes(30, 71, 100), false);
    EXPECT(atto_core_byte_budget_can_replace_bytes(100, 40, 40, 100), true);
    EXPECT(atto_core_byte_budget_can_replace_bytes(100, 40, 41, 100), false);

    if (failures) return 1;
    printf("passed %d calls\n", calls);
    return 0;
}
